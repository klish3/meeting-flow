"""Tenancy and role policy through the HTTP layer."""

import pytest

from tests.conftest import auth, transcript


@pytest.fixture
def sarah_meeting(client):
    r = client.post(
        "/api/meetings", json={"client_id": "c_sarah", "transcript": transcript("01-annual-review-sarah.txt")},
        headers=auth("demo-alice"),
    )
    assert r.status_code == 201
    return r.json()["meeting"]


def err(r):
    return r.status_code, r.json()["error"]["code"]


def test_missing_or_unknown_token_is_401(client):
    assert err(client.get("/api/me")) == (401, "unauthorized")
    assert err(client.get("/api/me", headers=auth("nope"))) == (401, "unauthorized")
    assert client.get("/api/health").status_code == 200


def test_client_lists_are_scoped(client):
    ids = lambda t: sorted(c["id"] for c in client.get("/api/clients", headers=auth(t)).json()["clients"])
    assert ids("demo-alice") == ["c_james", "c_sarah"]
    assert ids("demo-bob") == ["c_priya"]
    assert ids("demo-carol") == ["c_james", "c_priya", "c_sarah"]
    assert ids("demo-dan") == ["c_tom"]


@pytest.mark.parametrize("token", ["demo-dan", "demo-bob"])
def test_cross_firm_and_other_adviser_get_404(client, sarah_meeting, token):
    mid = sarah_meeting["id"]
    h = auth(token)
    assert err(client.get("/api/clients/c_sarah", headers=h)) == (404, "not_found")
    assert err(client.get(f"/api/meetings/{mid}", headers=h)) == (404, "not_found")
    assert err(client.get(f"/api/meetings/{mid}/audit", headers=h)) == (404, "not_found")
    assert err(client.get("/api/meetings?client_id=c_sarah", headers=h)) == (404, "not_found")
    assert err(client.post(f"/api/meetings/{mid}/suggestions/s_1/decision", json={"decision": "approve"}, headers=h)) == (404, "not_found")
    assert err(client.post(f"/api/meetings/{mid}/sync", headers=h)) == (404, "not_found")
    assert err(client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": "x"}, headers=h)) == (404, "not_found")
    assert client.get("/api/meetings", headers=h).json()["meetings"] == []


def test_compliance_reads_but_cannot_write(client, sarah_meeting):
    mid = sarah_meeting["id"]
    h = auth("demo-carol")
    assert client.get(f"/api/meetings/{mid}", headers=h).status_code == 200
    assert client.get(f"/api/meetings/{mid}/audit", headers=h).status_code == 200
    assert err(client.post(f"/api/meetings/{mid}/suggestions/s_1/decision", json={"decision": "approve"}, headers=h)) == (403, "forbidden")
    assert err(client.post(f"/api/meetings/{mid}/sync", headers=h)) == (403, "forbidden")
    assert err(client.post("/api/meetings", json={"client_id": "c_sarah", "transcript": "x"}, headers=h)) == (403, "forbidden")


def test_firm_audit_is_compliance_only(client, sarah_meeting):
    assert err(client.get("/api/audit", headers=auth("demo-alice"))) == (403, "forbidden")
    body = client.get("/api/audit", headers=auth("demo-carol")).json()
    assert body["chain_valid"] is True and len(body["events"]) >= 2
    # Dan's firm has none of Amberfield's events
    assert err(client.get("/api/audit", headers=auth("demo-dan"))) == (403, "forbidden")
