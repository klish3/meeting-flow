import pytest

from app.auth import Principal
from app.crm.base import CrmConflictError, CrmRetryableError
from app.crm.mock_crm import MockCrm
from app.services.decisions import decide
from app.services.meetings import create_meeting
from app.services.sync import sync_meeting
from tests.conftest import transcript

ALICE = Principal("u_alice", "firm_amber", "adviser", "Alice Hart")
F, REF = "firm_amber", "XP-10021"


@pytest.fixture
def crm(shared):
    return MockCrm(shared.seed["crm_records"], shared.fields_by_key)


def test_versions_start_at_1_and_increment_per_field(crm):
    rec = crm.get_record(F, REF)
    assert rec["field_versions"]["cash_savings"] == 1
    r = crm.update_field(F, REF, "cash_savings", 1, expected_version=1, idempotency_key="k1")
    assert r["version"] == 2
    rec = crm.get_record(F, REF)
    assert rec["fields"]["cash_savings"] == 1 and rec["field_versions"]["cash_savings"] == 2
    assert rec["field_versions"]["has_will"] == 1  # other fields untouched


def test_stale_version_conflicts(crm):
    crm.update_field(F, REF, "cash_savings", 1, expected_version=1, idempotency_key="k1")
    with pytest.raises(CrmConflictError):
        crm.update_field(F, REF, "cash_savings", 2, expected_version=1, idempotency_key="k2")


def test_idempotency_key_replays_without_reapplying(crm):
    first = crm.update_field(F, REF, "cash_savings", 1, expected_version=1, idempotency_key="k1")
    again = crm.update_field(F, REF, "cash_savings", 1, expected_version=1, idempotency_key="k1")
    assert first == again
    assert crm.get_record(F, REF)["field_versions"]["cash_savings"] == 2


def test_conflict_next_simulates_external_edit(crm):
    crm.set_fault_mode(F, "conflict_next")
    with pytest.raises(CrmConflictError):
        crm.update_field(F, REF, "attitude_to_risk", "Cautious", expected_version=1, idempotency_key="k")
    rec = crm.get_record(F, REF)
    assert rec["field_versions"]["attitude_to_risk"] == 2
    assert rec["fields"]["attitude_to_risk"] not in ("Balanced", "Cautious")
    assert crm.fault_mode(F) == "none"


def test_faults_are_per_firm(crm):
    crm.set_fault_mode("firm_north", "server_error_always")
    crm.update_field(F, REF, "cash_savings", 1, expected_version=1, idempotency_key="k")
    with pytest.raises(CrmRetryableError):
        crm.update_field("firm_north", "IO-55501", "cash_savings", 1, expected_version=1, idempotency_key="k")


# --- through the sync service -----------------------------------------------------------


def approved_meeting(ctx, field_keys=("gross_annual_income",)):
    m = create_meeting(ctx, ALICE, "c_sarah", transcript("01-annual-review-sarah.txt"))
    for s in m.suggestions:
        if s.field_key in field_keys:
            decide(ctx, ALICE, m.id, s.id, "approve")
    return m


def test_rate_limit_once_is_retried(ctx):
    m = approved_meeting(ctx)
    ctx.crm.set_fault_mode(F, "rate_limit_once")
    _, results = sync_meeting(ctx, ALICE, m.id)
    assert results == [{"suggestion_id": "s_3", "outcome": "synced", "attempts": 2}]
    assert ctx.crm.get_record(F, REF)["fields"]["gross_annual_income"] == 88000


def test_server_error_always_fails_after_3_attempts_then_recovers(ctx):
    m = approved_meeting(ctx)
    ctx.crm.set_fault_mode(F, "server_error_always")
    meeting, results = sync_meeting(ctx, ALICE, m.id)
    assert results[0]["outcome"] == "failed" and results[0]["attempts"] == 3 and "500" in results[0]["error"]
    s = next(s for s in meeting.suggestions if s.id == "s_3")
    assert s.status == "failed" and s.last_sync_error and s.sync_attempts == 3
    assert meeting.status == "partially_synced"
    assert "sync.failed" in [e["action"] for e in ctx.audit.list(F)]

    ctx.crm.set_fault_mode(F, "none")
    meeting, results = sync_meeting(ctx, ALICE, m.id)  # failed rows are retried
    assert results[0]["outcome"] == "synced"
    assert s.sync_attempts == 4


def test_conflict_then_reapprove_refreshes_and_syncs(ctx):
    m = approved_meeting(ctx, ("attitude_to_risk",))
    ctx.crm.set_fault_mode(F, "conflict_next")
    meeting, results = sync_meeting(ctx, ALICE, m.id)
    assert results[0]["outcome"] == "conflict" and results[0]["attempts"] == 1
    s = next(s for s in meeting.suggestions if s.field_key == "attitude_to_risk")
    assert s.status == "conflict"
    crm_now = ctx.crm.get_record(F, REF)
    s = decide(ctx, ALICE, m.id, s.id, "approve")
    assert s.current_value == crm_now["fields"]["attitude_to_risk"]
    assert s.crm_version_at_extraction == 2
    _, results = sync_meeting(ctx, ALICE, m.id)
    assert results[0]["outcome"] == "synced"
    assert ctx.crm.get_record(F, REF)["fields"]["attitude_to_risk"] == "Balanced"
