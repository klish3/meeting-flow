// Append-only, hash-chained audit log per firm (Python: app/audit.py). SPEC §8.
//   hash = sha256(prev_hash + canonical_json(event_without_hash))
//   prev_hash of a firm's first event = "0" * 64
import { createHash } from "node:crypto";
import type { AuditEvent } from "./models";
import type { AuditRepo } from "./repo/memory";

export const GENESIS_HASH = "0".repeat(64);

/** Compare strings by Unicode code point, like Python's default str ordering. */
function cmpCodePoints(a: string, b: string): number {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next();
    const y = ib.next();
    if (x.done || y.done) return x.done && y.done ? 0 : x.done ? -1 : 1;
    const d = x.value.codePointAt(0)! - y.value.codePointAt(0)!;
    if (d !== 0) return d;
  }
}

function encodeString(s: string): string {
  // SPEC 8: non-ASCII is NOT escaped. JSON.stringify escapes only ", \ and control chars,
  // the same bytes as Python json.dumps(..., ensure_ascii=False).
  return JSON.stringify(s);
}

/**
 * Canonical JSON: recursively sorted keys, no whitespace, non-ASCII not escaped.
 * Byte-identical to Python json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False) for JSON data
 * (strings, ints, bools, null, lists, dicts). Caveat: Python renders float 1.0 as "1.0"; JS has
 * no int/float distinction and renders "1". Values that round-trip through JSON parse the same.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return encodeString(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonicalJson: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort(cmpCodePoints);
    return "{" + keys.map((k) => encodeString(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
  }
  throw new Error(`canonicalJson: unsupported type ${typeof value}`);
}

export function computeHash(eventWithoutHash: Omit<AuditEvent, "hash">): string {
  return createHash("sha256")
    .update(eventWithoutHash.prev_hash + canonicalJson(eventWithoutHash), "utf8")
    .digest("hex");
}

/** Recompute the chain for one firm's events (in seq order). */
export function verifyChain(events: readonly AuditEvent[]): boolean {
  let prev = GENESIS_HASH;
  for (const e of events) {
    const { hash, ...rest } = e;
    if (rest.prev_hash !== prev) return false;
    if (computeHash(rest) !== hash) return false;
    prev = hash;
  }
  return true;
}

export interface AuditInput {
  actor_id: string;
  action: string;
  meeting_id?: string | null;
  suggestion_id?: string | null;
  detail?: Record<string, unknown>;
}

/** Appends hash-chained events through the firm-scoped repository. */
export class AuditLog {
  constructor(private readonly repo: AuditRepo) {}

  append(firmId: string, input: AuditInput): AuditEvent {
    const last = this.repo.last(firmId);
    const base: Omit<AuditEvent, "hash"> = {
      seq: (last?.seq ?? 0) + 1,
      firm_id: firmId,
      at: new Date().toISOString(),
      actor_id: input.actor_id,
      action: input.action,
      meeting_id: input.meeting_id ?? null,
      suggestion_id: input.suggestion_id ?? null,
      // Deep copy via JSON so later mutation of the caller's objects can't change history.
      detail: JSON.parse(JSON.stringify(input.detail ?? {})),
      prev_hash: last?.hash ?? GENESIS_HASH,
    };
    const event: AuditEvent = { ...base, hash: computeHash(base) };
    this.repo.append(firmId, event);
    return event;
  }
}
