// Group 5: decisions and sync to the mock CRM (SPEC 4 steps 4-6, SPEC 5).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, dan, createMeeting, decide, decideOk, expectError, expectStatus, getCrm, getMeeting,
  reset, resultFor, suggestion, syncOk,
} from './api.mjs';

beforeEach(reset);

describe('5. Decisions and sync', () => {
  test('GET /api/clients/{id} returns client, crm fields and field_versions (all 1 after reset)', async () => {
    const body = expectStatus(await alice.get('/api/clients/c_sarah'), 200);
    assert.equal(body.client.id, 'c_sarah');
    assert.equal(body.crm.crm_ref, 'XP-10021');
    assert.equal(body.crm.fields.occupation, 'Head of Operations');
    assert.equal(body.crm.field_versions.occupation, 1);
    assert.equal(body.crm.field_versions.number_of_dependants, 1);
  });

  test('approve records decided_by/decided_at and keeps status approved until sync', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const out = await decideOk(alice, m.id, suggestion(m, 'number_of_dependants').id, { decision: 'approve' });
    assert.equal(out.status, 'approved');
    assert.equal(out.decided_by, 'u_alice');
    assert.equal(typeof out.decided_at, 'string');
    assert.equal((await getCrm(alice, 'c_sarah')).fields.number_of_dependants, 1, 'approval alone does not write to the CRM');
  });

  test('reject records the reason', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const out = await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'reject', reason: 'title not confirmed' });
    assert.equal(out.status, 'rejected');
    assert.equal(out.reason, 'title not confirmed');
  });

  test('approve + sync -> outcome synced, suggestion synced, CRM value updated, field version 1 -> 2', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'number_of_dependants');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    const r = resultFor(body, s.id);
    assert.ok(r, 'result present for the approved suggestion');
    assert.equal(r.outcome, 'synced');
    assert.ok(Number.isInteger(r.attempts) && r.attempts >= 1);
    assert.equal(suggestion(body.meeting, 'number_of_dependants').status, 'synced');
    const crm = await getCrm(alice, 'c_sarah');
    assert.equal(crm.fields.number_of_dependants, 2);
    assert.equal(crm.field_versions.number_of_dependants, 2);
  });

  test('sync only attempts approved suggestions: pending ones get no result and stay pending', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'occupation');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    assert.deepEqual(body.results.map((r) => r.suggestion_id), [s.id]);
    const crm = await getCrm(alice, 'c_sarah');
    assert.equal(crm.fields.gross_annual_income, 72000);
    assert.equal(crm.field_versions.gross_annual_income, 1);
  });

  test('edited value (final_value) is what reaches the CRM, not proposed_value', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'occupation');
    await decideOk(alice, m.id, s.id, { decision: 'edit', value: 'Operations Director' });
    await syncOk(alice, m.id);
    assert.equal((await getCrm(alice, 'c_sarah')).fields.occupation, 'Operations Director');
  });

  test('rejected suggestions are not synced and the CRM field is untouched', async () => {
    const m = await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);
    const cash = suggestion(m, 'cash_savings');
    const risk = suggestion(m, 'attitude_to_risk');
    await decideOk(dan, m.id, cash.id, { decision: 'reject', reason: 'check statement' });
    await decideOk(dan, m.id, risk.id, { decision: 'approve' });
    const body = await syncOk(dan, m.id);
    assert.equal(resultFor(body, cash.id), undefined, 'rejected suggestion was attempted');
    assert.equal(suggestion(body.meeting, 'cash_savings').status, 'rejected');
    const crm = await getCrm(dan, 'c_tom');
    assert.equal(crm.fields.cash_savings, 35000);
    assert.equal(crm.field_versions.cash_savings, 1);
  });

  test('meeting status is synced when every non-rejected suggestion is synced', async () => {
    const m = await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);
    await decideOk(dan, m.id, suggestion(m, 'cash_savings').id, { decision: 'approve' });
    await decideOk(dan, m.id, suggestion(m, 'attitude_to_risk').id, { decision: 'reject' });
    const body = await syncOk(dan, m.id);
    assert.equal(body.meeting.status, 'synced');
    assert.equal((await getMeeting(dan, m.id)).status, 'synced');
    assert.equal((await getCrm(dan, 'c_tom')).fields.cash_savings, 52000);
  });

  test('meeting status is partially_synced while any suggestion is still pending', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'number_of_dependants').id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    assert.equal(body.meeting.status, 'partially_synced');
    const list = expectStatus(await alice.get('/api/meetings'), 200).meetings;
    assert.equal(list.find((x) => x.id === m.id).status, 'partially_synced');
  });

  test('re-sync does not double-apply: field version increments exactly once', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'gross_annual_income');
    await decideOk(alice, m.id, s.id, { decision: 'approve' });
    await syncOk(alice, m.id);
    const second = await syncOk(alice, m.id);
    // SPEC-AMBIGUITY: whether `results` lists already-synced suggestions on a re-sync is not
    // stated ("only approved or failed are attempted"). If listed, it must not be a new attempt.
    const r = resultFor(second, s.id);
    if (r) assert.equal(r.outcome, 'synced');
    await syncOk(alice, m.id);
    const crm = await getCrm(alice, 'c_sarah');
    assert.equal(crm.fields.gross_annual_income, 88000);
    assert.equal(crm.field_versions.gross_annual_income, 2);
    assert.equal(suggestion(await getMeeting(alice, m.id), 'gross_annual_income').status, 'synced');
  });

  test('several suggestions for one client sync independently (per-field versions)', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const keys = ['number_of_dependants', 'occupation', 'has_will', 'next_review_date'];
    for (const k of keys) await decideOk(alice, m.id, suggestion(m, k).id, { decision: 'approve' });
    const body = await syncOk(alice, m.id);
    for (const k of keys) assert.equal(resultFor(body, suggestion(m, k).id).outcome, 'synced', k);
    const crm = await getCrm(alice, 'c_sarah');
    assert.deepEqual(
      keys.map((k) => [crm.fields[k], crm.field_versions[k]]),
      [[2, 2], ['Director of Operations', 2], [true, 2], ['2028-01-14', 2]],
    );
    assert.equal(crm.field_versions.marital_status, 1, 'untouched field keeps version 1');
  });

  for (const decision of ['approve', 'reject', 'edit']) {
    test(`deciding a synced suggestion ("${decision}") -> 409 invalid_state`, async () => {
      const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
      const s = suggestion(m, 'number_of_dependants');
      await decideOk(alice, m.id, s.id, { decision: 'approve' });
      await syncOk(alice, m.id);
      const body = decision === 'edit' ? { decision, value: 3 } : { decision };
      expectError(await decide(alice, m.id, s.id, body), 409, 'invalid_state');
      assert.equal((await getCrm(alice, 'c_sarah')).fields.number_of_dependants, 2);
    });
  }

  test('adviser can change their mind before sync: approve -> reject -> approve', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const s = suggestion(m, 'occupation');
    assert.equal((await decideOk(alice, m.id, s.id, { decision: 'approve' })).status, 'approved');
    assert.equal((await decideOk(alice, m.id, s.id, { decision: 'reject' })).status, 'rejected');
    assert.equal((await decideOk(alice, m.id, s.id, { decision: 'approve' })).status, 'approved');
  });

  test('unknown suggestion id on a visible meeting -> 404 not_found', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    expectError(await decide(alice, m.id, 'no-such-suggestion', { decision: 'approve' }), 404, 'not_found');
  });

  test('unknown meeting id -> 404 not_found on get, sync and audit', async () => {
    expectError(await alice.get('/api/meetings/no-such-meeting'), 404, 'not_found');
    expectError(await alice.post('/api/meetings/no-such-meeting/sync', {}), 404, 'not_found');
    expectError(await alice.get('/api/meetings/no-such-meeting/audit'), 404, 'not_found');
  });
});
