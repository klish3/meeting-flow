// Domain types (Python: app/models.py). Wire field names are snake_case, exactly as in SPEC §3.
// In Python these are Pydantic models; here they are plain TS types, and request bodies are
// validated with zod at the API edge (see src/api/schemas.ts).

export type FieldType = "string" | "number" | "boolean" | "date" | "enum";

export interface FieldDef {
  key: string;
  label: string;
  section: string;
  type: FieldType;
  options?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  sensitive?: boolean;
}

export type Role = "adviser" | "compliance";

export interface Firm {
  id: string;
  name: string;
}

export interface User {
  id: string;
  firm_id: string;
  name: string;
  role: Role;
  token: string;
}

export interface Client {
  id: string;
  firm_id: string;
  adviser_id: string;
  name: string;
  crm_ref: string;
}

export type FieldValue = string | number | boolean | null;

export interface SeedCrmRecord {
  firm_id: string;
  crm_ref: string;
  fields: Record<string, FieldValue>;
}

export interface Seed {
  firms: Firm[];
  users: User[];
  clients: Client[];
  crm_records: SeedCrmRecord[];
}

export type IssueCode =
  | "invalid_enum"
  | "invalid_type"
  | "out_of_range"
  | "evidence_not_found"
  | "unknown_field"
  | "no_change"
  | "sensitive_field"
  | "low_confidence";

export interface Issue {
  code: IssueCode;
  severity: "block" | "warn";
  message: string;
}

export type SuggestionStatus = "pending" | "approved" | "rejected" | "synced" | "conflict" | "failed";

export interface Suggestion {
  id: string;
  field_key: string;
  label: string;
  current_value: unknown;
  proposed_value: unknown;
  evidence: string;
  confidence: number;
  crm_version_at_extraction: number;
  issues: Issue[];
  status: SuggestionStatus;
  final_value: unknown;
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
  sync_attempts: number;
  last_sync_error: string | null;
}

export type MeetingStatus = "extracting" | "in_review" | "extraction_failed" | "synced" | "partially_synced";

export interface Meeting {
  id: string;
  firm_id: string;
  client_id: string;
  adviser_id: string;
  created_at: string;
  transcript: string;
  status: MeetingStatus;
  extractor: "mock" | "claude";
  error: string | null;
  suggestions: Suggestion[];
}

export interface MeetingSummary {
  id: string;
  client_id: string;
  created_at: string;
  status: MeetingStatus;
  suggestion_count: number;
}

export interface AuditEvent {
  seq: number;
  firm_id: string;
  at: string;
  actor_id: string;
  action: string;
  meeting_id: string | null;
  suggestion_id: string | null;
  detail: Record<string, unknown>;
  prev_hash: string;
  hash: string;
}

export interface SyncResult {
  suggestion_id: string;
  outcome: "synced" | "conflict" | "failed";
  attempts: number;
  error: string | null;
}
