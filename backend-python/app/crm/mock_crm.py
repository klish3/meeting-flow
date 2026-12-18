"""In-process "Xplan-like" CRM with per-field versions, idempotency keys and fault injection."""

from __future__ import annotations

import copy
import threading
from datetime import date, timedelta
from typing import Any, Literal, Optional

from app.crm.base import (
    CrmAdapter,
    CrmConflictError,
    CrmNotFoundError,
    CrmRecordView,
    CrmRetryableError,
    UpdateResult,
)

FaultMode = Literal["none", "rate_limit_once", "server_error_always", "conflict_next"]
FAULT_MODES: tuple[str, ...] = ("none", "rate_limit_once", "server_error_always", "conflict_next")


class MockCrm(CrmAdapter):
    def __init__(self, seed_records: list[dict[str, Any]], fields_by_key: Optional[dict[str, dict]] = None):
        self._seed = copy.deepcopy(seed_records)
        self._fields_by_key = fields_by_key or {}
        self._lock = threading.RLock()
        self.reset()

    # --- admin / dev -----------------------------------------------------------
    def reset(self) -> None:
        with self._lock:
            self._records: dict[tuple[str, str], dict[str, Any]] = {}
            for r in self._seed:
                fields = copy.deepcopy(r["fields"])
                self._records[(r["firm_id"], r["crm_ref"])] = {
                    "fields": fields,
                    "field_versions": {k: 1 for k in fields},
                }
            self._idempotency: dict[tuple[str, str], UpdateResult] = {}
            self._faults: dict[str, str] = {}
            self.write_calls = 0  # every update_field call, for tests

    def set_fault_mode(self, firm_id: str, mode: str) -> None:
        if mode not in FAULT_MODES:
            raise ValueError(f"unknown fault mode {mode}")
        with self._lock:
            self._faults[firm_id] = mode

    def fault_mode(self, firm_id: str) -> str:
        return self._faults.get(firm_id, "none")

    def simulate_external_edit(self, firm_id: str, crm_ref: str, field_key: str, value: Any) -> None:
        """Someone else edits the record directly in the CRM."""
        with self._lock:
            rec = self._record(firm_id, crm_ref)
            rec["fields"][field_key] = value
            rec["field_versions"][field_key] = rec["field_versions"].get(field_key, 1) + 1

    # --- adapter interface --------------------------------------------------------
    def get_record(self, firm_id: str, crm_ref: str) -> CrmRecordView:
        with self._lock:
            rec = self._record(firm_id, crm_ref)
            return {
                "crm_ref": crm_ref,
                "fields": copy.deepcopy(rec["fields"]),
                "field_versions": dict(rec["field_versions"]),
            }

    def update_field(
        self,
        firm_id: str,
        crm_ref: str,
        field_key: str,
        value: Any,
        expected_version: int,
        idempotency_key: str,
    ) -> UpdateResult:
        with self._lock:
            self.write_calls += 1
            cached = self._idempotency.get((firm_id, idempotency_key))
            if cached is not None:
                return dict(cached)  # type: ignore[return-value]

            mode = self.fault_mode(firm_id)
            if mode == "rate_limit_once":
                self._faults[firm_id] = "none"
                raise CrmRetryableError(429, "Too Many Requests")
            if mode == "server_error_always":
                raise CrmRetryableError(500, "Internal Server Error")

            rec = self._record(firm_id, crm_ref)
            if mode == "conflict_next":
                self._faults[firm_id] = "none"
                current = rec["fields"].get(field_key)
                self.simulate_external_edit(firm_id, crm_ref, field_key, self._other_value(field_key, current, value))

            current_version = rec["field_versions"].get(field_key, 1)
            if expected_version != current_version:
                raise CrmConflictError(field_key, expected_version, current_version)

            rec["fields"][field_key] = copy.deepcopy(value)
            rec["field_versions"][field_key] = current_version + 1
            result: UpdateResult = {"crm_ref": crm_ref, "field_key": field_key, "version": current_version + 1}
            # Only successful writes are remembered: a failed attempt was not applied,
            # so retrying it with the same key must be allowed to apply.
            self._idempotency[(firm_id, idempotency_key)] = result
            return dict(result)  # type: ignore[return-value]

    # --- helpers --------------------------------------------------------------
    def _record(self, firm_id: str, crm_ref: str) -> dict[str, Any]:
        rec = self._records.get((firm_id, crm_ref))
        if rec is None:
            raise CrmNotFoundError(f"No CRM record {crm_ref}")
        return rec

    def _other_value(self, field_key: str, current: Any, incoming: Any) -> Any:
        """A plausible value a colleague might have typed in the CRM, distinct from both."""
        fdef = self._fields_by_key.get(field_key, {})
        if fdef.get("type") == "enum":
            for opt in fdef.get("options", []):
                if opt not in (current, incoming):
                    return opt
        if isinstance(current, bool):
            return not current
        if isinstance(current, (int, float)):
            return current + 1
        if fdef.get("type") == "date" and isinstance(current, str):
            try:
                return (date.fromisoformat(current) + timedelta(days=1)).isoformat()
            except ValueError:
                pass
        return f"{current or ''} (edited in CRM)".strip()
