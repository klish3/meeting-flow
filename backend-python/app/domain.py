"""Domain model (SPEC section 3). Pydantic models so they serialise straight to the API shape."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

Role = Literal["adviser", "compliance"]
MeetingStatus = Literal["extracting", "in_review", "extraction_failed", "synced", "partially_synced"]
SuggestionStatus = Literal["pending", "approved", "rejected", "synced", "conflict", "failed"]
IssueCode = Literal[
    "invalid_enum", "invalid_type", "out_of_range", "evidence_not_found",
    "unknown_field", "no_change", "sensitive_field", "low_confidence",
]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Firm(BaseModel):
    id: str
    name: str


class User(BaseModel):
    id: str
    firm_id: str
    name: str
    role: Role
    token: str


class Client(BaseModel):
    id: str
    firm_id: str
    adviser_id: str
    name: str
    crm_ref: str


class Issue(BaseModel):
    code: IssueCode
    severity: Literal["block", "warn"]
    message: str


class Suggestion(BaseModel):
    id: str
    field_key: str
    label: str
    current_value: Any = None
    proposed_value: Any = None
    evidence: str
    confidence: float
    crm_version_at_extraction: int
    issues: list[Issue] = Field(default_factory=list)
    status: SuggestionStatus = "pending"
    final_value: Any = None
    decided_by: Optional[str] = None
    decided_at: Optional[str] = None
    reason: Optional[str] = None
    sync_attempts: int = 0
    last_sync_error: Optional[str] = None

    @property
    def has_block(self) -> bool:
        return any(i.severity == "block" for i in self.issues)


class Meeting(BaseModel):
    id: str
    firm_id: str
    client_id: str
    adviser_id: str
    created_at: str
    transcript: str
    status: MeetingStatus
    extractor: str
    error: Optional[str] = None
    suggestions: list[Suggestion] = Field(default_factory=list)

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "client_id": self.client_id,
            "created_at": self.created_at,
            "status": self.status,
            "suggestion_count": len(self.suggestions),
        }
