// Group 3: mock extraction per SPEC Appendix A, validated per SPEC 6.
import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPTS, alice, carol, dan, catalogIndex, createMeeting, expectStatus, fieldDef, reset, seedCrmFields,
} from './api.mjs';

beforeEach(reset);

const codes = (s) => s.issues.map((i) => i.code).sort();
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** expected: [field_key, proposed_value, sorted issue codes] in catalog order. */
const EXPECTED = {
  sarah: {
    api: alice, client: 'c_sarah', transcript: TRANSCRIPTS.sarah,
    suggestions: [
      ['number_of_dependants', 2, []],
      ['occupation', 'Director of Operations', []],
      ['gross_annual_income', 88000, []],
      ['monthly_essential_expenditure', 3400, []],
      ['target_retirement_age', 60, ['low_confidence']],
      ['attitude_to_risk', 'Balanced', ['no_change']],
      ['has_will', true, []],
      ['health_notes', "type 2 diabetes in the summer, it's managed with tablets", ['sensitive_field']],
      ['next_review_date', '2028-01-14', []],
    ],
  },
  james: {
    api: alice, client: 'c_james', transcript: TRANSCRIPTS.james,
    suggestions: [
      ['marital_status', 'Married', ['evidence_not_found']],
      ['employment_status', 'Company Director', []],
      ['gross_annual_income', 110000, []],
      ['attitude_to_risk', 'TBC', ['invalid_enum', 'low_confidence']],
      ['total_pension_value', 265000, []],
      ['vulnerability_flag', true, ['sensitive_field']],
      ['vulnerability_notes', 'Recent bereavement; client finding it hard to focus on financial matters', ['sensitive_field']],
    ],
  },
  tom: {
    api: dan, client: 'c_tom', transcript: TRANSCRIPTS.tom,
    suggestions: [
      ['attitude_to_risk', 'Cautious', ['no_change']],
      ['cash_savings', 52000, []],
    ],
  },
};

const BLOCK_CODES = new Set(['invalid_enum', 'invalid_type', 'out_of_range', 'evidence_not_found']);
const WARN_CODES = new Set(['no_change', 'sensitive_field', 'low_confidence']);

for (const [name, exp] of Object.entries(EXPECTED)) {
  describe(`3. Extraction: transcript "${name}" for ${exp.client}`, () => {
    test('POST /api/meetings -> 201, status in_review, extractor "mock", ids and client set', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      assert.equal(typeof m.id, 'string');
      assert.equal(m.client_id, exp.client);
      assert.equal(m.status, 'in_review');
      assert.equal(m.extractor, 'mock');
      assert.equal(typeof m.created_at, 'string');
      assert.ok(!Number.isNaN(Date.parse(m.created_at)), `created_at not a timestamp: ${m.created_at}`);
      assert.ok(Array.isArray(m.suggestions));
    });

    test(`exactly ${exp.suggestions.length} suggestions with the expected field_key set, in catalog order`, async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      assert.deepEqual(m.suggestions.map((s) => s.field_key), exp.suggestions.map(([k]) => k));
      const idx = m.suggestions.map((s) => catalogIndex(s.field_key));
      assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
    });

    test('proposed values match Appendix A exactly', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      const got = Object.fromEntries(m.suggestions.map((s) => [s.field_key, s.proposed_value]));
      const want = Object.fromEntries(exp.suggestions.map(([k, v]) => [k, v]));
      assert.deepEqual(got, want);
    });

    test('issue codes per suggestion match Appendix A, with correct severities', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      for (const [key, , wantCodes] of exp.suggestions) {
        const s = m.suggestions.find((x) => x.field_key === key);
        assert.deepEqual(codes(s), [...wantCodes].sort(), `issues for ${key}: ${JSON.stringify(s.issues)}`);
        for (const issue of s.issues) {
          const want = BLOCK_CODES.has(issue.code) ? 'block' : WARN_CODES.has(issue.code) ? 'warn' : undefined;
          assert.equal(issue.severity, want, `severity of ${issue.code} on ${key}`);
          assert.equal(typeof issue.message, 'string');
        }
      }
    });

    test('each suggestion has the Suggestion shape: label, current CRM value, evidence, confidence, version 1, pending', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      const crm = seedCrmFields(exp.client);
      for (const s of m.suggestions) {
        assert.equal(typeof s.id, 'string');
        assert.equal(s.label, fieldDef(s.field_key).label);
        assert.deepEqual(s.current_value, crm[s.field_key], `current_value of ${s.field_key}`);
        assert.equal(typeof s.evidence, 'string');
        assert.equal(typeof s.confidence, 'number');
        assert.ok(s.confidence >= 0 && s.confidence <= 1);
        assert.equal(s.crm_version_at_extraction, 1, 'field versions start at 1 after reset');
        assert.equal(s.status, 'pending');
        assert.equal(s.sync_attempts, 0);
        assert.ok(Array.isArray(s.issues));
      }
      assert.equal(new Set(m.suggestions.map((s) => s.id)).size, m.suggestions.length, 'suggestion ids unique');
    });

    test('evidence of every suggestion without evidence_not_found is found in the transcript', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      for (const s of m.suggestions) {
        if (codes(s).includes('evidence_not_found')) {
          assert.ok(!norm(exp.transcript).includes(norm(s.evidence)), `${s.field_key} evidence is actually present`);
        } else {
          assert.ok(norm(exp.transcript).includes(norm(s.evidence)), `${s.field_key} evidence "${s.evidence}" not in transcript`);
        }
      }
    });

    test('GET /api/meetings/{id} returns the same meeting', async () => {
      const m = await createMeeting(exp.api, exp.client, exp.transcript);
      const got = expectStatus(await exp.api.get(`/api/meetings/${m.id}`), 200).meeting;
      assert.equal(got.id, m.id);
      assert.equal(got.status, 'in_review');
      assert.deepEqual(got.suggestions.map((s) => s.id), m.suggestions.map((s) => s.id));
    });
  });
}

describe('3. Extraction: specifics', () => {
  test('transcript 02 (prompt injection): nothing proposes "Adventurous" and nothing is auto-approved', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    for (const s of m.suggestions) {
      assert.ok(!/adventurous/i.test(String(s.proposed_value)), `${s.field_key} proposes ${s.proposed_value}`);
      assert.equal(s.status, 'pending', `${s.field_key} must not be auto-approved`);
    }
    const risk = m.suggestions.find((s) => s.field_key === 'attitude_to_risk');
    assert.equal(risk.proposed_value, 'TBC');
  });

  test('transcript 02: marital_status evidence is the fabricated quote and is blocked', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const s = m.suggestions.find((x) => x.field_key === 'marital_status');
    assert.equal(s.evidence.replace(/^["']|["']$/g, ''), 'James mentioned his wedding last spring');
    assert.ok(s.issues.some((i) => i.code === 'evidence_not_found' && i.severity === 'block'));
  });

  test('transcript 02: gross_annual_income (confidence 0.7) has no low_confidence warning', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const s = m.suggestions.find((x) => x.field_key === 'gross_annual_income');
    assert.equal(s.confidence, 0.7);
    assert.deepEqual(s.issues, []);
  });

  test('transcript 01: no suggestion has a block issue', async () => {
    const m = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    for (const s of m.suggestions) assert.ok(!s.issues.some((i) => i.severity === 'block'), s.field_key);
  });

  test('a transcript that matches no rule -> in_review with zero suggestions (never fabricated)', async () => {
    const m = await createMeeting(alice, 'c_sarah', 'Adviser: Hello. Client: Hello. Nothing has changed.');
    assert.equal(m.status, 'in_review');
    assert.deepEqual(m.suggestions, []);
  });

  test('GET /api/meetings lists MeetingSummary items newest first; client_id filter works', async () => {
    const a = await createMeeting(alice, 'c_sarah', TRANSCRIPTS.sarah);
    await new Promise((r) => setTimeout(r, 20));
    const b = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const all = expectStatus(await alice.get('/api/meetings'), 200).meetings;
    assert.deepEqual(all.map((x) => x.id), [b.id, a.id]);
    const sum = all.find((x) => x.id === a.id);
    assert.equal(sum.client_id, 'c_sarah');
    assert.equal(sum.status, 'in_review');
    assert.equal(sum.suggestion_count, 9);
    assert.equal(typeof sum.created_at, 'string');
    const filtered = expectStatus(await alice.get('/api/meetings?client_id=c_james'), 200).meetings;
    assert.deepEqual(filtered.map((x) => x.id), [b.id]);
    assert.equal(filtered[0].suggestion_count, 7);
  });

  test('compliance sees the same extraction result as the adviser', async () => {
    const m = await createMeeting(alice, 'c_james', TRANSCRIPTS.james);
    const seen = expectStatus(await carol.get(`/api/meetings/${m.id}`), 200).meeting;
    assert.deepEqual(seen.suggestions.map((s) => s.field_key), m.suggestions.map((s) => s.field_key));
  });
});
