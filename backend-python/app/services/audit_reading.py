"""Read the audit trail: per meeting (anyone who can see the meeting), per firm (compliance)."""

from __future__ import annotations

from typing import Any

from app.audit import verify_chain
from app.auth import Principal, can_view_firm_audit
from app.container import Container
from app.errors import Forbidden
from app.services.access import visible_meeting


def meeting_audit(ctx: Container, p: Principal, meeting_id: str) -> list[dict[str, Any]]:
    meeting = visible_meeting(ctx, p, meeting_id)
    return ctx.audit.list_for_meeting(p.firm_id, meeting.id)


def firm_audit(ctx: Container, p: Principal) -> dict[str, Any]:
    if not can_view_firm_audit(p):
        raise Forbidden("Only compliance can read the firm audit log")
    events = ctx.audit.list(p.firm_id)
    return {"events": events, "chain_valid": verify_chain(events)}
