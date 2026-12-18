"""Append-only, hash-chained audit log per firm (SPEC section 8).

hash = sha256(prev_hash + canonical_json(event_without_hash)); first prev_hash = "0"*64.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Iterable, Optional

from app.domain import utc_now
from app.repo.memory import AuditRepo

GENESIS = "0" * 64
REDACTED = "[redacted]"


def normalise_numbers(obj: Any) -> Any:
    """Integral floats become ints so Python and JavaScript serialise them identically
    (json.dumps(88000.0) == "88000.0" but JSON.stringify(88000.0) == "88000")."""
    if isinstance(obj, float) and obj.is_integer():
        return int(obj)
    if isinstance(obj, dict):
        return {k: normalise_numbers(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [normalise_numbers(v) for v in obj]
    return obj


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_hash(event_without_hash: dict[str, Any]) -> str:
    prev = event_without_hash["prev_hash"]
    return hashlib.sha256((prev + canonical_json(event_without_hash)).encode("utf-8")).hexdigest()


def verify_chain(events: Iterable[dict[str, Any]]) -> bool:
    prev = GENESIS
    for e in events:
        if e.get("prev_hash") != prev:
            return False
        body = {k: v for k, v in e.items() if k != "hash"}
        if compute_hash(body) != e.get("hash"):
            return False
        prev = e["hash"]
    return True


class AuditLog:
    def __init__(self, repo: AuditRepo, sensitive_fields: Iterable[str]):
        self.repo = repo
        self.sensitive_fields = frozenset(sensitive_fields)

    def value_for_audit(self, field_key: str, value: Any) -> Any:
        return REDACTED if field_key in self.sensitive_fields else value

    def append(
        self,
        firm_id: str,
        actor_id: str,
        action: str,
        *,
        meeting_id: Optional[str] = None,
        suggestion_id: Optional[str] = None,
        detail: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        with self.repo.lock:
            last = self.repo.last(firm_id)
            event: dict[str, Any] = {
                "seq": (last["seq"] + 1) if last else 1,
                "firm_id": firm_id,
                "at": utc_now(),
                "actor_id": actor_id,
                "action": action,
                "meeting_id": meeting_id,
                "suggestion_id": suggestion_id,
                "detail": normalise_numbers(detail or {}),
                "prev_hash": last["hash"] if last else GENESIS,
            }
            event["hash"] = compute_hash(event)
            self.repo.append(firm_id, event)
            return dict(event)

    def list(self, firm_id: str) -> list[dict[str, Any]]:
        return self.repo.list(firm_id)

    def list_for_meeting(self, firm_id: str, meeting_id: str) -> list[dict[str, Any]]:
        return [e for e in self.repo.list(firm_id) if e.get("meeting_id") == meeting_id]
