"""FastAPI dependencies: the container and the authenticated principal."""

from __future__ import annotations

from typing import Optional

from fastapi import Header, Request

from app.auth import Principal, principal_from_header
from app.container import Container


def get_ctx(request: Request) -> Container:
    return request.app.state.container


def get_principal(request: Request, authorization: Optional[str] = Header(default=None)) -> Principal:
    ctx: Container = request.app.state.container
    return principal_from_header(authorization, ctx.repos.users)
