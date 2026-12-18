// Group 6: CRM failure modes via POST /api/dev/crm-faults (SPEC 4 step 5, SPEC 5).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, dan, createMeeting, decideOk, expectError, getCrm, getMeeting, reset, resultFor,
  setFaults, suggestion, syncOk,
} from './api.mjs';

beforeEach(reset);

/** Dan + transcript 03: approve cash_savings, reject attitude_to_risk -> one suggestion to sync. */
async function tomReadyToSync() {
  const m = await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);
  const cash = suggestion(m, 'cash_savings');
  await decideOk(dan, m.id, cash.id, { decision: 'approve' });
  await decideOk(dan, m.id, suggestion(m, 'attitude_to_risk').id, { decision: 'reject' });
  return { m, cash };
}

describe('6. CRM failure modes', () => {
  for (const mode of ['none', 'rate_limit_once', 'server_error_always', 'conflict_next']) {
    test(`POST /api/dev/crm-faults {mode:"${mode}"} -> 200 { mode }`, async () => {
      const body = await setFaults(alice, mode);
      assert.equal(body.mode, mode);
    });
  }

  test('POST /api/dev/crm-faults with an unknown mode -> 422 validation_error', async () => {
    expectError(await alice.post('/api/dev/crm-faults', { mode: 'chaos' }), 422, 'validation_error');
  });

  test('rate_limit_once: still synced, attempts >= 2, value written once', async () => {
    const { m, cash } = await tomReadyToSync();
    await setFaults(dan, 'rate_limit_once');
    const body = await syncOk(dan, m.id);
    const r = resultFor(body, cash.id);
    assert.equal(r.outcome, 'synced');
    assert.ok(r.attempts >= 2, `attempts was ${r.attempts}`);
    assert.equal(body.meeting.status, 'synced');
    const crm = await getCrm(dan, 'c_tom');
    assert.equal(crm.fields.cash_savings, 52000);
    assert.equal(crm.field_versions.cash_savings, 2);
  });

  test('server_error_always: outcome failed with error, suggestion failed, meeting partially_synced, CRM untouched', async () => {
    const { m, cash } = await tomReadyToSync();
    await setFaults(dan, 'server_error_always');
    const body = await syncOk(dan, m.id);
    const r = resultFor(body, cash.id);
    assert.equal(r.outcome, 'failed');
    assert.equal(typeof r.error, 'string');
    assert.ok(r.error.length > 0);
    // SPEC-AMBIGUITY: "retried up to 3 times" could mean 3 or 4 total attempts. Assert it retried
    // at least once and did not exceed 1 + 3.
    assert.ok(r.attempts >= 2 && r.attempts <= 4, `attempts was ${r.attempts}`);
    const s = suggestion(body.meeting, 'cash_savings');
    assert.equal(s.status, 'failed');
    assert.equal(typeof s.last_sync_error, 'string');
    assert.ok(s.sync_attempts >= 2);
    assert.equal(body.meeting.status, 'partially_synced');
    const crm = await getCrm(dan, 'c_tom');
    assert.equal(crm.fields.cash_savings, 35000);
    assert.equal(crm.field_versions.cash_savings, 1);
  });

  test('server_error_always then mode none and re-sync -> synced, meeting synced, version incremented once', async () => {
    const { m, cash } = await tomReadyToSync();
    await setFaults(dan, 'server_error_always');
    await syncOk(dan, m.id);
    await syncOk(dan, m.id); // a second failing sync still must not apply anything
    await setFaults(dan, 'none');
    const body = await syncOk(dan, m.id);
    assert.equal(resultFor(body, cash.id).outcome, 'synced');
    assert.equal(suggestion(body.meeting, 'cash_savings').status, 'synced');
    assert.equal(body.meeting.status, 'synced');
    const crm = await getCrm(dan, 'c_tom');
    assert.equal(crm.fields.cash_savings, 52000);
    assert.equal(crm.field_versions.cash_savings, 2);
  });

  test('conflict_next: outcome conflict, suggestion conflict, CRM value NOT overwritten with ours', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'occupation');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    await setFaults(alice, 'conflict_next');
    const body = await syncOk(alice, m.id);
    const r = resultFor(body, s.id);
    assert.equal(r.outcome, 'conflict');
    assert.equal(suggestion(body.meeting, 'occupation').status, 'conflict');
    assert.equal(body.meeting.status, 'partially_synced');
    const crm = await getCrm(alice, 'c_sarah');
    assert.notEqual(crm.fields.occupation, 'Director of Operations', 'our value overwrote the other edit');
    // SPEC 5: the simulated other user "bumps its field version and changes its value".
    assert.notEqual(crm.fields.occupation, 'Head of Operations', 'simulated edit changed the value');
    assert.ok(crm.field_versions.occupation >= 2);
  });

  test('conflict, then re-approve refreshes current_value/version from CRM, then sync -> synced', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'occupation');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    await setFaults(alice, 'conflict_next');
    await syncOk(alice, m.id);
    const theirs = await getCrm(alice, 'c_sarah');

    const re = await decideOk(alice, m.id, s.id, { decision: 'approve' });
    assert.equal(re.status, 'approved');
    assert.deepEqual(re.current_value, theirs.fields.occupation);
    assert.equal(re.crm_version_at_extraction, theirs.field_versions.occupation);

    const body = await syncOk(alice, m.id);
    assert.equal(resultFor(body, s.id).outcome, 'synced');
    const crm = await getCrm(alice, 'c_sarah');
    assert.equal(crm.fields.occupation, 'Director of Operations');
    assert.equal(crm.field_versions.occupation, theirs.field_versions.occupation + 1);
  });

  test('conflict_next affects only the next write: a later write succeeds', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'approve' });
    await setFaults(alice, 'conflict_next');
    await syncOk(alice, m.id);
    const s2 = suggestion(m, 'has_will');
    await decideOk(alice, m.id, s2.id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    assert.equal(resultFor(body, s2.id).outcome, 'synced');
  });

  test('faults are scoped to the caller firm: dan\'s server_error_always does not affect alice', async () => {
    await setFaults(dan, 'server_error_always');
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'number_of_dependants');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    assert.equal(resultFor(body, s.id).outcome, 'synced');
    assert.equal((await getMeeting(alice, m.id)).status, 'partially_synced'); // other suggestions still pending
  });

  test('POST /api/dev/reset clears fault modes', async () => {
    await setFaults(dan, 'server_error_always');
    await reset();
    const { m, cash } = await tomReadyToSync();
    const body = await syncOk(dan, m.id);
    assert.equal(resultFor(body, cash.id).outcome, 'synced');
  });
});
