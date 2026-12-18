// CRM adapter interface (Python: app/crm/base.py).
// The CRM is a system we do not control: it versions fields, rejects stale writes, and fails.
import type { FieldValue } from "../models";

export interface CrmRecord {
  crm_ref: string;
  version: number;
  fields: Record<string, FieldValue>;
  field_versions: Record<string, number>;
}

export interface UpdateResult {
  crm_ref: string;
  field_key: string;
  value: FieldValue;
  field_version: number;
}

export type FaultMode = "none" | "rate_limit_once" | "server_error_always" | "conflict_next";
export const FAULT_MODES: readonly FaultMode[] = ["none", "rate_limit_once", "server_error_always", "conflict_next"];

export class CrmError extends Error {
  readonly retryable: boolean = false;
}
/** Optimistic-concurrency failure: the field changed since we read it. Never retried blindly. */
export class CrmConflictError extends CrmError {
  constructor(
    readonly currentVersion: number,
    message = `Version conflict: CRM field is now at version ${currentVersion}`,
  ) {
    super(message);
  }
}
/** 429 / 5xx: safe to retry with the same idempotency key. */
export class CrmRetryableError extends CrmError {
  override readonly retryable = true;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export class CrmNotFoundError extends CrmError {}

export interface CrmAdapter {
  getRecord(firmId: string, crmRef: string): Promise<CrmRecord | undefined>;
  updateField(
    firmId: string,
    crmRef: string,
    fieldKey: string,
    value: FieldValue,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<UpdateResult>;
}
