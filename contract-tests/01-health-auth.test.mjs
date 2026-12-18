// Group 1: health and authentication (SPEC 2 "Demo auth", SPEC 5 endpoints).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { anon, as, alice, catalog, expectError, expectStatus, request, reset, seed } from './api.mjs';

beforeEach(reset);

describe('1. Health and auth', () => {
  test('GET /api/health needs no auth and reports status, backend and extractor', async () => {
    const body = expectStatus(await anon.get('/api/health'), 200);
    assert.equal(body.status, 'ok');
    assert.ok(['python', 'node'].includes(body.backend), `backend was ${body.backend}`);
    assert.ok(['mock', 'claude'].includes(body.extractor), `extractor was ${body.extractor}`);
    if (process.env.EXPECTED_BACKEND) assert.equal(body.backend, process.env.EXPECTED_BACKEND);
  });

  test('contract suite runs against the mock extractor (extraction assertions depend on it)', async () => {
    const body = expectStatus(await anon.get('/api/health'), 200);
    assert.equal(body.extractor, 'mock', 'start the back end with EXTRACTOR=mock (the default)');
  });

  const protectedRoutes = [
    ['GET', '/api/me'],
    ['GET', '/api/fields'],
    ['GET', '/api/clients'],
    ['GET', '/api/clients/c_sarah'],
    ['GET', '/api/meetings'],
    ['POST', '/api/meetings'],
    ['GET', '/api/meetings/does-not-exist'],
    ['POST', '/api/meetings/does-not-exist/sync'],
    ['POST', '/api/meetings/does-not-exist/suggestions/x/decision'],
    ['GET', '/api/meetings/does-not-exist/audit'],
    ['GET', '/api/audit'],
    ['POST', '/api/dev/crm-faults'],
    ['POST', '/api/dev/reset'],
  ];

  for (const [method, path] of protectedRoutes) {
    test(`${method} ${path} without a token -> 401 unauthorized`, async () => {
      const body = method === 'POST' ? { mode: 'none', client_id: 'c_sarah', transcript: 'x', decision: 'reject' } : undefined;
      expectError(await request(method, path, { body }), 401, 'unauthorized');
    });
  }

  test('unknown bearer token -> 401 unauthorized', async () => {
    expectError(await as('demo-mallory').get('/api/me'), 401, 'unauthorized');
    expectError(await as('demo-mallory').get('/api/clients'), 401, 'unauthorized');
  });

  test('empty bearer token -> 401 unauthorized', async () => {
    expectError(await request('GET', '/api/me', { headers: { authorization: 'Bearer ' } }), 401, 'unauthorized');
  });

  test('token without the Bearer scheme -> 401 unauthorized', async () => {
    expectError(await request('GET', '/api/me', { headers: { authorization: 'demo-alice' } }), 401, 'unauthorized');
  });

  test('a token is not accepted via query string', async () => {
    expectError(await request('GET', '/api/me?token=demo-alice'), 401, 'unauthorized');
  });

  for (const user of seed.users) {
    test(`GET /api/me as ${user.token} returns ${user.id} (${user.role}, ${user.firm_id})`, async () => {
      const body = expectStatus(await as(user.token).get('/api/me'), 200);
      const firm = seed.firms.find((f) => f.id === user.firm_id);
      assert.equal(body.id, user.id);
      assert.equal(body.name, user.name);
      assert.equal(body.role, user.role);
      assert.deepEqual({ id: body.firm?.id, name: body.firm?.name }, { id: firm.id, name: firm.name });
    });
  }

  test('GET /api/fields returns the shared field catalog', async () => {
    const body = expectStatus(await alice.get('/api/fields'), 200);
    assert.ok(Array.isArray(body.fields));
    assert.deepEqual(
      body.fields.map((f) => f.key),
      catalog.fields.map((f) => f.key),
      'same keys in the same order as shared/field-catalog.json',
    );
    assert.deepEqual(body.fields, catalog.fields);
  });

  test('POST /api/dev/reset with a valid token returns { ok: true }', async () => {
    const body = expectStatus(await alice.post('/api/dev/reset', {}), 200);
    assert.equal(body.ok, true);
  });
});
