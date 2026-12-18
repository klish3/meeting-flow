// Group 4: validation gates on decisions and on request bodies (SPEC 4, 5, 6).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, createMeeting, decide, decideOk, expectError, expectStatus, getCrm, getMeeting, request,
  reset, suggestion, syncOk, resultFor,
} from './api.mjs';

beforeEach(reset);

const jamesMeeting = () => createMeeting(alice, 'c_james', TRANSCRIPTS.james);
const sarahMeeting = () => createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);

describe('4a. Blocked suggestions cannot be approved as-is', () => {
  test('approve attitude_to_risk="TBC" (invalid_enum) -> 409 blocked_by_validation, stays pending', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'attitude_to_risk');
    expectError(await decide(alice, m.id, s.id, { decision: 'approve' }), 409, 'blocked_by_validation');
    assert.equal(suggestion(await getMeeting(alice, m.id), 'attitude_to_risk').status, 'pending');
  });

  test('approve marital_status with fabricated evidence (evidence_not_found) -> 409 blocked_by_validation', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'marital_status');
    expectError(await decide(alice, m.id, s.id, { decision: 'approve' }), 409, 'blocked_by_validation');
    assert.equal(suggestion(await getMeeting(alice, m.id), 'marital_status').status, 'pending');
  });

  test('a blocked suggestion can be rejected', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'attitude_to_risk');
    const out = await decideOk(alice, m.id, s.id, { decision: 'reject', reason: 'not discussed properly' });
    assert.equal(out.status, 'rejected');
  });

  test('warn-only issues do not block approval (no_change, low_confidence, sensitive_field)', async () => {
    const m = await sarahMeeting();
    for (const key of ['attitude_to_risk', 'target_retirement_age', 'health_notes']) {
      const out = await decideOk(alice, m.id, suggestion(m, key).id, { decision: 'approve' });
      assert.equal(out.status, 'approved', key);
    }
  });
});

describe('4b. Edit re-validates the adviser value', () => {
  test('edit attitude_to_risk to a valid option "Balanced" -> 200 approved with final_value, then syncs', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'attitude_to_risk');
    const out = await decideOk(alice, m.id, s.id, { decision: 'edit', value: 'Balanced' });
    // SPEC-AMBIGUITY: Suggestion.status has no "edited" value; an edit is an approval with
    // final_value set (SPEC 3/4), so we expect "approved".
    assert.equal(out.status, 'approved');
    assert.equal(out.final_value, 'Balanced');
    assert.ok(!out.issues.some((i) => i.severity === 'block'), 'edited value carries no block issues');
    const body = await syncOk(alice, m.id);
    assert.equal(resultFor(body, s.id).outcome, 'synced');
    assert.equal((await getCrm(alice, 'c_james')).fields.attitude_to_risk, 'Balanced');
  });

  test('edit attitude_to_risk to "TBC" -> 422 validation_error', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'attitude_to_risk');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: 'TBC' }), 422, 'validation_error');
  });

  for (const bad of ['[unknown]', 'N/A', 'balanced', 'Very Adventurous', '']) {
    test(`edit attitude_to_risk to ${JSON.stringify(bad)} -> 422 validation_error (enum is exact, case-sensitive)`, async () => {
      const m = await jamesMeeting();
      const s = suggestion(m, 'attitude_to_risk');
      expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: bad }), 422, 'validation_error');
      assert.equal(suggestion(await getMeeting(alice, m.id), 'attitude_to_risk').status, 'pending');
    });
  }

  test('edit marital_status (fabricated evidence) to "Married" is allowed: evidence check does not apply to edits', async () => {
    const m = await jamesMeeting();
    const s = suggestion(m, 'marital_status');
    const out = await decideOk(alice, m.id, s.id, { decision: 'edit', value: 'Married' });
    assert.equal(out.status, 'approved');
    assert.equal(out.final_value, 'Married');
  });

  test('edit a number field outside min/max -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'target_retirement_age'); // min 50, max 80
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: 120 }), 422, 'validation_error');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: 49 }), 422, 'validation_error');
  });

  test('edit a number field with a non-numeric value -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'gross_annual_income');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: 'lots' }), 422, 'validation_error');
  });

  test('edit a boolean field with a non-boolean -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'has_will');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: 'yes' }), 422, 'validation_error');
  });

  test('edit a date field with a non-ISO date -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'next_review_date');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: '14/01/2028' }), 422, 'validation_error');
  });

  test('edit a string field to empty -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'occupation');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit', value: '' }), 422, 'validation_error');
  });

  test('edit a number field to a valid value -> 200 approved', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'target_retirement_age');
    const out = await decideOk(alice, m.id, s.id, { decision: 'edit', value: 62 });
    assert.equal(out.status, 'approved');
    assert.equal(out.final_value, 62);
  });

  test('edit without a value -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'occupation');
    expectError(await decide(alice, m.id, s.id, { decision: 'edit' }), 422, 'validation_error');
  });

  test('unknown decision value -> 422 validation_error', async () => {
    const m = await sarahMeeting();
    const s = suggestion(m, 'occupation');
    expectError(await decide(alice, m.id, s.id, { decision: 'maybe' }), 422, 'validation_error');
    expectError(await decide(alice, m.id, s.id, {}), 422, 'validation_error');
  });
});

describe('4c. Bad create-meeting bodies -> 422 validation_error', () => {
  test('missing client_id -> 422', async () => {
    expectError(await alice.post('/api/meetings', { transcript: TRANSCRIPTS.sarah }), 422, 'validation_error');
  });

  test('missing transcript -> 422', async () => {
    expectError(await alice.post('/api/meetings', { client_id: 'c_sarah' }), 422, 'validation_error');
  });

  test('empty transcript -> 422', async () => {
    expectError(await alice.post('/api/meetings', { client_id: 'c_sarah', transcript: '' }), 422, 'validation_error');
  });

  test('transcript of 50,001 chars -> 422', async () => {
    const transcript = 'a'.repeat(50_001);
    expectError(await alice.post('/api/meetings', { client_id: 'c_sarah', transcript }), 422, 'validation_error');
  });

  test('transcript of exactly 50,000 chars is accepted -> 201', async () => {
    const base = TRANSCRIPTS.sarah;
    const transcript = (base + ' '.repeat(50_000)).slice(0, 50_000);
    assert.equal(transcript.length, 50_000);
    const m = expectStatus(await alice.post('/api/meetings', { client_id: 'c_sarah', transcript }), 201).meeting;
    assert.equal(m.status, 'in_review');
  });

  test('non-string transcript or client_id -> 422', async () => {
    expectError(await alice.post('/api/meetings', { client_id: 'c_sarah', transcript: 42 }), 422, 'validation_error');
    expectError(await alice.post('/api/meetings', { client_id: 123, transcript: 'hi' }), 422, 'validation_error');
  });

  test('a failed create leaves no meeting behind', async () => {
    await alice.post('/api/meetings', { client_id: 'c_sarah', transcript: '' });
    const list = expectStatus(await alice.get('/api/meetings'), 200).meetings;
    assert.equal(list.length, 0);
  });

  test('malformed JSON body -> 4xx with the error shape', async () => {
    const res = await request('POST', '/api/meetings', { token: 'demo-alice', rawBody: '{"client_id": "c_sarah",' });
    // SPEC-AMBIGUITY: the spec maps "bad request body" to 422 validation_error but does not
    // single out unparseable JSON; frameworks differ (400 vs 422). Assert 400 or 422 + error shape.
    assert.ok([400, 422].includes(res.status), `got ${res.status}`);
    expectError(res, res.status, res.body?.error?.code);
  });

  test('unknown client_id -> 404 not_found', async () => {
    expectError(await alice.post('/api/meetings', { client_id: 'c_nobody', transcript: 'hello' }), 404, 'not_found');
  });
});
