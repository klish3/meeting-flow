"""Validation of AI output and adviser edits (SPEC section 6).

"An agent saying it's done is a claim": every proposal is checked against the field
catalog and the transcript before an adviser sees it.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Optional

from app.domain import Issue

LOW_CONFIDENCE = 0.6
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_WS_RE = re.compile(r"\s+")
_QUOTES = "\"'\u201c\u201d\u2018\u2019`"


def _block(code: str, message: str) -> Issue:
    return Issue(code=code, severity="block", message=message)  # type: ignore[arg-type]


def _warn(code: str, message: str) -> Issue:
    return Issue(code=code, severity="warn", message=message)  # type: ignore[arg-type]


def _is_number(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v  # excludes NaN


def check_value(field: dict[str, Any], value: Any) -> list[Issue]:
    """Type, enum and range checks. Returns block issues only."""
    ftype = field["type"]
    label = field.get("label", field["key"])
    if ftype == "enum":
        options = field.get("options", [])
        if not isinstance(value, str) or value not in options:
            return [_block("invalid_enum", f"{label}: {value!r} is not one of {', '.join(options)}")]
        return []
    if ftype == "number":
        if not _is_number(value):
            return [_block("invalid_type", f"{label}: expected a number")]
        if field.get("integer") and float(value) != int(value):
            return [_block("invalid_type", f"{label}: expected a whole number")]
        lo, hi = field.get("min"), field.get("max")
        if (lo is not None and value < lo) or (hi is not None and value > hi):
            return [_block("out_of_range", f"{label}: {value} is outside {lo}..{hi}")]
        return []
    if ftype == "boolean":
        if not isinstance(value, bool):
            return [_block("invalid_type", f"{label}: expected true or false")]
        return []
    if ftype == "date":
        ok = isinstance(value, str) and bool(_DATE_RE.match(value))
        if ok:
            try:
                date.fromisoformat(value)
            except ValueError:
                ok = False
        if not ok:
            return [_block("invalid_type", f"{label}: expected a date YYYY-MM-DD")]
        return []
    # string
    if not isinstance(value, str) or not value.strip():
        return [_block("invalid_type", f"{label}: expected non-empty text")]
    return []


def normalise(text: str) -> str:
    return _WS_RE.sub(" ", text.strip().strip(_QUOTES).strip().lower())


def evidence_in_transcript(evidence: str, transcript: str) -> bool:
    ev = normalise(evidence or "")
    return bool(ev) and ev in _WS_RE.sub(" ", transcript.lower())


def values_equal(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    return a == b


def _common_warnings(field: dict[str, Any], value: Any, current: Any) -> list[Issue]:
    out: list[Issue] = []
    label = field.get("label", field["key"])
    if values_equal(value, current):
        out.append(_warn("no_change", f"{label}: same as the current CRM value"))
    if field.get("sensitive"):
        out.append(_warn("sensitive_field", f"{label} is special-category data; check consent and wording"))
    return out


def validate_proposal(
    *,
    field: Optional[dict[str, Any]],
    proposed_value: Any,
    evidence: str,
    confidence: float,
    current_value: Any,
    transcript: str,
) -> Optional[list[Issue]]:
    """Issues for an extractor proposal, or None if the field is unknown (drop it)."""
    if field is None:
        return None
    issues = check_value(field, proposed_value)
    if not evidence_in_transcript(evidence, transcript):
        issues.append(_block("evidence_not_found", "Quoted evidence does not appear in the transcript"))
    issues.extend(_common_warnings(field, proposed_value, current_value))
    if confidence < LOW_CONFIDENCE:
        issues.append(_warn("low_confidence", f"Extractor confidence {confidence:.2f} is below {LOW_CONFIDENCE}"))
    return issues


def validate_edit(field: dict[str, Any], value: Any, current_value: Any) -> list[Issue]:
    """Issues for an adviser-supplied value. No evidence or confidence checks."""
    return check_value(field, value) + _common_warnings(field, value, current_value)
