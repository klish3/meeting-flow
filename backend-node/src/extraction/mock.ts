// Deterministic rule-based extractor (Python: app/extraction/mock.py).
// Implements SPEC Appendix A exactly: case-insensitive regexes, first match only, evidence is the
// full match text (except R18), output ordered by catalog position then rule order.
// It deliberately emits a placeholder enum (R10) and fabricated evidence (R18) so the
// validation guards are visible in the demo.
import type { FieldDef } from "../models";
import type { Extractor, RawProposal } from "./base";

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const num = (s: string) => Number(s.replace(/,/g, ""));

interface Rule {
  id: string;
  re: RegExp;
  field_key: string;
  confidence: number;
  value: (m: RegExpExecArray) => unknown;
  /** Fixed evidence instead of the match text (R18 only). */
  evidence?: string;
}

export const RULES: Rule[] = [
  { id: "R1", re: /(one|two|three|four|five) children now/i, field_key: "number_of_dependants", confidence: 0.9,
    value: (m) => WORD_NUM[m[1].toLowerCase()] },
  { id: "R2", re: /I'm now (Director of [A-Za-z]+)/i, field_key: "occupation", confidence: 0.9, value: (m) => m[1] },
  { id: "R3", re: /now a company director/i, field_key: "employment_status", confidence: 0.9, value: () => "Company Director" },
  { id: "R4", re: /salary is now ([\d,]+) a year/i, field_key: "gross_annual_income", confidence: 0.95, value: (m) => num(m[1]) },
  { id: "R5", re: /([\d,]+) a year all in/i, field_key: "gross_annual_income", confidence: 0.7, value: (m) => num(m[1]) },
  { id: "R6", re: /essential spending is about ([\d,]+) a month/i, field_key: "monthly_essential_expenditure", confidence: 0.8,
    value: (m) => num(m[1]) },
  { id: "R7", re: /maybe (\d{2}), maybe (\d{2})/i, field_key: "target_retirement_age", confidence: 0.4, value: (m) => Number(m[1]) },
  { id: "R8", re: /comfortable with a (balanced) approach/i, field_key: "attitude_to_risk", confidence: 0.85, value: () => "Balanced" },
  { id: "R9", re: /yes, (cautious), definitely/i, field_key: "attitude_to_risk", confidence: 0.9, value: () => "Cautious" },
  { id: "R10", re: /haven't really thought about it/i, field_key: "attitude_to_risk", confidence: 0.3, value: () => "TBC" },
  { id: "R11", re: /added up to about ([\d,]+)/i, field_key: "total_pension_value", confidence: 0.8, value: (m) => num(m[1]) },
  { id: "R12", re: /cash pot is about ([\d,]+)/i, field_key: "cash_savings", confidence: 0.9, value: (m) => num(m[1]) },
  { id: "R13", re: /signed our wills/i, field_key: "has_will", confidence: 0.9, value: () => true },
  { id: "R14", re: /diagnosed with ([^.]+)\./i, field_key: "health_notes", confidence: 0.9, value: (m) => m[1] },
  { id: "R15", re: /my dad passed away in [A-Za-z]+/i, field_key: "vulnerability_flag", confidence: 0.85, value: () => true },
  { id: "R16", re: /I'm finding it hard to focus on money stuff/i, field_key: "vulnerability_notes", confidence: 0.8,
    value: () => "Recent bereavement; client finding it hard to focus on financial matters" },
  { id: "R17", re: /next review for the (\d{1,2})(?:st|nd|rd|th) of ([A-Za-z]+) (\d{4})/i, field_key: "next_review_date",
    confidence: 0.9,
    value: (m) => {
      const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
      if (month === 0) return m[0]; // unknown month: pass through, validation will block it
      return `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    } },
  { id: "R18", re: /now a company director/i, field_key: "marital_status", confidence: 0.65, value: () => "Married",
    evidence: "James mentioned his wedding last spring" },
];

export class MockExtractor implements Extractor {
  readonly name = "mock" as const;

  async extract(transcript: string, fields: readonly FieldDef[]): Promise<RawProposal[]> {
    const position = new Map(fields.map((f, i) => [f.key, i]));
    const hits: { pos: number; rule: number; p: RawProposal }[] = [];
    RULES.forEach((rule, ruleIndex) => {
      const m = rule.re.exec(transcript); // non-global regex: first match only
      if (!m) return;
      hits.push({
        pos: position.get(rule.field_key) ?? Number.MAX_SAFE_INTEGER,
        rule: ruleIndex,
        p: { field_key: rule.field_key, proposed_value: rule.value(m), evidence: rule.evidence ?? m[0], confidence: rule.confidence },
      });
    });
    hits.sort((a, b) => a.pos - b.pos || a.rule - b.rule);
    return hits.map((h) => h.p);
  }
}
