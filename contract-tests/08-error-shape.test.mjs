// Group 8: every non-2xx response uses { error: { code, message } } (SPEC 5).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, anon, carol, dan, assertErrorShape, createMeeting, decide, decideOk, expectError,
  reset, suggestion, syncOk,
} from './api.mjs';

beforeEach(reset);

describe('8. Error shape', () => {
  test('unknown /api route with a valid token -> 404 not_found', async () => {
    expectError(await alice.get('/api/does-not-exist'), 404, 'not_found');
    expectError(await alice.post('/api/meetings/x/y/z', {}), 404, 'not_found');
  });

  test('unsupported method on a known path -> 404 or 405 with the error shape', async () => {
    const res = await alice.send('DELETE', '/api/clients');
    // SPEC-AMBIGUITY: no code is listed for 405; assert only that it is a client error with the shape.
    assert.ok([404, 405].includes(res.status), `got ${res.status}`);
    assertErrorShape(res);
  });

  test('every error in a representative sweep has { error: { code, message } } and the mapped code', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const tbc = suggestion(m, 'attitude_to_risk');
    const occ = suggestion(m, 'employment_status');
    await decideOk(alice, m.id, occ.id, { decision: 'approve' });
    await syncOk(alice, m.id);

    const cases = [
      ['401 no token', await anon.get('/api/clients'), 401, 'unauthorized'],
      ['401 bad token', await anon.send('GET', '/api/me', { headers: { authorization: 'Bearer nope' } }), 401, 'unauthorized'],
      ['403 compliance create', await carol.post('/api/meetings', { client_id: 'c_sarah', transcript: 'x' }), 403, 'forbidden'],
      ['403 adviser audit', await alice.get('/api/audit'), 403, 'forbidden'],
      ['404 cross-firm client', await dan.get('/api/clients/c_sarah'), 404, 'not_found'],
      ['404 cross-firm meeting', await dan.get(`/api/meetings/${m.id}`), 404, 'not_found'],
      ['404 unknown route', await alice.get('/api/nope'), 404, 'not_found'],
      ['409 blocked', await decide(alice, m.id, tbc.id, { decision: 'approve' }), 409, 'blocked_by_validation'],
      ['409 invalid_state', await decide(alice, m.id, occ.id, { decision: 'reject' }), 409, 'invalid_state'],
      ['422 bad edit', await decide(alice, m.id, tbc.id, { decision: 'edit', value: 'TBC' }), 422, 'validation_error'],
      ['422 bad create', await alice.post('/api/meetings', { client_id: 'c_james' }), 422, 'validation_error'],
      ['422 bad fault mode', await alice.post('/api/dev/crm-faults', { mode: 'x' }), 422, 'validation_error'],
    ];
    for (const [name, res, status, code] of cases) {
      assert.equal(res.status, status, `${name}: ${res.status} ${res.text}`);
      assertErrorShape(res);
      assert.equal(res.body.error.code, code, name);
    }
  });

  test('error responses are JSON (content-type application/json)', async () => {
    const res = await anon.get('/api/me');
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
  });

  test('404 bodies do not reveal whether the resource exists in another firm', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const foreign = await dan.get(`/api/meetings/${m.id}`);
    const missing = await dan.get('/api/meetings/definitely-not-a-meeting');
    expectError(foreign, 404, 'not_found');
    expectError(missing, 404, 'not_found');
    assert.ok(!foreign.text.includes('firm_amber') && !foreign.text.includes('c_sarah'), foreign.text);
  });
});
