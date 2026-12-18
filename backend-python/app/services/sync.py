"""Push approved suggestions to the CRM (SPEC section 4 steps 5-6).

- Optimistic concurrency: expected_version = crm_version_at_extraction (never overwrite blindly).
- Idempotency key "<meeting_id>:<suggestion_id>" so a retried write is applied at most once.
- Retryable errors (429/5xx) retried up to N attempts with small backoff; then `failed`.
- Every outcome is in the response and the audit log. Nothing fails silently.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from app.auth import Principal, can_decide
from app.container import Container
from app.crm.base import CrmConflictError, CrmError, CrmRetryableError
from app.domain import Meeting, Suggestion
from app.errors import Forbidden, InvalidState, NotFound
from app.logging import log_event
from app.services.access import visible_meeting


def meeting_status_after_sync(meeting: Meeting) -> str:
    live = [s for s in meeting.suggestions if s.status != "rejected"]
    return "synced" if all(s.status == "synced" for s in live) else "partially_synced"


def _push_one(ctx: Container, p: Principal, meeting: Meeting, crm_ref: str, s: Suggestion) -> dict[str, Any]:
    max_attempts = max(1, ctx.settings.sync_max_attempts)
    backoff = ctx.settings.sync_backoff_ms / 1000.0
    key = f"{meeting.id}:{s.id}"
    attempts = 0
    error: str | None = None
    outcome = "failed"

    while attempts < max_attempts:
        attempts += 1
        try:
            ctx.crm.update_field(
                p.firm_id, crm_ref, s.field_key, s.final_value,
                expected_version=s.crm_version_at_extraction, idempotency_key=key,
            )
            outcome, error = "synced", None
            break
        except CrmConflictError as exc:
            outcome, error = "conflict", str(exc)
            break
        except CrmRetryableError as exc:
            outcome, error = "failed", f"CRM error {exc.status} after {attempts} attempt(s)"
            if attempts < max_attempts and backoff > 0:
                time.sleep(backoff * attempts)
        except CrmError as exc:
            outcome, error = "failed", str(exc)
            break

    s.status = outcome  # type: ignore[assignment]
    s.sync_attempts += attempts
    s.last_sync_error = error

    audit_value = ctx.audit.value_for_audit
    detail: dict[str, Any] = {
        "field_key": s.field_key,
        "value": audit_value(s.field_key, s.final_value),
        "expected_version": s.crm_version_at_extraction,
        "attempts": attempts,
        "idempotency_key": key,
    }
    if error:
        detail["error"] = error
    ctx.audit.append(p.firm_id, p.user_id, f"sync.{outcome}", meeting_id=meeting.id, suggestion_id=s.id, detail=detail)
    log_event(
        f"sync.{outcome}", logging.INFO if outcome == "synced" else logging.WARNING,
        meeting_id=meeting.id, suggestion_id=s.id, field_key=s.field_key, attempts=attempts, error=error,
    )

    result: dict[str, Any] = {"suggestion_id": s.id, "outcome": outcome, "attempts": attempts}
    if error:
        result["error"] = error
    return result


def sync_meeting(ctx: Container, p: Principal, meeting_id: str) -> tuple[Meeting, list[dict[str, Any]]]:
    meeting = visible_meeting(ctx, p, meeting_id)
    if not can_decide(p, meeting):
        raise Forbidden("Only the client's adviser can sync to the CRM")
    if meeting.status in ("extracting", "extraction_failed"):
        raise InvalidState(f"Meeting cannot be synced in status {meeting.status}")

    with ctx.lock:
        client = ctx.repos.clients.get(p.firm_id, meeting.client_id)
        if client is None:
            raise NotFound("Client not found")
        results = [
            _push_one(ctx, p, meeting, client.crm_ref, s)
            for s in meeting.suggestions
            if s.status in ("approved", "failed")
        ]
        meeting.status = meeting_status_after_sync(meeting)  # type: ignore[assignment]
        ctx.repos.meetings.save(p.firm_id, meeting)
        return meeting, results
