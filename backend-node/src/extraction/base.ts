// Extractor interface (Python: app/extraction/base.py). SPEC §7.
import type { FieldDef, FieldValue } from "../models";

export interface RawProposal {
  field_key: string;
  proposed_value: unknown;
  evidence: string;
  confidence: number;
}

export interface Extractor {
  readonly name: "mock" | "claude";
  extract(
    transcript: string,
    fields: readonly FieldDef[],
    currentValues: Readonly<Record<string, FieldValue>>,
  ): Promise<RawProposal[]>;
}
