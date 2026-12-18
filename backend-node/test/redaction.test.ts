import { describe, expect, it } from "vitest";
import { createLogger, redact, REDACTED } from "../src/logging";

const sensitive = new Set(["health_notes", "vulnerability_notes", "vulnerability_flag"]);

describe("redact", () => {
  it("removes Authorization headers, sk-ant keys and bearer tokens", () => {
    const out = redact({
      headers: { Authorization: "Bearer demo-alice", "content-type": "application/json" },
      msg: "key sk-ant-api03-AbC_d-123 and Bearer abc.def-ghi used",
      nested: ["sk-ant-xyz"],
    }) as any;
    expect(out.headers.Authorization).toBe(REDACTED);
    expect(out.headers["content-type"]).toBe("application/json");
    expect(out.msg).toBe(`key ${REDACTED} and Bearer ${REDACTED} used`);
    expect(out.nested).toEqual([REDACTED]);
  });
  it("removes transcripts", () => {
    expect(redact({ transcript: "Client: secret stuff", transcript_length: 20 })).toEqual({
      transcript: REDACTED,
      transcript_length: 20,
    });
  });
  it("removes sensitive field values in both shapes", () => {
    const out = redact(
      {
        fields: { health_notes: "diabetes", cash_savings: 5 },
        suggestion: { field_key: "health_notes", proposed_value: "diabetes", evidence: "diagnosed with diabetes", confidence: 0.9 },
        other: { field_key: "cash_savings", proposed_value: 5 },
      },
      sensitive,
    ) as any;
    expect(out.fields).toEqual({ health_notes: REDACTED, cash_savings: 5 });
    expect(out.suggestion).toEqual({ field_key: "health_notes", proposed_value: REDACTED, evidence: REDACTED, confidence: 0.9 });
    expect(out.other.proposed_value).toBe(5);
  });
  it("logger writes redacted JSON lines", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "info", sensitiveFields: sensitive, write: (l) => lines.push(l) });
    log.info("x", { authorization: "Bearer t", health_notes: "x", n: 1 });
    const parsed = JSON.parse(lines[0]);
    expect(parsed).toMatchObject({ level: "info", event: "x", authorization: REDACTED, health_notes: REDACTED, n: 1 });
    expect(lines[0]).not.toContain("Bearer t");
  });
});
