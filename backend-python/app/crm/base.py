"""CRM adapter interface: the boundary to a system we do not control (Xplan, Intelliflo...)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, TypedDict


class CrmRecordView(TypedDict):
    crm_ref: str
    fields: dict[str, Any]
    field_versions: dict[str, int]


class UpdateResult(TypedDict):
    crm_ref: str
    field_key: str
    version: int


class CrmError(Exception):
    retryable = False


class CrmRetryableError(CrmError):
    """Rate limit (429) or server error (5xx): safe to retry with the same idempotency key."""

    retryable = True

    def __init__(self, status: int, message: str):
        super().__init__(f"{status} {message}")
        self.status = status


class CrmConflictError(CrmError):
    """Optimistic concurrency failure: the field changed in the CRM since we read it."""

    def __init__(self, field_key: str, expected_version: int, current_version: int):
        super().__init__(
            f"Version conflict on {field_key}: expected {expected_version}, CRM has {current_version}"
        )
        self.current_version = current_version


class CrmNotFoundError(CrmError):
    pass


class CrmAdapter(ABC):
    @abstractmethod
    def get_record(self, firm_id: str, crm_ref: str) -> CrmRecordView: ...

    @abstractmethod
    def update_field(
        self,
        firm_id: str,
        crm_ref: str,
        field_key: str,
        value: Any,
        expected_version: int,
        idempotency_key: str,
    ) -> UpdateResult: ...
