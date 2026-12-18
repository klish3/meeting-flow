// In-process "Xplan-like" CRM (Python: app/crm/mock_crm.py).
// - Per-field versions (start at 1, +1 on every write to that field) and a record version.
// - Optimistic concurrency: expectedVersion must equal the field's current version.
// - Idempotency: a repeated key returns the original successful result without re-applying.
//   Only successes are remembered, so a retried 429/500/conflict can still go through later.
// - Fault injection per firm (dev endpoint): rate_limit_once, server_error_always, conflict_next.
import type { FieldDef, FieldValue, Seed } from "../models";
import {
  CrmConflictError,
  CrmNotFoundError,
  CrmRetryableError,
  type CrmAdapter,
  type CrmRecord,
  type FaultMode,
  type UpdateResult,
} from "./base";

export class MockCrm implements CrmAdapter {
  private records = new Map<string, CrmRecord>(); // key: firmId|crmRef
  private idempotency = new Map<string, UpdateResult>(); // key: firmId|idempotencyKey
  private faults = new Map<string, FaultMode>(); // key: firmId
  /** Count of write calls that reached the CRM (including faulted ones), for tests. */
  writeCalls = 0;

  constructor(
    private readonly seed: Seed,
    private readonly fields: readonly FieldDef[] = [],
  ) {
    this.reset();
  }

  reset(): void {
    this.records.clear();
    this.idempotency.clear();
    this.faults.clear();
    this.writeCalls = 0;
    for (const r of this.seed.crm_records) {
      this.records.set(`${r.firm_id}|${r.crm_ref}`, {
        crm_ref: r.crm_ref,
        version: 1,
        fields: structuredClone(r.fields),
        field_versions: Object.fromEntries(Object.keys(r.fields).map((k) => [k, 1])),
      });
    }
  }

  setFaultMode(firmId: string, mode: FaultMode): void {
    this.faults.set(firmId, mode);
  }
  getFaultMode(firmId: string): FaultMode {
    return this.faults.get(firmId) ?? "none";
  }

  async getRecord(firmId: string, crmRef: string): Promise<CrmRecord | undefined> {
    const r = this.records.get(`${firmId}|${crmRef}`);
    return r ? structuredClone(r) : undefined;
  }

  async updateField(
    firmId: string,
    crmRef: string,
    fieldKey: string,
    value: FieldValue,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<UpdateResult> {
    this.writeCalls++;
    const mode = this.getFaultMode(firmId);
    if (mode === "rate_limit_once") {
      this.faults.set(firmId, "none");
      throw new CrmRetryableError(429, "CRM rate limit (429)");
    }
    if (mode === "server_error_always") throw new CrmRetryableError(500, "CRM server error (500)");

    const idemKey = `${firmId}|${idempotencyKey}`;
    const previous = this.idempotency.get(idemKey);
    if (previous) return { ...previous };

    const record = this.records.get(`${firmId}|${crmRef}`);
    if (!record) throw new CrmNotFoundError(`CRM record ${crmRef} not found`);

    if (mode === "conflict_next") {
      this.faults.set(firmId, "none");
      this.write(record, fieldKey, this.someoneElsesValue(fieldKey, record.fields[fieldKey] ?? null));
    }

    const current = record.field_versions[fieldKey] ?? 0;
    if (current !== expectedVersion) throw new CrmConflictError(current);

    const fieldVersion = this.write(record, fieldKey, value);
    const result: UpdateResult = { crm_ref: crmRef, field_key: fieldKey, value, field_version: fieldVersion };
    this.idempotency.set(idemKey, result);
    return { ...result };
  }

  private write(record: CrmRecord, fieldKey: string, value: FieldValue): number {
    record.fields[fieldKey] = value;
    record.field_versions[fieldKey] = (record.field_versions[fieldKey] ?? 0) + 1;
    record.version += 1;
    return record.field_versions[fieldKey];
  }

  /** A plausible different value, as if another user edited the field directly in the CRM. */
  private someoneElsesValue(fieldKey: string, current: FieldValue): FieldValue {
    const field = this.fields.find((f) => f.key === fieldKey);
    if (field?.type === "enum" && field.options?.length) return field.options.find((o) => o !== current) ?? current;
    if (typeof current === "number") return current + 1;
    if (typeof current === "boolean") return !current;
    if (field?.type === "date") return "2099-01-01";
    return `${current ?? ""} (edited in CRM)`.trim();
  }
}
