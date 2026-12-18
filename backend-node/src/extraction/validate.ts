// Validation of AI output and adviser edits (Python: app/extraction/validate.py). SPEC §6.
// "An agent saying it's done is a claim": every proposal is checked deterministically against
// the field catalog and the transcript before an adviser sees it.
import type { FieldDef, Issue } from "../models";
import type { RawProposal } from "./base";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(s: string): boolean {
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

const block = (code: Issue["code"], message: string): Issue => ({ code, severity: "block", message });
const warn = (code: Issue["code"], message: string): Issue => ({ code, severity: "warn", message });

/** Type / enum / range checks for one value against one field. Used for proposals and edits. */
export function validateValue(field: FieldDef, value: unknown): Issue[] {
  switch (field.type) {
    case "enum": {
      // Case-sensitive exact match; placeholders such as "TBC", "[unknown]", "N/A" fail here.
      if (typeof value !== "string" || !(field.options ?? []).includes(value)) {
        return [block("invalid_enum", `${JSON.stringify(value)} is not one of: ${(field.options ?? []).join(", ")}`)];
      }
      return [];
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return [block("invalid_type", `Expected a number, got ${JSON.stringify(value)}`)];
      }
      if (field.integer && !Number.isInteger(value)) {
        return [block("invalid_type", `Expected a whole number, got ${value}`)];
      }
      if ((field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max)) {
        return [block("out_of_range", `${value} is outside ${field.min ?? "-inf"}..${field.max ?? "inf"}`)];
      }
      return [];
    }
    case "boolean":
      return typeof value === "boolean" ? [] : [block("invalid_type", `Expected true/false, got ${JSON.stringify(value)}`)];
    case "date":
      return typeof value === "string" && isValidIsoDate(value)
        ? []
        : [block("invalid_type", `Expected a date YYYY-MM-DD, got ${JSON.stringify(value)}`)];
    case "string":
      return typeof value === "string" && value.trim().length > 0
        ? []
        : [block("invalid_type", `Expected a non-empty string, got ${JSON.stringify(value)}`)];
    default:
      return [block("invalid_type", `Unsupported field type`)];
  }
}

/** Lower-case, collapse whitespace, strip surrounding quotes. */
export function normalizeForEvidence(s: string): string {
  return s
    .trim()
    .replace(/^["'\u201c\u201d\u2018\u2019]+|["'\u201c\u201d\u2018\u2019]+$/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function evidenceFound(evidence: string, transcript: string): boolean {
  const e = normalizeForEvidence(evidence ?? "");
  if (!e) return false;
  return normalizeForEvidence(transcript).includes(e);
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b;
}

export type ProposalValidation = { dropped: true; reason: string } | { dropped: false; field: FieldDef; issues: Issue[] };

/** Validate one extractor proposal. Unknown fields are dropped (caller audits them). */
export function validateProposal(
  raw: RawProposal,
  fieldsByKey: ReadonlyMap<string, FieldDef>,
  transcript: string,
  currentValues: Readonly<Record<string, unknown>>,
): ProposalValidation {
  const field = fieldsByKey.get(raw.field_key);
  if (!field) return { dropped: true, reason: `unknown_field: ${raw.field_key}` };

  const issues: Issue[] = [...validateValue(field, raw.proposed_value)];
  if (!evidenceFound(raw.evidence, transcript)) {
    issues.push(block("evidence_not_found", "Evidence quote not found in transcript (possible hallucination)"));
  }
  if (sameValue(raw.proposed_value, currentValues[field.key])) {
    issues.push(warn("no_change", "Proposed value equals the current CRM value"));
  }
  if (field.sensitive) {
    issues.push(warn("sensitive_field", "Special-category data: handle with care"));
  }
  if (typeof raw.confidence !== "number" || raw.confidence < 0.6) {
    issues.push(warn("low_confidence", `Low extractor confidence (${raw.confidence})`));
  }
  return { dropped: false, field, issues };
}

/** Adviser edits: type checks only (no evidence check, SPEC §6). */
export function validateEdit(field: FieldDef, value: unknown): Issue[] {
  return validateValue(field, value);
}

export const hasBlock = (issues: readonly Issue[]) => issues.some((i) => i.severity === "block");
