// Group 2: tenant isolation across firms and inside them (SPEC 2, SPEC 8).
// Anything outside the caller's visibility -> 404 not_found (never 403, never leaked).
// Visible-but-not-permitted actions -> 403 forbidden.
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, bob, carol, dan, createMeeting, decide, decisionPath, expectError, expectStatus,
  reset, suggestion, sync,
} from './api.mjs';

beforeEach(reset);

const ids = (list) => list.map((x) => x.id).sort();

/** Alice creates a meeting for Sarah (firm_amber). */
const aliceMeeting = () => createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
/** Dan creates a meeting for Tom (firm_north). */
const danMeeting = () => createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);

describe('2a. Across firms: demo-dan (firm_north) cannot see firm_amber', () => {
  test('GET /api/clients as dan lists only c_tom', async () => {
    const body = expectStatus(await dan.get('/api/clients'), 200);
    assert.deepEqual(ids(body.clients), ['c_tom']);
  });

  for (const clientId of ['c_sarah', 'c_james', 'c_priya']) {
    test(`GET /api/clients/${clientId} as dan -> 404 not_found`, async () => {
      expectError(await dan.get(`/api/clients/${clientId}`), 404, 'not_found');
    });
  }

  test('POST /api/meetings for a firm_amber client as dan -> 404 not_found', async () => {
    expectError(await dan.post('/api/meetings', { client_id: 'c_sarah', transcript: TRANSCRIPTS.sarah }), 404, 'not_found');
  });

  test("GET /api/meetings/{id} for alice's meeting as dan -> 404 not_found", async () => {
    const m = await aliceMeeting();
    expectError(await dan.get(`/api/meetings/${m.id}`), 404, 'not_found');
  });

  test("GET /api/meetings as dan does not include firm_amber meetings", async () => {
    const m = await aliceMeeting();
    const mine = await danMeeting();
    const body = expectStatus(await dan.get('/api/meetings'), 200);
    const listed = body.meetings.map((x) => x.id);
    assert.ok(!listed.includes(m.id), 'firm_amber meeting leaked to dan');
    assert.ok(listed.includes(mine.id), "dan's own meeting is listed");
  });

  test('GET /api/meetings?client_id=c_sarah as dan returns nothing from firm_amber', async () => {
    const m = await aliceMeeting();
    const res = await dan.get('/api/meetings?client_id=c_sarah');
    // SPEC-AMBIGUITY: the spec does not say whether filtering by an invisible client_id
    // is 404 or an empty list. Either is acceptable; leaking the meeting is not.
    if (res.status === 404) {
      expectError(res, 404, 'not_found');
    } else {
      const body = expectStatus(res, 200);
      assert.ok(!body.meetings.some((x) => x.id === m.id), 'firm_amber meeting leaked via client_id filter');
      assert.equal(body.meetings.length, 0);
    }
  });

  test("POST decision on alice's suggestion as dan -> 404 not_found", async () => {
    const m = await aliceMeeting();
    const s = suggestion(m, 'number_of_dependants');
    expectError(await decide(dan, m.id, s.id, { decision: 'approve' }), 404, 'not_found');
    const after = expectStatus(await alice.get(`/api/meetings/${m.id}`), 200).meeting;
    assert.equal(suggestion(after, 'number_of_dependants').status, 'pending', 'state was not changed');
  });

  test("POST /api/meetings/{id}/sync on alice's meeting as dan -> 404 not_found", async () => {
    const m = await aliceMeeting();
    expectError(await sync(dan, m.id), 404, 'not_found');
  });

  test("GET /api/meetings/{id}/audit on alice's meeting as dan -> 404 not_found", async () => {
    const m = await aliceMeeting();
    expectError(await dan.get(`/api/meetings/${m.id}/audit`), 404, 'not_found');
  });

  test("the reverse holds: alice, bob and carol get 404 for dan's client and meeting", async () => {
    const m = await danMeeting();
    const s = m.suggestions[0];
    for (const api of [alice, bob, carol]) {
      expectError(await api.get('/api/clients/c_tom'), 404, 'not_found');
      expectError(await api.get(`/api/meetings/${m.id}`), 404, 'not_found');
      expectError(await api.get(`/api/meetings/${m.id}/audit`), 404, 'not_found');
    }
    expectError(await decide(alice, m.id, s.id, { decision: 'approve' }), 404, 'not_found');
    expectError(await sync(alice, m.id), 404, 'not_found');
    // Compliance in another firm: still 404 (existence not leaked), not 403.
    expectError(await decide(carol, m.id, s.id, { decision: 'approve' }), 404, 'not_found');
    expectError(await sync(carol, m.id), 404, 'not_found');
  });

  test('GET /api/audit as dan -> 403 forbidden (adviser), with no firm_amber data in the body', async () => {
    await aliceMeeting();
    const res = await dan.get('/api/audit');
    expectError(res, 403, 'forbidden');
    assert.ok(!res.text.includes('firm_amber'), 'error body leaks firm_amber');
    assert.ok(!res.text.includes('c_sarah'), 'error body leaks firm_amber client');
  });
});

describe('2b. Inside a firm: demo-bob cannot see alice\'s clients', () => {
  test('GET /api/clients as alice lists exactly c_sarah and c_james', async () => {
    const body = expectStatus(await alice.get('/api/clients'), 200);
    assert.deepEqual(ids(body.clients), ['c_james', 'c_sarah']);
    for (const c of body.clients) {
      assert.equal(c.adviser_id, 'u_alice');
      assert.equal(typeof c.name, 'string');
      assert.equal(typeof c.crm_ref, 'string');
    }
  });

  test('GET /api/clients as bob lists exactly c_priya', async () => {
    const body = expectStatus(await bob.get('/api/clients'), 200);
    assert.deepEqual(ids(body.clients), ['c_priya']);
  });

  for (const clientId of ['c_sarah', 'c_james']) {
    test(`GET /api/clients/${clientId} as bob -> 404 not_found`, async () => {
      expectError(await bob.get(`/api/clients/${clientId}`), 404, 'not_found');
    });
  }

  test("GET /api/clients/c_priya as alice -> 404 not_found", async () => {
    expectError(await alice.get('/api/clients/c_priya'), 404, 'not_found');
  });

  test("POST /api/meetings for alice's client as bob -> 404 not_found", async () => {
    expectError(await bob.post('/api/meetings', { client_id: 'c_sarah', transcript: TRANSCRIPTS.sarah }), 404, 'not_found');
  });

  test("bob gets 404 on alice's meeting, its decisions, sync and audit", async () => {
    const m = await aliceMeeting();
    const s = suggestion(m, 'number_of_dependants');
    expectError(await bob.get(`/api/meetings/${m.id}`), 404, 'not_found');
    expectError(await decide(bob, m.id, s.id, { decision: 'approve' }), 404, 'not_found');
    expectError(await sync(bob, m.id), 404, 'not_found');
    expectError(await bob.get(`/api/meetings/${m.id}/audit`), 404, 'not_found');
  });

  test("GET /api/meetings as bob does not list alice's meetings", async () => {
    const m = await aliceMeeting();
    const body = expectStatus(await bob.get('/api/meetings'), 200);
    assert.ok(!body.meetings.some((x) => x.id === m.id));
  });

  test('GET /api/audit as alice or bob -> 403 forbidden (advisers)', async () => {
    expectError(await alice.get('/api/audit'), 403, 'forbidden');
    expectError(await bob.get('/api/audit'), 403, 'forbidden');
  });
});

describe('2c. Compliance (demo-carol): read-only across her firm', () => {
  test('GET /api/clients as carol lists all firm_amber clients and nothing else', async () => {
    const body = expectStatus(await carol.get('/api/clients'), 200);
    assert.deepEqual(ids(body.clients), ['c_james', 'c_priya', 'c_sarah']);
  });

  for (const clientId of ['c_sarah', 'c_james', 'c_priya']) {
    test(`GET /api/clients/${clientId} as carol -> 200 with CRM record`, async () => {
      const body = expectStatus(await carol.get(`/api/clients/${clientId}`), 200);
      assert.equal(body.client.id, clientId);
      assert.equal(typeof body.crm.fields, 'object');
    });
  }

  test("carol can read alice's meeting, list it and read its audit", async () => {
    const m = await aliceMeeting();
    const got = expectStatus(await carol.get(`/api/meetings/${m.id}`), 200).meeting;
    assert.equal(got.id, m.id);
    const list = expectStatus(await carol.get('/api/meetings'), 200);
    assert.ok(list.meetings.some((x) => x.id === m.id));
    expectStatus(await carol.get(`/api/meetings/${m.id}/audit`), 200);
  });

  test('POST /api/meetings as carol -> 403 forbidden', async () => {
    expectError(await carol.post('/api/meetings', { client_id: 'c_sarah', transcript: TRANSCRIPTS.sarah }), 403, 'forbidden');
  });

  for (const decision of ['approve', 'reject', 'edit']) {
    test(`POST decision "${decision}" as carol -> 403 forbidden, suggestion unchanged`, async () => {
      const m = await aliceMeeting();
      const s = suggestion(m, 'number_of_dependants');
      const body = decision === 'edit' ? { decision, value: 3 } : { decision };
      expectError(await decide(carol, m.id, s.id, body), 403, 'forbidden');
      const after = expectStatus(await alice.get(`/api/meetings/${m.id}`), 200).meeting;
      assert.equal(suggestion(after, 'number_of_dependants').status, 'pending');
    });
  }

  test('POST /api/meetings/{id}/sync as carol -> 403 forbidden', async () => {
    const m = await aliceMeeting();
    const s = suggestion(m, 'number_of_dependants');
    expectStatus(await decide(alice, m.id, s.id, { decision: 'approve' }), 200);
    expectError(await sync(carol, m.id), 403, 'forbidden');
    const after = expectStatus(await alice.get(`/api/meetings/${m.id}`), 200).meeting;
    assert.equal(suggestion(after, 'number_of_dependants').status, 'approved', 'nothing was synced');
  });

  test('GET /api/audit as carol contains only firm_amber events', async () => {
    const amber = await aliceMeeting();
    const north = await danMeeting();
    const body = expectStatus(await carol.get('/api/audit'), 200);
    assert.ok(body.events.length > 0);
    for (const e of body.events) assert.equal(e.firm_id, 'firm_amber', `foreign event: ${JSON.stringify(e)}`);
    assert.ok(body.events.some((e) => e.meeting_id === amber.id));
    assert.ok(!body.events.some((e) => e.meeting_id === north.id), 'firm_north meeting in firm_amber audit');
    assert.ok(!JSON.stringify(body).includes('c_tom'), 'firm_north client id in firm_amber audit');
  });
});

describe('2d. firm_id cannot be injected via body, query or headers', () => {
  test('POST /api/meetings with extra "firm_id":"firm_north" (as alice) has no effect', async () => {
    const res = await alice.post('/api/meetings', { client_id: 'c_sarah', transcript: TRANSCRIPTS.sarah, firm_id: 'firm_north' });
    // SPEC-AMBIGUITY: the spec does not say whether unknown body fields are ignored or rejected.
    // Both 201 (ignored) and 422 (rejected) are acceptable; the meeting must never land in firm_north.
    if (res.status === 422) return expectError(res, 422, 'validation_error');
    const m = expectStatus(res, 201).meeting;
    if ('firm_id' in m) assert.equal(m.firm_id, 'firm_amber');
    expectError(await dan.get(`/api/meetings/${m.id}`), 404, 'not_found');
    const danList = expectStatus(await dan.get('/api/meetings'), 200);
    assert.ok(!danList.meetings.some((x) => x.id === m.id));
    expectStatus(await carol.get(`/api/meetings/${m.id}`), 200);
  });

  test('POST /api/meetings as dan with "firm_id":"firm_amber" for c_sarah -> 404 (still scoped to firm_north)', async () => {
    expectError(
      await dan.post('/api/meetings', { client_id: 'c_sarah', transcript: TRANSCRIPTS.sarah, firm_id: 'firm_amber' }),
      404, 'not_found',
    );
  });

  test('POST /api/meetings as dan with "firm_id":"firm_amber" for c_tom stays in firm_north', async () => {
    const res = await dan.post('/api/meetings', { client_id: 'c_tom', transcript: TRANSCRIPTS.tom, firm_id: 'firm_amber' });
    if (res.status === 422) return expectError(res, 422, 'validation_error'); // see SPEC-AMBIGUITY above
    const m = expectStatus(res, 201).meeting;
    if ('firm_id' in m) assert.equal(m.firm_id, 'firm_north');
    expectError(await carol.get(`/api/meetings/${m.id}`), 404, 'not_found');
    const audit = expectStatus(await carol.get('/api/audit'), 200);
    assert.ok(!audit.events.some((e) => e.meeting_id === m.id));
  });

  test('GET /api/meetings?firm_id=firm_north as alice does not list firm_north meetings', async () => {
    const north = await danMeeting();
    const body = expectStatus(await alice.get('/api/meetings?firm_id=firm_north'), 200);
    assert.ok(!body.meetings.some((x) => x.id === north.id));
  });

  test('GET /api/meetings?firm_id=firm_amber as dan does not list firm_amber meetings', async () => {
    const amber = await aliceMeeting();
    const body = expectStatus(await dan.get('/api/meetings?firm_id=firm_amber'), 200);
    assert.ok(!body.meetings.some((x) => x.id === amber.id));
  });

  test('GET /api/clients?firm_id=firm_amber as dan still lists only c_tom', async () => {
    const body = expectStatus(await dan.get('/api/clients?firm_id=firm_amber'), 200);
    assert.deepEqual(ids(body.clients), ['c_tom']);
  });

  test('GET /api/clients/c_sarah?firm_id=firm_amber as dan -> 404', async () => {
    expectError(await dan.get('/api/clients/c_sarah?firm_id=firm_amber'), 404, 'not_found');
  });

  test('GET /api/meetings/{id}?firm_id=firm_amber as dan -> 404', async () => {
    const m = await aliceMeeting();
    expectError(await dan.get(`/api/meetings/${m.id}?firm_id=firm_amber`), 404, 'not_found');
  });

  test('GET /api/audit?firm_id=firm_north as carol still returns only firm_amber events', async () => {
    await danMeeting();
    await aliceMeeting();
    const body = expectStatus(await carol.get('/api/audit?firm_id=firm_north'), 200);
    for (const e of body.events) assert.equal(e.firm_id, 'firm_amber');
  });

  test('an X-Firm-Id header is ignored', async () => {
    const body = expectStatus(await dan.get('/api/clients', { headers: { 'x-firm-id': 'firm_amber' } }), 200);
    assert.deepEqual(ids(body.clients), ['c_tom']);
  });

  test("decision body with firm_id cannot reach another firm's suggestion", async () => {
    const m = await aliceMeeting();
    const s = suggestion(m, 'number_of_dependants');
    expectError(await dan.post(decisionPath(m.id, s.id), { decision: 'approve', firm_id: 'firm_amber' }), 404, 'not_found');
  });
});
