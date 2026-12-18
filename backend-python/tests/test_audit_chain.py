import hashlib
import json

from app.audit import GENESIS, AuditLog, canonical_json, verify_chain
from app.repo.memory import AuditRepo


def make_log():
    return AuditLog(AuditRepo(), {"health_notes"})


def test_chain_links_and_hash_formula():
    log = make_log()
    e1 = log.append("f1", "u1", "meeting.created", meeting_id="m1", detail={"b": 1, "a": "x"})
    e2 = log.append("f1", "u1", "suggestion.approved", meeting_id="m1", suggestion_id="s_1")
    assert e1["seq"] == 1 and e1["prev_hash"] == GENESIS
    assert e2["seq"] == 2 and e2["prev_hash"] == e1["hash"]
    body = {k: v for k, v in e1.items() if k != "hash"}
    expected = hashlib.sha256((GENESIS + json.dumps(body, sort_keys=True, separators=(",", ":"))).encode()).hexdigest()
    assert e1["hash"] == expected
    assert verify_chain(log.list("f1"))


def test_canonical_json_is_sorted_and_compact():
    assert canonical_json({"b": 1, "a": {"d": 2, "c": [1, 2]}}) == '{"a":{"c":[1,2],"d":2},"b":1}'


def test_chains_are_per_firm():
    log = make_log()
    log.append("f1", "u1", "x")
    e = log.append("f2", "u2", "x")
    assert e["seq"] == 1 and e["prev_hash"] == GENESIS


def test_tampering_is_detected():
    log = make_log()
    for i in range(3):
        log.append("f1", "u1", "suggestion.approved", detail={"after": i})
    assert verify_chain(log.list("f1"))

    raw = log.repo._raw("f1")
    raw[1]["detail"]["after"] = 999  # edit a past event
    assert not verify_chain(log.list("f1"))
    raw[1]["detail"]["after"] = 1
    assert verify_chain(log.list("f1"))

    del raw[1]  # delete an event
    assert not verify_chain(log.list("f1"))


def test_sensitive_values_redacted_in_detail():
    log = make_log()
    assert log.value_for_audit("health_notes", "diabetes") == "[redacted]"
    assert log.value_for_audit("cash_savings", 5) == 5


def test_integral_floats_hash_like_javascript():
    log = make_log()
    e = log.append("f1", "u1", "suggestion.edited", detail={"after": 88000.0, "x": [1.0, 2.5]})
    assert e["detail"] == {"after": 88000, "x": [1, 2.5]} and isinstance(e["detail"]["after"], int)
    assert '"after":88000,' in canonical_json({k: v for k, v in e.items() if k != "hash"})
    assert verify_chain(log.list("f1"))
