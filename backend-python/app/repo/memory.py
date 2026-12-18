"""In-memory repositories.

Every read/write method takes `firm_id` first: tenant scoping is structural. A MongoDB
implementation would slot behind the same method signatures. The one exception is
`UserRepo.by_token`, which runs *before* we know the firm (it is how we learn it).
"""

from __future__ import annotations

import threading
from typing import Any, Optional

from app.domain import Client, Firm, Meeting, User


class FirmRepo:
    def __init__(self) -> None:
        self._firms: dict[str, Firm] = {}

    def load(self, firms: list[dict[str, Any]]) -> None:
        self._firms = {f["id"]: Firm(**f) for f in firms}

    def get(self, firm_id: str) -> Optional[Firm]:
        return self._firms.get(firm_id)


class UserRepo:
    def __init__(self) -> None:
        self._by_token: dict[str, User] = {}

    def load(self, users: list[dict[str, Any]]) -> None:
        self._by_token = {u["token"]: User(**u) for u in users}

    def by_token(self, token: str) -> Optional[User]:
        return self._by_token.get(token)


class ClientRepo:
    def __init__(self) -> None:
        self._clients: dict[str, dict[str, Client]] = {}

    def load(self, clients: list[dict[str, Any]]) -> None:
        self._clients = {}
        for c in clients:
            self._clients.setdefault(c["firm_id"], {})[c["id"]] = Client(**c)

    def list(self, firm_id: str) -> list[Client]:
        return list(self._clients.get(firm_id, {}).values())

    def get(self, firm_id: str, client_id: str) -> Optional[Client]:
        return self._clients.get(firm_id, {}).get(client_id)


class MeetingRepo:
    def __init__(self) -> None:
        self._meetings: dict[str, dict[str, Meeting]] = {}
        self._order: dict[str, int] = {}
        self._counter = 0

    def clear(self) -> None:
        self._meetings.clear()
        self._order.clear()

    def add(self, firm_id: str, meeting: Meeting) -> None:
        assert meeting.firm_id == firm_id
        self._counter += 1
        self._order[meeting.id] = self._counter
        self._meetings.setdefault(firm_id, {})[meeting.id] = meeting

    def save(self, firm_id: str, meeting: Meeting) -> None:
        assert meeting.firm_id == firm_id
        self._meetings.setdefault(firm_id, {})[meeting.id] = meeting

    def get(self, firm_id: str, meeting_id: str) -> Optional[Meeting]:
        return self._meetings.get(firm_id, {}).get(meeting_id)

    def list(self, firm_id: str) -> list[Meeting]:
        """Newest first."""
        ms = list(self._meetings.get(firm_id, {}).values())
        return sorted(ms, key=lambda m: self._order.get(m.id, 0), reverse=True)


class AuditRepo:
    """Append-only store; hashing lives in app.audit."""

    def __init__(self) -> None:
        self._events: dict[str, list[dict[str, Any]]] = {}
        self.lock = threading.Lock()

    def clear(self) -> None:
        self._events.clear()

    def last(self, firm_id: str) -> Optional[dict[str, Any]]:
        events = self._events.get(firm_id)
        return events[-1] if events else None

    def append(self, firm_id: str, event: dict[str, Any]) -> None:
        assert event["firm_id"] == firm_id
        self._events.setdefault(firm_id, []).append(event)

    def list(self, firm_id: str) -> list[dict[str, Any]]:
        return [dict(e) for e in self._events.get(firm_id, [])]

    # Test hook used by tamper-detection tests only.
    def _raw(self, firm_id: str) -> list[dict[str, Any]]:
        return self._events.get(firm_id, [])


class Repos:
    def __init__(self) -> None:
        self.firms = FirmRepo()
        self.users = UserRepo()
        self.clients = ClientRepo()
        self.meetings = MeetingRepo()
        self.audit = AuditRepo()

    def load_seed(self, seed: dict[str, Any]) -> None:
        self.firms.load(seed["firms"])
        self.users.load(seed["users"])
        self.clients.load(seed["clients"])
        self.meetings.clear()
        self.audit.clear()
