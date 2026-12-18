import json
import logging

from app.logging import REDACTED, JsonFormatter, redact

SENS = {"health_notes", "vulnerability_flag", "vulnerability_notes"}


def test_redacts_authorization_header_and_bearer_tokens():
    out = redact({"headers": {"Authorization": "Bearer demo-alice"}, "msg": "got Bearer abc.def-123 here"}, SENS)
    assert out["headers"]["Authorization"] == REDACTED
    assert "abc.def-123" not in out["msg"] and "Bearer [redacted]" in out["msg"]


def test_redacts_anthropic_keys_anywhere():
    key = "sk-ant-api03-AbC_dEf-123"
    out = redact({"err": f"bad key {key}", "nested": [key]}, SENS)
    assert key not in json.dumps(out)


def test_redacts_sensitive_field_values():
    out = redact(
        {
            "health_notes": "type 2 diabetes",
            "row": {"field_key": "health_notes", "proposed_value": "diabetes", "current_value": "", "label": "Health notes"},
            "ok": {"field_key": "cash_savings", "proposed_value": 52000},
        },
        SENS,
    )
    assert out["health_notes"] == REDACTED
    assert out["row"]["proposed_value"] == REDACTED and out["row"]["current_value"] == REDACTED
    assert out["row"]["label"] == "Health notes"
    assert out["ok"]["proposed_value"] == 52000


def test_transcript_replaced_by_fingerprint():
    out = redact({"transcript": "I was diagnosed with something"}, SENS)
    assert set(out["transcript"]) == {"length", "sha256"}


def test_formatter_applies_redaction():
    rec = logging.LogRecord("t", logging.INFO, __file__, 1, "Bearer secret-token", None, None)
    rec.fields = {"authorization": "Bearer x", "transcript": "secret words"}
    line = JsonFormatter().format(rec)
    assert "secret-token" not in line and "secret words" not in line
