"""Principal resolution and policy functions (SPEC section 2).

In production the token lookup is replaced by the identity provider (OIDC / Xplan SSO);
the policy functions stay the same.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from app.domain import Client, Meeting, Role
from app.errors import Unauthorized
from app.repo.memory import UserRepo


@dataclass(frozen=True)
class Principal:
    user_id: str
    firm_id: str
    role: Role
    name: str


def principal_from_header(authorization: Optional[str], users: UserRepo) -> Principal:
    if not authorization:
        raise Unauthorized("Missing bearer token")
    scheme, _, token = authorization.strip().partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise Unauthorized("Missing bearer token")
    user = users.by_token(token.strip())
    if user is None:
        raise Unauthorized("Unknown token")
    return Principal(user_id=user.id, firm_id=user.firm_id, role=user.role, name=user.name)


# --- policy -----------------------------------------------------------------
# Visibility failures become 404 (do not leak existence); capability failures 403.


def can_view_client(p: Principal, client: Client) -> bool:
    if client.firm_id != p.firm_id:
        return False
    return p.role == "compliance" or client.adviser_id == p.user_id


def can_view_meeting(p: Principal, meeting: Meeting) -> bool:
    if meeting.firm_id != p.firm_id:
        return False
    return p.role == "compliance" or meeting.adviser_id == p.user_id


def can_decide(p: Principal, meeting: Meeting) -> bool:
    """Approve / edit / reject / sync / create meetings: the owning adviser only."""
    return p.role == "adviser" and meeting.firm_id == p.firm_id and meeting.adviser_id == p.user_id


def can_create_meeting(p: Principal, client: Client) -> bool:
    return p.role == "adviser" and can_view_client(p, client)


def can_view_firm_audit(p: Principal) -> bool:
    return p.role == "compliance"
