import { describe, expect, it } from "vitest";
import { evidenceFound, validateEdit, validateProposal } from "../src/extraction/validate";
import { fieldsByKey } from "./helpers";

const transcript = "Client: I'm now Director of Operations.\n  My salary is now 88,000 a year.";
const codes = (r: ReturnType<typeof validateProposal>) => (r.dropped ? ["dropped"] : r.issues.map((i) => `${i.code}:${i.severity}`));
const prop = (field_key: string, proposed_value: unknown, evidence = "salary is now 88,000", confidence = 0.9) => ({
  field_key, proposed_value, evidence, confidence,
});
const run = (p: ReturnType<typeof prop>, current: Record<string, unknown> = {}) => validateProposal(p, fieldsByKey, transcript, current);

describe("validateProposal", () => {
  it("clean proposal has no issues", () => {
    expect(codes(run(prop("gross_annual_income", 88000)))).toEqual([]);
  });
  it("unknown_field is dropped", () => {
    expect(run(prop("favourite_colour", "blue"))).toMatchObject({ dropped: true });
  });
  it.each(["TBC", "[unknown]", "N/A", "balanced", 3])("invalid_enum blocks %j", (v) => {
    expect(codes(run(prop("attitude_to_risk", v)))).toEqual(["invalid_enum:block"]);
  });
  it.each([
    ["gross_annual_income", "88000"],
    ["number_of_dependants", 1.5],
    ["has_will", "yes"],
    ["next_review_date", "14/01/2028"],
    ["next_review_date", "2027-02-30"],
    ["occupation", "  "],
  ])("invalid_type blocks %s=%j", (k, v) => {
    expect(codes(run(prop(k, v)))).toEqual(["invalid_type:block"]);
  });
  it("out_of_range blocks", () => {
    expect(codes(run(prop("target_retirement_age", 45)))).toEqual(["out_of_range:block"]);
    expect(codes(run(prop("gross_annual_income", -1)))).toEqual(["out_of_range:block"]);
  });
  it("evidence_not_found blocks fabricated quotes", () => {
    expect(codes(run(prop("marital_status", "Married", "James mentioned his wedding last spring")))).toEqual([
      "evidence_not_found:block",
    ]);
  });
  it("evidence compare is case/whitespace/quote-insensitive", () => {
    expect(evidenceFound('"MY SALARY   is now 88,000"', transcript)).toBe(true);
    expect(evidenceFound("i'm now director of operations. my salary", transcript)).toBe(true);
    expect(evidenceFound("", transcript)).toBe(false);
  });
  it("no_change warns", () => {
    expect(codes(run(prop("gross_annual_income", 88000), { gross_annual_income: 88000 }))).toEqual(["no_change:warn"]);
  });
  it("sensitive_field warns", () => {
    expect(codes(run(prop("health_notes", "diabetes")))).toEqual(["sensitive_field:warn"]);
  });
  it("low_confidence warns below 0.6 only", () => {
    expect(codes(run(prop("gross_annual_income", 88000, undefined, 0.59)))).toEqual(["low_confidence:warn"]);
    expect(codes(run(prop("gross_annual_income", 88000, undefined, 0.6)))).toEqual([]);
  });
});

describe("validateEdit", () => {
  it("skips the evidence check and type-checks the value", () => {
    expect(validateEdit(fieldsByKey.get("attitude_to_risk")!, "Cautious")).toEqual([]);
    expect(validateEdit(fieldsByKey.get("attitude_to_risk")!, "TBC")[0].code).toBe("invalid_enum");
  });
});
