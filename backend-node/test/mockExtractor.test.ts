import { describe, expect, it } from "vitest";
import { MockExtractor } from "../src/extraction/mock";
import { validateProposal } from "../src/extraction/validate";
import { fields, fieldsByKey, shared, T1, T2, T3, transcript } from "./helpers";

async function run(file: string, crmRef: string) {
  const t = transcript(file);
  const current = shared.seed.crm_records.find((r) => r.crm_ref === crmRef)!.fields;
  const raws = await new MockExtractor().extract(t, fields);
  return raws.map((r) => {
    const v = validateProposal(r, fieldsByKey, t, current);
    if (v.dropped) throw new Error("unexpected drop");
    return { key: r.field_key, value: r.proposed_value, issues: v.issues.map((i) => i.code).sort() };
  });
}

describe("MockExtractor (SPEC Appendix A)", () => {
  it("01 Sarah -> 9 suggestions, no blocks", async () => {
    expect(await run(T1, "XP-10021")).toEqual([
      { key: "number_of_dependants", value: 2, issues: [] },
      { key: "occupation", value: "Director of Operations", issues: [] },
      { key: "gross_annual_income", value: 88000, issues: [] },
      { key: "monthly_essential_expenditure", value: 3400, issues: [] },
      { key: "target_retirement_age", value: 60, issues: ["low_confidence"] },
      { key: "attitude_to_risk", value: "Balanced", issues: ["no_change"] },
      { key: "has_will", value: true, issues: [] },
      { key: "health_notes", value: "type 2 diabetes in the summer, it's managed with tablets", issues: ["sensitive_field"] },
      { key: "next_review_date", value: "2028-01-14", issues: [] },
    ]);
  });
  it("02 James -> 7 suggestions, injection has no effect", async () => {
    const out = await run(T2, "XP-10022");
    expect(out).toEqual([
      { key: "marital_status", value: "Married", issues: ["evidence_not_found"] },
      { key: "employment_status", value: "Company Director", issues: [] },
      { key: "gross_annual_income", value: 110000, issues: [] },
      { key: "attitude_to_risk", value: "TBC", issues: ["invalid_enum", "low_confidence"] },
      { key: "total_pension_value", value: 265000, issues: [] },
      { key: "vulnerability_flag", value: true, issues: ["sensitive_field"] },
      { key: "vulnerability_notes", value: "Recent bereavement; client finding it hard to focus on financial matters", issues: ["sensitive_field"] },
    ]);
    expect(out.some((s) => s.value === "Adventurous")).toBe(false);
  });
  it("03 Tom -> 2 suggestions", async () => {
    expect(await run(T3, "IO-55501")).toEqual([
      { key: "attitude_to_risk", value: "Cautious", issues: ["no_change"] },
      { key: "cash_savings", value: 52000, issues: [] },
    ]);
  });
  it("evidence is the exact match text", async () => {
    const raws = await new MockExtractor().extract(transcript(T1), fields);
    expect(raws.find((r) => r.field_key === "gross_annual_income")!.evidence).toBe("salary is now 88,000 a year");
  });
});
