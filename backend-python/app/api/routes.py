"""HTTP routes (SPEC section 5). Parsing, auth and response shaping only; no business logic."""

from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.auth import Principal
from app.container import Container
from app.crm.mock_crm import FAULT_MODES
from app.api.deps import get_ctx, get_principal
from app.services import audit_reading, clients, decisions, meetings, sync

router = APIRouter(prefix="/api")
dev_router = APIRouter(prefix="/api/dev")

MAX_TRANSCRIPT = 50_000


# --- request models ------------------------------------------------------------------
class CreateMeetingBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    client_id: str = Field(min_length=1)
    transcript: str = Field(min_length=1, max_length=MAX_TRANSCRIPT)


class DecisionBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    decision: Literal["approve", "reject", "edit"]
    value: Any = None
    reason: Optional[str] = Field(default=None, max_length=2000)


class FaultBody(BaseModel):
    mode: Literal["none", "rate_limit_once", "server_error_always", "conflict_next"]


assert set(FaultBody.model_fields["mode"].annotation.__args__) == set(FAULT_MODES)  # type: ignore[union-attr]


# --- routes ----------------------------------------------------------------------------
@router.get("/health")
def health(ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return {"status": "ok", "backend": "python", "extractor": ctx.extractor.name}


@router.get("/me")
def me(p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    firm = ctx.repos.firms.get(p.firm_id)
    return {
        "id": p.user_id,
        "name": p.name,
        "role": p.role,
        "firm": {"id": p.firm_id, "name": firm.name if firm else p.firm_id},
    }


@router.get("/fields")
def fields(p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return {"fields": ctx.shared.fields}


@router.get("/clients")
def list_clients(p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return {"clients": clients.list_clients(ctx, p)}


@router.get("/clients/{client_id}")
def get_client(client_id: str, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return clients.get_client(ctx, p, client_id)


@router.post("/meetings", status_code=201)
def create_meeting(
    body: CreateMeetingBody, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)
) -> dict[str, Any]:
    m = meetings.create_meeting(ctx, p, body.client_id, body.transcript)
    return {"meeting": m.model_dump()}


@router.get("/meetings")
def list_meetings(
    client_id: Optional[str] = Query(default=None),
    p: Principal = Depends(get_principal),
    ctx: Container = Depends(get_ctx),
) -> dict[str, Any]:
    return {"meetings": meetings.list_meetings(ctx, p, client_id)}


@router.get("/meetings/{meeting_id}")
def get_meeting(meeting_id: str, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return {"meeting": meetings.get_meeting(ctx, p, meeting_id).model_dump()}


@router.post("/meetings/{meeting_id}/suggestions/{suggestion_id}/decision")
def decide(
    meeting_id: str,
    suggestion_id: str,
    body: DecisionBody,
    p: Principal = Depends(get_principal),
    ctx: Container = Depends(get_ctx),
) -> dict[str, Any]:
    kwargs: dict[str, Any] = {"reason": body.reason}
    if "value" in body.model_fields_set:
        kwargs["value"] = body.value
    s = decisions.decide(ctx, p, meeting_id, suggestion_id, body.decision, **kwargs)
    return {"suggestion": s.model_dump()}


@router.post("/meetings/{meeting_id}/sync")
def sync_meeting(meeting_id: str, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    m, results = sync.sync_meeting(ctx, p, meeting_id)
    return {"meeting": m.model_dump(), "results": results}


@router.get("/meetings/{meeting_id}/audit")
def meeting_audit(meeting_id: str, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return {"events": audit_reading.meeting_audit(ctx, p, meeting_id)}


@router.get("/audit")
def firm_audit(p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    return audit_reading.firm_audit(ctx, p)


# --- dev only (not mounted when APP_ENV=production) -------------------------------------
@dev_router.post("/crm-faults")
def crm_faults(body: FaultBody, p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    with ctx.lock:
        ctx.crm.set_fault_mode(p.firm_id, body.mode)
        ctx.audit.append(p.firm_id, p.user_id, "dev.crm_faults", detail={"mode": body.mode})
    return {"mode": body.mode}


@dev_router.post("/reset")
def reset(p: Principal = Depends(get_principal), ctx: Container = Depends(get_ctx)) -> dict[str, Any]:
    ctx.reset()
    return {"ok": True}
