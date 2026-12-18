"""Loaders that combine tenant-scoped repository reads with policy checks.

firm_id always comes from the principal. Anything not visible is NotFound (404).
"""

from __future__ import annotations

from app.auth import Principal, can_view_client, can_view_meeting
from app.container import Container
from app.domain import Client, Meeting
from app.errors import NotFound


def visible_client(ctx: Container, p: Principal, client_id: str) -> Client:
    client = ctx.repos.clients.get(p.firm_id, client_id)
    if client is None or not can_view_client(p, client):
        raise NotFound("Client not found")
    return client


def visible_meeting(ctx: Container, p: Principal, meeting_id: str) -> Meeting:
    meeting = ctx.repos.meetings.get(p.firm_id, meeting_id)
    if meeting is None or not can_view_meeting(p, meeting):
        raise NotFound("Meeting not found")
    return meeting
