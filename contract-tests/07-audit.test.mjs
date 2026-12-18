// Group 7: audit trail (SPEC 3 AuditEvent, SPEC 5 audit endpoints, SPEC 8 hash chain + redaction).
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, carol, dan, canonicalJson, createMeeting, decideOk, expectStatus, reset, setFaults,
  sha256Hex, suggestion, syncOk,
} from './api.mjs';

beforeEach(reset);

const ZERO_HASH = '0'.repeat(64);
const meetingAudit = async (api, id) => expectStatus(await api.get(`/api/meetings/${id}/audit`), 200).events;
const firmAudit = async () => expectStatus(await carol.get('/api/audit'), 200);

function assertInOrder(actions, expected) {
  let from = 0;
  for (const a of expected) {
    const i = actions.indexOf(a, from);
    assert.ok(i >= 0, `"${a}" missing or out of order in ${JSON.stringify(actions)}`);
    from = i + 1;
  }
}

describe('7. Audit', () => {
  test('meeting audit: meeting.created, extraction.completed, decisions, sync events in order', async () => {
    const m = await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);
    await decideOk(dan, m.id, suggestion(m, 'cash_savings').id, { decision: 'approve' });
    await decideOk(dan, m.id, suggestion(m, 'attitude_to_risk').id, { decision: 'reject', reason: 'unchanged' });
    await syncOk(dan, m.id);
    const events = await meetingAudit(dan, m.id);
    assertInOrder(events.map((e) => e.action), [
      'meeting.created', 'extraction.completed', 'suggestion.approved', 'suggestion.rejected', 'sync.synced',
    ]);
    for (const e of events) {
      assert.equal(e.meeting_id, m.id);
      assert.equal(e.firm_id, 'firm_north');
    }
    const seqs = events.map((e) => e.seq);
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'events in seq order');
    assert.equal(new Set(seqs).size, seqs.length, 'seq unique');
  });

  test('decision and sync events carry actor_id and suggestion_id', async () => {
    const m = await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom);
    const cash = suggestion(m, 'cash_savings');
    await decideOk(dan, m.id, cash.id, { decision: 'approve' });
    await syncOk(dan, m.id);
    const events = await meetingAudit(dan, m.id);
    for (const action of ['suggestion.approved', 'sync.synced']) {
      const e = events.find((x) => x.action === action);
      assert.ok(e, action);
      assert.equal(e.suggestion_id, cash.id);
      assert.equal(e.actor_id, 'u_dan');
    }
    assert.equal(events.find((x) => x.action === 'meeting.created').actor_id, 'u_dan');
  });

  test('edit is audited as suggestion.edited', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'edit', value: 'Operations Director' });
    const actions = (await meetingAudit(alice, m.id)).map((e) => e.action);
    assert.ok(actions.includes('suggestion.edited'), JSON.stringify(actions));
  });

  test('sync failures and conflicts are audited (sync.failed, sync.conflict)', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'approve' });
    await setFaults(alice, 'conflict_next');
    await syncOk(alice, m.id);
    await decideOk(alice, m.id, suggestion(m, 'has_will').id, { decision: 'approve' });
    await setFaults(alice, 'server_error_always');
    await syncOk(alice, m.id);
    const actions = (await meetingAudit(alice, m.id)).map((e) => e.action);
    assert.ok(actions.includes('sync.conflict'), JSON.stringify(actions));
    assert.ok(actions.includes('sync.failed'), JSON.stringify(actions));
  });

  test('setting a CRM fault mode is audited as dev.crm_faults in the firm log', async () => {
    await setFaults(alice, 'rate_limit_once');
    const { events } = await firmAudit();
    assert.ok(events.some((e) => e.action === 'dev.crm_faults'));
  });

  test('GET /api/audit as carol: chain_valid true, linked chain from "0"*64, only firm_amber', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'number_of_dependants').id, { decision: 'approve' });
    await syncOk(alice, m.id);
    await createMeeting(dan, 'c_tom', TRANSCRIPTS.tom); // other firm activity in between
    const body = await firmAudit();
    assert.equal(body.chain_valid, true);
    assert.ok(body.events.length >= 4);
    assert.equal(body.events[0].prev_hash, ZERO_HASH);
    for (let i = 0; i < body.events.length; i++) {
      const e = body.events[i];
      assert.equal(e.firm_id, 'firm_amber');
      assert.match(e.hash, /^[0-9a-f]{64}$/);
      if (i > 0) {
        assert.equal(e.prev_hash, body.events[i - 1].hash, `chain broken at index ${i}`);
        assert.ok(e.seq > body.events[i - 1].seq, 'seq increasing');
      }
    }
  });

  test('each audit hash = sha256(prev_hash + canonical_json(event_without_hash)) (independent recomputation)', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'approve' });
    await syncOk(alice, m.id);
    const { events } = await firmAudit();
    // SPEC-AMBIGUITY: the spec does not say whether absent optional fields (meeting_id,
    // suggestion_id) are omitted or null in the hashed object; accept either. It also does not
    // pin number formatting (e.g. Python 52000.0 vs 52000) or ensure_ascii; demo data is ASCII.
    for (const e of events) {
      const { hash, ...rest } = e;
      const noNulls = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
      const candidates = [rest, noNulls].map((obj) => sha256Hex(e.prev_hash + canonicalJson(obj)));
      assert.ok(candidates.includes(hash), `hash mismatch for seq ${e.seq} (${e.action})`);
    }
  });

  test('hash chain recomputes with non-ASCII values (canonical JSON does not escape non-ASCII, SPEC 8)', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await decideOk(alice, m.id, suggestion(m, 'occupation').id, { decision: 'edit', value: 'Café owner — Zoë & Co' });
    const { events, chain_valid } = await firmAudit();
    assert.equal(chain_valid, true);
    const edited = events.find((e) => e.action === 'suggestion.edited');
    assert.ok(edited, 'suggestion.edited event present');
    assert.ok(JSON.stringify(edited.detail).includes('Café owner — Zoë & Co'), 'edited value recorded');
    for (const e of events) {
      const { hash, ...rest } = e;
      assert.equal(hash, sha256Hex(e.prev_hash + canonicalJson(rest)), `hash mismatch for seq ${e.seq} (${e.action})`);
    }
  });

  test('sensitive values never appear in audit; "[redacted]" recorded instead (health_notes)', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const health = suggestion(m, 'health_notes');
    const secret = health.proposed_value;
    assert.match(secret, /diabetes/);
    await decideOk(alice, m.id, health.id, { decision: 'approve' });
    await syncOk(alice, m.id);
    // SPEC-AMBIGUITY: the spec only says detail redacts sensitive values; we also require that no
    // event (e.g. via evidence or transcript) leaks them, which is the intent of SPEC 8.
    for (const events of [await meetingAudit(alice, m.id), (await firmAudit()).events]) {
      const json = JSON.stringify(events);
      assert.ok(!json.includes(secret), 'health_notes value leaked into audit');
      assert.ok(!/diabetes/i.test(json), '"diabetes" leaked into audit');
      const sensitiveEvents = events.filter((e) => e.suggestion_id === health.id);
      assert.ok(sensitiveEvents.length >= 2, 'decision + sync events exist for the sensitive suggestion');
      assert.ok(JSON.stringify(sensitiveEvents).includes('[redacted]'), '"[redacted]" recorded instead');
    }
  });

  test('sensitive values never appear in audit: adviser-edited health_notes', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const health = suggestion(m, 'health_notes');
    await decideOk(alice, m.id, health.id, { decision: 'edit', value: 'Asthma, mild, inhaler' });
    await syncOk(alice, m.id);
    const json = JSON.stringify((await firmAudit()).events);
    assert.ok(!json.includes('Asthma'), 'edited sensitive value leaked');
    assert.ok(json.includes('[redacted]'));
  });

  test('sensitive values never appear in audit: vulnerability_flag / vulnerability_notes', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const flag = suggestion(m, 'vulnerability_flag');
    const notes = suggestion(m, 'vulnerability_notes');
    await decideOk(alice, m.id, flag.id, { decision: 'approve' });
    await decideOk(alice, m.id, notes.id, { decision: 'approve' });
    await syncOk(alice, m.id);
    const events = await meetingAudit(alice, m.id);
    const json = JSON.stringify(events);
    assert.ok(!json.includes(notes.proposed_value), 'vulnerability_notes value leaked');
    assert.ok(!/bereavement|passed away|hard to focus/i.test(json), 'vulnerability text leaked');
    for (const s of [flag, notes]) {
      const own = events.filter((e) => e.suggestion_id === s.id);
      assert.ok(own.length >= 2, `events for ${s.field_key}`);
      assert.ok(JSON.stringify(own).includes('[redacted]'), `${s.field_key} not redacted`);
    }
  });

  test('non-sensitive decisions record before/after values in detail', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const occ = suggestion(m, 'occupation');
    await decideOk(alice, m.id, occ.id, { decision: 'approve' });
    await syncOk(alice, m.id);
    const own = (await meetingAudit(alice, m.id)).filter((e) => e.suggestion_id === occ.id);
    // SPEC-AMBIGUITY: detail key names for before/after are not specified; check the values appear.
    const json = JSON.stringify(own.map((e) => e.detail));
    assert.ok(json.includes('Director of Operations'), 'after value recorded');
    assert.ok(json.includes('Head of Operations'), 'before value recorded');
  });

  test('compliance can read a meeting audit in her firm and it matches the adviser view', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    const a = await meetingAudit(alice, m.id);
    const c = await meetingAudit(carol, m.id);
    assert.deepEqual(c.map((e) => e.hash), a.map((e) => e.hash));
  });
});
