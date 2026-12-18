"""Client read use cases."""

from __future__ import annotations

from typing import Any

from app.auth import Principal, can_view_client
from app.container import Container
from app.services.access import visible_client


def list_clients(ctx: Container, p: Principal) -> list[dict[str, Any]]:
    return [
        {"id": c.id, "name": c.name, "adviser_id": c.adviser_id, "crm_ref": c.crm_ref}
        for c in ctx.repos.clients.list(p.firm_id)
        if can_view_client(p, c)
    ]


def get_client(ctx: Container, p: Principal, client_id: str) -> dict[str, Any]:
    c = visible_client(ctx, p, client_id)
    return {
        "client": {"id": c.id, "name": c.name, "adviser_id": c.adviser_id, "crm_ref": c.crm_ref},
        "crm": ctx.crm.get_record(p.firm_id, c.crm_ref),
    }
