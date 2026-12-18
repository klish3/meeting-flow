// Shared helpers for the black-box contract tests.
// Written from SPEC.md only. Zero dependencies: node:test, node:assert/strict, global fetch.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '');

const SHARED = new URL('../shared/', import.meta.url);
const readShared = (rel) => readFileSync(new URL(rel, SHARED), 'utf8');

export const seed = JSON.parse(readShared('seed.json'));
export const catalog = JSON.parse(readShared('field-catalog.json'));
export const fieldDef = (key) => catalog.fields.find((f) => f.key === key);
export const catalogIndex = (key) => catalog.fields.findIndex((f) => f.key === key);

export const TRANSCRIPTS = {
  sarah: readShared('transcripts/01-annual-review-sarah.txt'),
  james: readShared('transcripts/02-review-with-injection.txt'),
  tom: readShared('transcripts/03-short-north.txt'),
};

/** Seed CRM fields for a client id (c_sarah, c_james, c_priya, c_tom). */
export function seedCrmFields(clientId) {
  const client = seed.clients.find((c) => c.id === clientId);
  const rec = seed.crm_records.find((r) => r.firm_id === client.firm_id && r.crm_ref === client.crm_ref);
  return rec.fields;
}

export const TOKENS = {
  alice: 'demo-alice', // firm_amber adviser, owns c_sarah + c_james
  bob: 'demo-bob', // firm_amber adviser, owns c_priya
  carol: 'demo-carol', // firm_amber compliance
  dan: 'demo-dan', // firm_north adviser, owns c_tom
};

/**
 * Low-level request. Never throws on HTTP status; throws a readable error if the
 * server cannot be reached so the suite fails cleanly instead of hanging.
 */
export async function request(method, path, { token, body, rawBody, headers = {} } = {}) {
  const h = { ...headers };
  if (token !== undefined) h.authorization = `Bearer ${token}`;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    h['content-type'] ??= 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['content-type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: h,
      body: payload,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    const why = err?.cause?.code ?? err?.name ?? err?.message;
    throw new Error(`${method} ${path}: cannot reach ${BASE_URL} (${why}). Is the back end running?`, {
      cause: err,
    });
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, body: json, text, headers: res.headers, method, path };
}

/** Client bound to a demo token (or `undefined` for no Authorization header). */
export function as(token) {
  return {
    token,
    get: (path, opts = {}) => request('GET', path, { ...opts, token }),
    post: (path, body, opts = {}) => request('POST', path, { ...opts, token, body }),
    send: (method, path, opts = {}) => request(method, path, { ...opts, token }),
  };
}

export const alice = as(TOKENS.alice);
export const bob = as(TOKENS.bob);
export const carol = as(TOKENS.carol);
export const dan = as(TOKENS.dan);
export const anon = as(undefined);

const ctx = (res) => `${res.method} ${res.path} -> ${res.status} ${res.text?.slice(0, 600)}`;

export function expectStatus(res, status) {
  assert.equal(res.status, status, `expected HTTP ${status}: ${ctx(res)}`);
  return res.body;
}

/** SPEC 5: errors are always { error: { code, message } }. */
export function assertErrorShape(res) {
  assert.ok(res.status >= 400, `expected an error status: ${ctx(res)}`);
  assert.ok(res.body && typeof res.body === 'object', `error body must be JSON: ${ctx(res)}`);
  assert.ok(res.body.error && typeof res.body.error === 'object', `missing "error" object: ${ctx(res)}`);
  assert.equal(typeof res.body.error.code, 'string', `error.code must be a string: ${ctx(res)}`);
  assert.equal(typeof res.body.error.message, 'string', `error.message must be a string: ${ctx(res)}`);
  assert.ok(res.body.error.message.length > 0, `error.message must not be empty: ${ctx(res)}`);
}

export function expectError(res, status, code) {
  assert.equal(res.status, status, `expected HTTP ${status} ${code}: ${ctx(res)}`);
  assertErrorShape(res);
  assert.equal(res.body.error.code, code, `expected error.code ${code}: ${ctx(res)}`);
}

/** POST /api/dev/reset with any valid demo token. Used in every beforeEach. */
export async function reset() {
  const res = await alice.post('/api/dev/reset', {});
  assert.equal(res.status, 200, `reset failed: ${ctx(res)}`);
}

export async function createMeeting(api, clientId, transcript) {
  const res = await api.post('/api/meetings', { client_id: clientId, transcript });
  return expectStatus(res, 201).meeting;
}

export async function getMeeting(api, meetingId) {
  return expectStatus(await api.get(`/api/meetings/${meetingId}`), 200).meeting;
}

export function suggestion(meeting, fieldKey) {
  const s = meeting.suggestions.find((x) => x.field_key === fieldKey);
  assert.ok(s, `meeting ${meeting.id} has no suggestion for ${fieldKey}`);
  return s;
}

export const decisionPath = (meetingId, suggestionId) =>
  `/api/meetings/${meetingId}/suggestions/${suggestionId}/decision`;

export function decide(api, meetingId, suggestionId, body) {
  return api.post(decisionPath(meetingId, suggestionId), body);
}

export async function decideOk(api, meetingId, suggestionId, body) {
  return expectStatus(await decide(api, meetingId, suggestionId, body), 200).suggestion;
}

export function sync(api, meetingId) {
  return api.post(`/api/meetings/${meetingId}/sync`, {});
}

export async function syncOk(api, meetingId) {
  return expectStatus(await sync(api, meetingId), 200);
}

export async function getCrm(api, clientId) {
  return expectStatus(await api.get(`/api/clients/${clientId}`), 200).crm;
}

export async function setFaults(api, mode) {
  return expectStatus(await api.post('/api/dev/crm-faults', { mode }), 200);
}

export function resultFor(syncBody, suggestionId) {
  return syncBody.results.find((r) => r.suggestion_id === suggestionId);
}

/** Canonical JSON per SPEC 8: keys sorted (recursively), no whitespace. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
