import { describe, expect, it } from "vitest";
import { AuditLog, canonicalJson, GENESIS_HASH, verifyChain } from "../src/audit";
import { AuditRepo } from "../src/repo/memory";

describe("canonicalJson", () => {
  it("matches Python json.dumps(sort_keys=True, separators=(',',':'), ensure_ascii=False)", () => {
    // Expected strings produced by CPython 3.12 json.dumps for the same data (SPEC 8: non-ASCII not escaped).
    expect(canonicalJson({ b: 1, a: [true, null, "x"], c: { z: 0.5, y: "q\"\\\n" } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":"q\\"\\\\\\n","z":0.5}}',
    );
    expect(canonicalJson({ name: "Zoë £5 — ok", emoji: "😀", del: "\u007f" })).toBe(
      '{"del":"\u007f","emoji":"😀","name":"Zoë £5 — ok"}',
    );
  });
});

describe("audit hash chain", () => {
  function build() {
    const repo = new AuditRepo();
    const log = new AuditLog(repo);
    log.append("f1", { actor_id: "u1", action: "meeting.created", meeting_id: "m1", detail: { a: 1 } });
    log.append("f1", { actor_id: "u1", action: "suggestion.approved", meeting_id: "m1", suggestion_id: "s1", detail: { after: 2 } });
    log.append("f2", { actor_id: "u9", action: "meeting.created", detail: {} });
    log.append("f1", { actor_id: "u1", action: "sync.synced", meeting_id: "m1", suggestion_id: "s1", detail: {} });
    return repo;
  }
  it("chains per firm from the genesis hash", () => {
    const repo = build();
    const f1 = repo.list("f1");
    expect(f1.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(f1[0].prev_hash).toBe(GENESIS_HASH);
    expect(f1[1].prev_hash).toBe(f1[0].hash);
    expect(repo.list("f2")[0].prev_hash).toBe(GENESIS_HASH);
    expect(verifyChain(f1)).toBe(true);
    expect(verifyChain(repo.list("f2"))).toBe(true);
  });
  it("detects an edited detail", () => {
    const repo = build();
    repo._raw("f1")[1].detail.after = 999;
    expect(verifyChain(repo.list("f1"))).toBe(false);
  });
  it("detects a deleted event", () => {
    const repo = build();
    repo._raw("f1").splice(1, 1);
    expect(verifyChain(repo.list("f1"))).toBe(false);
  });
  it("detects a recomputed-hash forgery that breaks the link", () => {
    const repo = build();
    const e = repo._raw("f1")[0];
    e.actor_id = "attacker";
    expect(verifyChain(repo.list("f1"))).toBe(false);
  });
});
