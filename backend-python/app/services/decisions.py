"""Adviser decides on a suggestion: approve, edit or reject (SPEC section 4 step 4)."""

from __future__ import annotations

from typing import Any, Literal, Optional

from app.auth import Principal, can_decide
from app.audit import normalise_numbers
from app.container import Container
from app.domain import Meeting, Suggestion, utc_now
from app.errors import BlockedByValidation, Forbidden, InvalidState, NotFound, ValidationFailed
from app.extraction.validate import validate_edit, validate_proposal
from app.services.access import visible_meeting

Decision = Literal["approve", "reject", "edit"]
_MISSING = object()


def _find(meeting: Meeting, suggestion_id: str) -> Suggestion:
    for s in meeting.suggestions:
        if s.id == suggestion_id:
            return s
    raise NotFound("Suggestion not found")


def _crm_now(ctx: Container, p: Principal, meeting: Meeting, s: Suggestion) -> tuple[Any, int]:
    """After a conflict the adviser decides again against the CRM's *new* value and version."""
    client = ctx.repos.clients.get(p.firm_id, meeting.client_id)
    if client is None:
        raise NotFound("Client not found")
    record = ctx.crm.get_record(p.firm_id, client.crm_ref)
    return record["fields"].get(s.field_key), record["field_versions"].get(s.field_key, 1)


def decide(
    ctx: Container,
    p: Principal,
    meeting_id: str,
    suggestion_id: str,
    decision: Decision,
    value: Any = _MISSING,
    reason: Optional[str] = None,
) -> Suggestion:
    meeting = visible_meeting(ctx, p, meeting_id)
    s = _find(meeting, suggestion_id)
    if not can_decide(p, meeting):
        raise Forbidden("Only the client's adviser can decide on suggestions")

    with ctx.lock:
        if s.status == "synced":
            raise InvalidState("Suggestion is already synced to the CRM")
        field = ctx.shared.fields_by_key[s.field_key]
        audit_value = ctx.audit.value_for_audit
        was_conflict = s.status == "conflict"

        if decision == "approve":
            current, version = s.current_value, s.crm_version_at_extraction
            if was_conflict:
                current, version = _crm_now(ctx, p, meeting, s)
            # `issues` may describe an earlier edit; approving uses proposed_value, so
            # re-validate the AI proposal itself. Nothing is changed if it is blocked.
            issues = validate_proposal(
                field=field, proposed_value=s.proposed_value, evidence=s.evidence,
                confidence=s.confidence, current_value=current, transcript=meeting.transcript,
            ) or []
            blocks = sorted({i.code for i in issues if i.severity == "block"})
            if blocks:
                raise BlockedByValidation(
                    f"Cannot approve as-is: blocked by {', '.join(blocks)}. Edit to a valid value or reject."
                )
            s.current_value, s.crm_version_at_extraction, s.issues = current, version, issues
            s.status, s.final_value, s.reason = "approved", s.proposed_value, None
            action = "suggestion.approved"
            detail = {
                "field_key": s.field_key,
                "before": audit_value(s.field_key, s.current_value),
                "after": audit_value(s.field_key, s.final_value),
            }

        elif decision == "edit":
            if value is _MISSING:
                raise ValidationFailed("An edit requires a value")
            value = normalise_numbers(value)
            current, version = s.current_value, s.crm_version_at_extraction
            if was_conflict:
                current, version = _crm_now(ctx, p, meeting, s)
            issues = validate_edit(field, value, current)
            blocks = [i for i in issues if i.severity == "block"]
            if blocks:
                raise ValidationFailed("; ".join(i.message for i in blocks))
            s.current_value, s.crm_version_at_extraction = current, version
            s.status, s.final_value, s.reason, s.issues = "approved", value, None, issues
            action = "suggestion.edited"
            detail = {
                "field_key": s.field_key,
                "before": audit_value(s.field_key, s.current_value),
                "proposed": audit_value(s.field_key, s.proposed_value),
                "after": audit_value(s.field_key, value),
                "warnings": [i.code for i in issues],
            }

        else:  # reject
            s.status, s.final_value, s.reason = "rejected", None, reason
            action = "suggestion.rejected"
            detail = {"field_key": s.field_key, "reason": reason}

        s.decided_by, s.decided_at = p.user_id, utc_now()
        ctx.repos.meetings.save(p.firm_id, meeting)
        ctx.audit.append(p.firm_id, p.user_id, action, meeting_id=meeting.id, suggestion_id=s.id, detail=detail)
        return s
