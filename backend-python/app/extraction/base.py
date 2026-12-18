"""Extractor interface (SPEC section 7)."""

from __future__ import annotations

from typing import Any, Protocol, Union

from pydantic import BaseModel


class RawProposal(BaseModel):
    field_key: str
    proposed_value: Union[bool, int, float, str, None]
    evidence: str
    confidence: float


class ExtractionError(Exception):
    """Raised on any extractor failure. The meeting becomes extraction_failed; we never
    fabricate suggestions. The message must not contain transcript text or credentials."""


class Extractor(Protocol):
    name: str

    def extract(
        self,
        transcript: str,
        fields: list[dict[str, Any]],
        current_values: dict[str, Any],
    ) -> list[RawProposal]: ...
