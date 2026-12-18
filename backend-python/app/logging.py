"""Structured JSON logging with redaction (SPEC section 8).

Never log transcripts: callers log length and a hash. `redact()` is a second line of
defence that scrubs Authorization headers, bearer tokens, Anthropic keys, transcript
fields and the values of sensitive fact-find fields.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import sys
from datetime import datetime, timezone
from typing import Any, Iterable

REDACTED = "[redacted]"

_API_KEY_RE = re.compile(r"sk-ant-[A-Za-z0-9_-]+")
_BEARER_RE = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]+")
_SECRET_KEYS = {"authorization", "token", "api_key", "x-api-key", "password", "cookie"}
_VALUE_KEYS = {"value", "proposed_value", "current_value", "final_value", "before", "after"}

# Default sensitive field keys; the app overrides from the catalog at start-up.
_sensitive_fields: frozenset[str] = frozenset({"health_notes", "vulnerability_flag", "vulnerability_notes"})


def set_sensitive_fields(keys: Iterable[str]) -> None:
    global _sensitive_fields
    _sensitive_fields = frozenset(keys)


def transcript_fingerprint(transcript: str) -> dict[str, Any]:
    return {"length": len(transcript), "sha256": hashlib.sha256(transcript.encode("utf-8")).hexdigest()}


def redact(obj: Any, sensitive_fields: Iterable[str] | None = None) -> Any:
    sens = frozenset(sensitive_fields) if sensitive_fields is not None else _sensitive_fields
    return _redact(obj, sens)


def _redact(obj: Any, sens: frozenset[str]) -> Any:
    if isinstance(obj, str):
        return _BEARER_RE.sub("Bearer " + REDACTED, _API_KEY_RE.sub(REDACTED, obj))
    if isinstance(obj, (list, tuple)):
        return [_redact(v, sens) for v in obj]
    if isinstance(obj, dict):
        is_sensitive_row = obj.get("field_key") in sens
        out: dict[str, Any] = {}
        for k, v in obj.items():
            lk = str(k).lower()
            if lk in _SECRET_KEYS:
                out[k] = REDACTED
            elif lk == "transcript" and isinstance(v, str):
                out[k] = transcript_fingerprint(v)
            elif k in sens:
                out[k] = REDACTED
            elif is_sensitive_row and lk in _VALUE_KEYS:
                out[k] = REDACTED
            else:
                out[k] = _redact(v, sens)
        return out
    return obj


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": record.levelname.lower(),
            "logger": record.name,
            "msg": record.getMessage(),
        }
        extra = getattr(record, "fields", None)
        if isinstance(extra, dict):
            payload.update(extra)
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else None
        return json.dumps(redact(payload), default=str)


def get_logger(name: str = "meetingflow") -> logging.Logger:
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    return logger


def log_event(event: str, level: int = logging.INFO, **fields: Any) -> None:
    get_logger().log(level, event, extra={"fields": fields})
