// Structured JSON logs with redaction (Python: app/logging.py). SPEC §8.
// redact() removes Authorization headers, sk-ant-* keys, bearer tokens, transcripts and the
// values of sensitive fact-find fields. It is applied to every log line, as defence in depth:
// callers should still never pass a transcript or credential to the logger.

export const REDACTED = "[redacted]";

const SK_ANT = /sk-ant-[A-Za-z0-9_-]+/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_KEYS = new Set(["authorization", "api_key", "apikey", "x-api-key", "token", "password", "transcript"]);
const VALUE_KEYS = new Set(["value", "current_value", "proposed_value", "final_value", "before", "after", "evidence"]);

export function redactString(s: string): string {
  return s.replace(SK_ANT, REDACTED).replace(BEARER, `Bearer ${REDACTED}`);
}

/**
 * Return a redacted deep copy of `value`.
 * `sensitiveFields` are field keys with `"sensitive": true` in the catalog. Their values are
 * redacted both when they appear as an object key ({ health_notes: "..." }) and in the
 * suggestion/audit shape ({ field_key: "health_notes", proposed_value: "..." }).
 */
export function redact(value: unknown, sensitiveFields: ReadonlySet<string> = new Set()): unknown {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, sensitiveFields));
  if (value === null || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  const isSensitiveRow = typeof obj.field_key === "string" && sensitiveFields.has(obj.field_key);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const lk = k.toLowerCase();
    if (SECRET_KEYS.has(lk) || sensitiveFields.has(k) || (isSensitiveRow && VALUE_KEYS.has(lk))) {
      out[k] = REDACTED;
    } else {
      out[k] = redact(v, sensitiveFields);
    }
  }
  return out;
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export function createLogger(opts: {
  level: "info" | "silent";
  sensitiveFields?: ReadonlySet<string>;
  write?: (line: string) => void;
}): Logger {
  const write = opts.write ?? ((line: string) => process.stdout.write(line + "\n"));
  const sensitive = opts.sensitiveFields ?? new Set<string>();
  const log = (level: string) => (event: string, fields: Record<string, unknown> = {}) => {
    if (opts.level === "silent") return;
    const line = { ts: new Date().toISOString(), level, event, ...(redact(fields, sensitive) as object) };
    write(JSON.stringify(line));
  };
  return { info: log("info"), warn: log("warn"), error: log("error") };
}
