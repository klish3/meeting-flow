// Everything a use case needs, built once in main.ts (Python: FastAPI dependencies in app/deps.py).
import type { AuditLog } from "../audit";
import type { Config } from "../config";
import type { CrmAdapter } from "../crm/base";
import type { Extractor } from "../extraction/base";
import type { Logger } from "../logging";
import type { FieldDef } from "../models";
import type { Repos } from "../repo/memory";

export interface Deps {
  config: Config;
  fields: readonly FieldDef[];
  fieldsByKey: ReadonlyMap<string, FieldDef>;
  repos: Repos;
  audit: AuditLog;
  crm: CrmAdapter;
  extractor: Extractor;
  logger: Logger;
}

export const REDACTED_VALUE = "[redacted]";

/** Audit detail values: sensitive fields record "[redacted]" instead of before/after values. */
export function auditValue(deps: Deps, fieldKey: string, value: unknown): unknown {
  return deps.fieldsByKey.get(fieldKey)?.sensitive ? REDACTED_VALUE : value;
}
