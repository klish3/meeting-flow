import { describe, expect, it } from "vitest";
import request from "supertest";
import { CrmConflictError, CrmRetryableError } from "../src/crm/base";
import { MockCrm } from "../src/crm/mockCrm";
import { auth, fields, shared, T1, testApp, transcript } from "./helpers";

const F = "firm_amber";
const REF = "XP-10021";

describe("MockCrm", () => {
  it("per-field versions start at 1 and bump on write", async () => {
    const crm = new MockCrm(shared.seed, fields);
    const r = await crm.updateField(F, REF, "cash_savings", 1, 1, "k1");
    expect(r.field_version).toBe(2);
    const rec = (await crm.getRecord(F, REF))!;
    expect(rec.field_versions.cash_savings).toBe(2);
    expect(rec.field_versions.occupation).toBe(1);
  });
  it("stale expected_version -> conflict", async () => {
    const crm = new MockCrm(shared.seed, fields);
    await crm.updateField(F, REF, "cash_savings", 1, 1, "k1");
    await expect(crm.updateField(F, REF, "cash_savings", 2, 1, "k2")).rejects.toBeInstanceOf(CrmConflictError);
  });
  it("repeated idempotency key does not apply twice", async () => {
    const crm = new MockCrm(shared.seed, fields);
    const a = await crm.updateField(F, REF, "cash_savings", 1, 1, "same");
    const b = await crm.updateField(F, REF, "cash_savings", 1, 1, "same");
    expect(b).toEqual(a);
    expect((await crm.getRecord(F, REF))!.field_versions.cash_savings).toBe(2);
  });
  it("faults are scoped per firm", async () => {
    const crm = new MockCrm(shared.seed, fields);
    crm.setFaultMode(F, "server_error_always");
    await expect(crm.updateField(F, REF, "cash_savings", 1, 1, "k")).rejects.toBeInstanceOf(CrmRetryableError);
    await expect(crm.updateField("firm_north", "IO-55501", "cash_savings", 1, 1, "k")).resolves.toBeTruthy();
  });
  it("conflict_next simulates another user's edit", async () => {
    const crm = new MockCrm(shared.seed, fields);
    crm.setFaultMode(F, "conflict_next");
    await expect(crm.updateField(F, REF, "attitude_to_risk", "Cautious", 1, "k")).rejects.toBeInstanceOf(CrmConflictError);
    const rec = (await crm.getRecord(F, REF))!;
    expect(rec.field_versions.attitude_to_risk).toBe(2);
    expect(rec.fields.attitude_to_risk).not.toBe("Balanced");
    expect(crm.getFaultMode(F)).toBe("none");
  });
});

describe("sync with faults (service + HTTP)", () => {
  async function approved(app: any) {
    const m = (await request(app).post("/api/meetings").set(auth("demo-alice")).send({ client_id: "c_sarah", transcript: transcript(T1) })).body.meeting;
    const s = m.suggestions.find((x: any) => x.field_key === "gross_annual_income");
    await request(app).post(`/api/meetings/${m.id}/suggestions/${s.id}/decision`).set(auth("demo-alice")).send({ decision: "approve" });
    return { m, s };
  }
  const faults = (app: any, mode: string) => request(app).post("/api/dev/crm-faults").set(auth("demo-alice")).send({ mode });

  it("rate_limit_once is retried and synced", async () => {
    const { app, crm } = testApp();
    const { m } = await approved(app);
    await faults(app, "rate_limit_once");
    const r = await request(app).post(`/api/meetings/${m.id}/sync`).set(auth("demo-alice"));
    expect(r.body.results).toEqual([{ suggestion_id: expect.any(String), outcome: "synced", attempts: 2, error: null }]);
    expect(crm.writeCalls).toBe(2);
    expect((await crm.getRecord("firm_amber", REF))!.fields.gross_annual_income).toBe(88000);
  });

  it("server_error_always -> failed after 3 attempts, partially_synced, retry later succeeds", async () => {
    const { app } = testApp();
    const { m, s } = await approved(app);
    await faults(app, "server_error_always");
    const r = await request(app).post(`/api/meetings/${m.id}/sync`).set(auth("demo-alice"));
    expect(r.body.results[0]).toMatchObject({ outcome: "failed", attempts: 3 });
    expect(r.body.meeting.status).toBe("partially_synced");
    const sug = r.body.meeting.suggestions.find((x: any) => x.id === s.id);
    expect(sug).toMatchObject({ status: "failed", sync_attempts: 3, last_sync_error: expect.stringContaining("500") });
    const audit = (await request(app).get(`/api/meetings/${m.id}/audit`).set(auth("demo-alice"))).body.events;
    expect(audit.some((e: any) => e.action === "sync.failed")).toBe(true);
    await faults(app, "none");
    const r2 = await request(app).post(`/api/meetings/${m.id}/sync`).set(auth("demo-alice"));
    expect(r2.body.results[0]).toMatchObject({ outcome: "synced", attempts: 1 });
  });

  it("conflict_next -> conflict; re-approve refreshes version then syncs", async () => {
    const { app } = testApp();
    const { m, s } = await approved(app);
    await faults(app, "conflict_next");
    const r = await request(app).post(`/api/meetings/${m.id}/sync`).set(auth("demo-alice"));
    expect(r.body.results[0]).toMatchObject({ outcome: "conflict", attempts: 1 });
    const re = await request(app).post(`/api/meetings/${m.id}/suggestions/${s.id}/decision`).set(auth("demo-alice")).send({ decision: "approve" });
    expect(re.body.suggestion).toMatchObject({ status: "approved", current_value: 72001, crm_version_at_extraction: 2 });
    const r2 = await request(app).post(`/api/meetings/${m.id}/sync`).set(auth("demo-alice"));
    expect(r2.body.results[0]).toMatchObject({ outcome: "synced" });
  });
});
