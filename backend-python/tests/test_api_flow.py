"""End-to-end flow through the HTTP API with TestClient."""

from dataclasses import replace

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import auth, transcript

A, C = auth("demo-alice"), auth("demo-carol")


def by_field(meeting):
    return {s["field_key"]: s for s in meeting["suggestions"]}


def test_full_flow(client):
    assert client.get("/api/health").json() == {"status": "ok", "backend": "python", "extractor": "mock"}
    assert client.get("/api/me", headers=A).json() == {
        "id": "u_alice", "name": "Alice Hart", "role": "adviser",
        "firm": {"id": "firm_amber", "name": "Amberfield Wealth (demo)"},
    }
    assert len(client.get("/api/fields", headers=A).json()["fields"]) == 19
    crm = client.get("/api/clients/c_james", headers=A).json()["crm"]
    assert crm["crm_ref"] == "XP-10022" and crm["field_versions"]["attitude_to_risk"] == 1

    r = client.post("/api/meetings", json={"client_id": "c_james", "transcript": transcript("02-review-with-injection.txt")}, headers=A)
    assert r.status_code == 201
    m = r.json()["meeting"]
    assert m["status"] == "in_review" and m["extractor"] == "mock"
    s = by_field(m)
    url = lambda sid: f"/api/meetings/{m['id']}/suggestions/{sid}/decision"

    # blocked suggestions cannot be approved as-is
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "approve"}, headers=A)
    assert r.status_code == 409 and r.json()["error"]["code"] == "blocked_by_validation"
    # edit with an invalid value -> 422; with a valid value -> approved
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "edit", "value": "TBC"}, headers=A)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "edit"}, headers=A)
    assert r.status_code == 422
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "edit", "value": "Balanced"}, headers=A)
    assert r.status_code == 200
    assert r.json()["suggestion"]["status"] == "approved" and r.json()["suggestion"]["final_value"] == "Balanced"
    assert not any(i["severity"] == "block" for i in r.json()["suggestion"]["issues"])
    # approving afterwards would use the AI's "TBC": still blocked
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "approve"}, headers=A)
    assert r.status_code == 409 and r.json()["error"]["code"] == "blocked_by_validation"
    r = client.post(url(s["attitude_to_risk"]["id"]), json={"decision": "edit", "value": "Balanced"}, headers=A)

    r = client.post(url(s["marital_status"]["id"]), json={"decision": "reject", "reason": "not stated"}, headers=A)
    assert r.json()["suggestion"]["status"] == "rejected" and r.json()["suggestion"]["reason"] == "not stated"
    for key in ("employment_status", "gross_annual_income", "total_pension_value", "vulnerability_flag", "vulnerability_notes"):
        r = client.post(url(s[key]["id"]), json={"decision": "approve"}, headers=A)
        assert r.status_code == 200 and r.json()["suggestion"]["decided_by"] == "u_alice"

    # sync with one transient rate-limit
    assert client.post("/api/dev/crm-faults", json={"mode": "rate_limit_once"}, headers=A).json() == {"mode": "rate_limit_once"}
    r = client.post(f"/api/meetings/{m['id']}/sync", headers=A)
    assert r.status_code == 200
    body = r.json()
    assert body["meeting"]["status"] == "synced"
    assert {x["outcome"] for x in body["results"]} == {"synced"}
    assert body["results"][0]["attempts"] == 2 and len(body["results"]) == 6

    crm = client.get("/api/clients/c_james", headers=A).json()["crm"]
    assert crm["fields"]["attitude_to_risk"] == "Balanced" and crm["field_versions"]["attitude_to_risk"] == 2
    assert crm["fields"]["marital_status"] == "Single"  # rejected, untouched

    # synced suggestions are final
    r = client.post(url(s["employment_status"]["id"]), json={"decision": "reject"}, headers=A)
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_state"

    # listing
    ms = client.get("/api/meetings?client_id=c_james", headers=A).json()["meetings"]
    assert ms == [{"id": m["id"], "client_id": "c_james", "created_at": m["created_at"], "status": "synced", "suggestion_count": 7}]

    # audit: meeting events in order; firm chain valid; sensitive values redacted
    events = client.get(f"/api/meetings/{m['id']}/audit", headers=A).json()["events"]
    actions = [e["action"] for e in events]
    assert actions[:2] == ["meeting.created", "extraction.completed"]
    assert actions.count("sync.synced") == 6 and "suggestion.edited" in actions and "suggestion.rejected" in actions
    vuln = [e for e in events if e["detail"].get("field_key") == "vulnerability_notes"]
    assert vuln and all(e["detail"].get("after", "[redacted]") == "[redacted]" for e in vuln)
    assert "transcript" not in str(events[0]["detail"]).replace("transcript_", "")

    firm = client.get("/api/audit", headers=C).json()
    assert firm["chain_valid"] is True
    assert [e["seq"] for e in firm["events"]] == list(range(1, len(firm["events"]) + 1))


def test_conflict_flow_over_http(client):
    m = client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": transcript("01-annual-review-sarah.txt")}, headers=A).json()["meeting"]
    sid = by_field(m)["occupation"]["id"]
    client.post(f"/api/meetings/{m['id']}/suggestions/{sid}/decision", json={"decision": "approve"}, headers=A)
    client.post("/api/dev/crm-faults", json={"mode": "conflict_next"}, headers=A)
    body = client.post(f"/api/meetings/{m['id']}/sync", headers=A).json()
    assert body["results"][0]["outcome"] == "conflict"
    assert body["meeting"]["status"] == "partially_synced"


def test_server_error_always_over_http(client):
    m = client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": transcript("01-annual-review-sarah.txt")}, headers=A).json()["meeting"]
    sid = by_field(m)["cash_savings" if "cash_savings" in by_field(m) else "has_will"]["id"]
    client.post(f"/api/meetings/{m['id']}/suggestions/{sid}/decision", json={"decision": "approve"}, headers=A)
    client.post("/api/dev/crm-faults", json={"mode": "server_error_always"}, headers=A)
    body = client.post(f"/api/meetings/{m['id']}/sync", headers=A).json()
    assert body["results"][0] == {"suggestion_id": sid, "outcome": "failed", "attempts": 3, "error": body["results"][0]["error"]}
    assert body["meeting"]["status"] == "partially_synced"


def test_request_validation_and_unknown_routes(client):
    r = client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": ""}, headers=A)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": "x" * 50_001}, headers=A)
    assert r.status_code == 422
    r = client.post("/api/meetings", content=b"not json", headers={**A, "Content-Type": "application/json"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = client.get("/api/does-not-exist", headers=A)
    assert r.status_code == 404 and r.json() == {"error": {"code": "not_found", "message": "Not found"}}
    r = client.post("/api/dev/crm-faults", json={"mode": "explode"}, headers=A)
    assert r.status_code == 422


def test_reset_restores_seed(client):
    client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": "x"}, headers=A)
    assert client.post("/api/dev/reset", headers=A).json() == {"ok": True}
    assert client.get("/api/meetings", headers=A).json()["meetings"] == []
    assert client.get("/api/audit", headers=C).json()["events"] == []
    assert client.post("/api/dev/reset").status_code == 401


def test_dev_endpoints_absent_in_production():
    c = TestClient(create_app(replace(Settings(), app_env="production")))
    assert c.post("/api/dev/reset", headers=A).status_code == 404
    assert c.post("/api/dev/crm-faults", json={"mode": "none"}, headers=A).status_code == 404


def test_cors_preflight(client):
    r = client.options("/api/me", headers={
        "Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Authorization",
    })
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "http://localhost:5173"
