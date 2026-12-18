"""Create meeting + extract (SPEC section 4 steps 1-3), list and read meetings."""

from __future__ import annotations

import logging
import uuid
from typing import Any, Optional

from app.auth import Principal, can_create_meeting, can_view_meeting
from app.container import Container
from app.domain import Meeting, Suggestion, utc_now
from app.errors import Forbidden
from app.extraction.base import ExtractionError
from app.extraction.validate import validate_proposal
from app.logging import log_event, transcript_fingerprint
from app.services.access import visible_client, visible_meeting


def create_meeting(ctx: Container, p: Principal, client_id: str, transcript: str) -> Meeting:
    client = visible_client(ctx, p, client_id)
    if not can_create_meeting(p, client):
        raise Forbidden("Only the client's adviser can create meetings")

    with ctx.lock:
        meeting = Meeting(
            id=f"m_{uuid.uuid4().hex[:12]}",
            firm_id=p.firm_id,
            client_id=client.id,
            adviser_id=client.adviser_id,
            created_at=utc_now(),
            transcript=transcript,
            status="extracting",
            extractor=ctx.extractor.name,
        )
        ctx.repos.meetings.add(p.firm_id, meeting)
        fp = transcript_fingerprint(transcript)
        ctx.audit.append(
            p.firm_id, p.user_id, "meeting.created", meeting_id=meeting.id,
            detail={"client_id": client.id, "transcript_length": fp["length"], "transcript_sha256": fp["sha256"]},
        )

        record = ctx.crm.get_record(p.firm_id, client.crm_ref)
        current_values = record["fields"]
        fields = ctx.shared.fields

        try:
            proposals = ctx.extractor.extract(transcript, fields, current_values)
        except Exception as exc:  # never fabricate suggestions on failure
            message = str(exc) if isinstance(exc, ExtractionError) else f"Extractor error ({type(exc).__name__})"
            meeting.status = "extraction_failed"
            meeting.error = message
            ctx.repos.meetings.save(p.firm_id, meeting)
            ctx.audit.append(
                p.firm_id, p.user_id, "extraction.failed", meeting_id=meeting.id,
                detail={"extractor": ctx.extractor.name, "error": message},
            )
            log_event("extraction.failed", logging.WARNING, meeting_id=meeting.id, error=message, **{"transcript_" + k: v for k, v in fp.items()})
            return meeting

        dropped = 0
        for raw in proposals:
            field = ctx.shared.fields_by_key.get(raw.field_key)
            current = current_values.get(raw.field_key)
            issues = validate_proposal(
                field=field,
                proposed_value=raw.proposed_value,
                evidence=raw.evidence,
                confidence=raw.confidence,
                current_value=current,
                transcript=transcript,
            )
            if issues is None or field is None:
                dropped += 1
                ctx.audit.append(
                    p.firm_id, p.user_id, "extraction.dropped", meeting_id=meeting.id,
                    detail={"field_key": raw.field_key, "reason": "unknown_field"},
                )
                continue
            meeting.suggestions.append(Suggestion(
                id=f"s_{len(meeting.suggestions) + 1}",
                field_key=raw.field_key,
                label=field.get("label", raw.field_key),
                current_value=current,
                proposed_value=raw.proposed_value,
                evidence=raw.evidence,
                confidence=raw.confidence,
                crm_version_at_extraction=record["field_versions"].get(raw.field_key, 1),
                issues=issues,
            ))

        meeting.status = "in_review"
        ctx.repos.meetings.save(p.firm_id, meeting)
        ctx.audit.append(
            p.firm_id, p.user_id, "extraction.completed", meeting_id=meeting.id,
            detail={
                "extractor": ctx.extractor.name,
                "suggestion_count": len(meeting.suggestions),
                "dropped_count": dropped,
                "blocked_count": sum(1 for s in meeting.suggestions if s.has_block),
            },
        )
        log_event(
            "extraction.completed", meeting_id=meeting.id, extractor=ctx.extractor.name,
            suggestions=len(meeting.suggestions), dropped=dropped, **{"transcript_" + k: v for k, v in fp.items()},
        )
        return meeting


def list_meetings(ctx: Container, p: Principal, client_id: Optional[str] = None) -> list[dict[str, Any]]:
    if client_id is not None:
        visible_client(ctx, p, client_id)  # 404 if not visible
    return [
        m.summary()
        for m in ctx.repos.meetings.list(p.firm_id)
        if can_view_meeting(p, m) and (client_id is None or m.client_id == client_id)
    ]


def get_meeting(ctx: Container, p: Principal, meeting_id: str) -> Meeting:
    return visible_meeting(ctx, p, meeting_id)
