// End-to-end flow over HTTP with supertest.
import { describe, expect, it } from "vitest";
import request from "supertest";
import { verifyChain } from "../src/audit";
import { auth, T1, T2, testApp, transcript } from "./helpers";

const alice = auth("demo-alice");

describe("API end-to-end", () => {
  it("health, me, fields, clients", async () => {
    const { app } = testApp();
    expect((await request(app).get("/api/health")).body).toEqual({ status: "ok", backend: "node", extractor: "mock" });
    expect((await request(app).get("/api/me").set(alice)).body).toEqual({
      id: "u_alice", name: "Alice Hart", role: "adviser", firm: { id: "firm_amber", name: "Amberfield Wealth (demo)" },
    });
    expect((await request(app).get("/api/fields").set(alice)).body.fields).toHaveLength(19);
    expect((await request(app).get("/api/clients").set(alice)).body.clients.map((c: any) => c.id)).toEqual(["c_sarah", "c_james"]);
    const c = (await request(app).get("/api/clients/c_sarah").set(alice)).body;
    expect(c.crm).toMatchObject({ crm_ref: "XP-10021", fields: { occupation: "Head of Operations" }, field_versions: { occupation: 1 } });
  });

  it("create -> decide -> sync -> audit (chain valid)", async () => {
    const { app } = testApp();
    const created = await request(app).post("/api/meetings").set(alice).send({ client_id: "c_sarah", transcript: transcript(T1) });
    expect(created.status).toBe(201);
    const m = created.body.meeting;
    expect(m).toMatchObject({ status: "in_review", extractor: "mock", client_id: "c_sarah", adviser_id: "u_alice", error: null });
    expect(m.suggestions).toHaveLength(9);
    const byKey = (k: string) => m.suggestions.find((s: any) => s.field_key === k);

    const decide = (id: string, body: object) => request(app).post(`/api/meetings/${m.id}/suggestions/${id}/decision`).set(alice).send(body);
    expect((await decide(byKey("gross_annual_income").id, { decision: "approve" })).body.suggestion).toMatchObject({
      status: "approved", final_value: 88000, decided_by: "u_alice",
    });
    expect((await decide(byKey("occupation").id, { decision: "edit", value: "Director of Ops" })).body.suggestion.final_value).toBe("Director of Ops");
    const badEdit = await decide(byKey("target_retirement_age").id, { decision: "edit", value: 200 });
    expect(badEdit.status).toBe(422);
    expect(badEdit.body.error.code).toBe("validation_error");
    expect((await decide(byKey("target_retirement_age").id, { decision: "edit" })).status).toBe(422);
    expect((await decide(byKey("attitude_to_risk").id, { decision: "reject", reason: "no change" })).body.suggestion.status).toBe("rejected");
    expect((await decide(byKey("health_notes").id, { decision: "approve" })).status).toBe(200);
    expect((await decide("s_nope", { decision: "approve" })).status).toBe(404);

    const list = (await request(app).get("/api/meetings?client_id=c_sarah").set(alice)).body.meetings;
    expect(list).toEqual([{ id: m.id, client_id: "c_sarah", created_at: m.created_at, status: "in_review", suggestion_count: 9 }]);

    const synced = await request(app).post(`/api/meetings/${m.id}/sync`).set(alice);
    expect(synced.status).toBe(200);
    expect(synced.body.results).toHaveLength(3);
    expect(synced.body.results.every((r: any) => r.outcome === "synced" && r.attempts === 1)).toBe(true);
    expect(synced.body.meeting.status).toBe("partially_synced"); // others still pending

    // Synced suggestions are final.
    const again = await decide(byKey("gross_annual_income").id, { decision: "reject" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("invalid_state");

    const crm = (await request(app).get("/api/clients/c_sarah").set(alice)).body.crm;
    expect(crm.fields.gross_annual_income).toBe(88000);
    expect(crm.field_versions.gross_annual_income).toBe(2);
    expect(crm.fields.occupation).toBe("Director of Ops");

    // Reject the rest -> meeting synced.
    for (const s of m.suggestions) {
      if (!["gross_annual_income", "occupation", "health_notes", "attitude_to_risk"].includes(s.field_key)) await decide(s.id, { decision: "reject" });
    }
    expect((await request(app).post(`/api/meetings/${m.id}/sync`).set(alice)).body.meeting.status).toBe("synced");

    const carol = auth("demo-carol");
    const audit = (await request(app).get("/api/audit").set(carol)).body;
    expect(audit.chain_valid).toBe(true);
    expect(verifyChain(audit.events)).toBe(true);
    const actions = audit.events.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["meeting.created", "extraction.completed", "suggestion.approved", "suggestion.edited", "suggestion.rejected", "sync.synced"]));
    // Sensitive values never appear in the audit log.
    const healthEvents = audit.events.filter((e: any) => e.detail.field_key === "health_notes");
    expect(healthEvents.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit.events)).not.toContain("diabetes");
    expect(healthEvents.every((e: any) => e.detail.after === "[redacted]")).toBe(true);
  });

  it("blocked suggestion cannot be approved as-is but can be edited", async () => {
    const { app } = testApp();
    const m = (await request(app).post("/api/meetings").set(alice).send({ client_id: "c_james", transcript: transcript(T2) })).body.meeting;
    const atr = m.suggestions.find((s: any) => s.field_key === "attitude_to_risk");
    const r = await request(app).post(`/api/meetings/${m.id}/suggestions/${atr.id}/decision`).set(alice).send({ decision: "approve" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("blocked_by_validation");
    const e = await request(app).post(`/api/meetings/${m.id}/suggestions/${atr.id}/decision`).set(alice).send({ decision: "edit", value: "Balanced" });
    expect(e.body.suggestion).toMatchObject({ status: "approved", final_value: "Balanced" });
  });

  it("error shapes: 422 bad body / malformed JSON / too long, 404 unknown route", async () => {
    const { app } = testApp();
    const bad = await request(app).post("/api/meetings").set(alice).send({ client_id: "c_sarah" });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("validation_error");
    const malformed = await request(app).post("/api/meetings").set(alice).set("Content-Type", "application/json").send('{"client_id": ');
    expect(malformed.status).toBe(422);
    expect(malformed.body).toEqual({ error: { code: "validation_error", message: expect.any(String) } });
    const long = await request(app).post("/api/meetings").set(alice).send({ client_id: "c_sarah", transcript: "x".repeat(50_001) });
    expect(long.status).toBe(422);
    const ok = await request(app).post("/api/meetings").set(alice).send({ client_id: "c_sarah", transcript: "x".repeat(50_000) });
    expect(ok.status).toBe(201);
    const nf = await request(app).get("/api/nope");
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe("not_found");
    const badMode = await request(app).post("/api/dev/crm-faults").set(alice).send({ mode: "chaos" });
    expect(badMode.status).toBe(422);
  });

  it("dev endpoints: reset restores seed; disabled in production", async () => {
    const { app } = testApp();
    await request(app).post("/api/meetings").set(alice).send({ client_id: "c_sarah", transcript: transcript(T1) });
    expect((await request(app).post("/api/dev/reset").set(alice)).body).toEqual({ ok: true });
    expect((await request(app).get("/api/meetings").set(alice)).body.meetings).toEqual([]);
    const prod = testApp({ config: { appEnv: "production" } }).app;
    expect((await request(prod).post("/api/dev/reset").set(alice)).status).toBe(404);
    expect((await request(prod).post("/api/dev/crm-faults").set(alice).send({ mode: "none" })).status).toBe(404);
  });

  it("CORS preflight from the front end origin", async () => {
    const { app } = testApp();
    const r = await request(app).options("/api/meetings").set("Origin", "http://localhost:5173").set("Access-Control-Request-Method", "POST");
    expect(r.status).toBe(204);
    expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(r.headers["access-control-allow-headers"]).toContain("Authorization");
  });
});

describe("issues track the value being written", () => {
  it("edit clears block issues; approve afterwards re-validates the AI proposal and is still blocked", async () => {
    const { app } = testApp();
    const m = (await request(app).post("/api/meetings").set(alice).send({ client_id: "c_james", transcript: transcript(T2) })).body.meeting;
    const atr = m.suggestions.find((s: any) => s.field_key === "attitude_to_risk");
    const url = `/api/meetings/${m.id}/suggestions/${atr.id}/decision`;
    const e = await request(app).post(url).set(alice).send({ decision: "edit", value: "Balanced" });
    expect(e.body.suggestion.issues.filter((i: any) => i.severity === "block")).toEqual([]);
    const a = await request(app).post(url).set(alice).send({ decision: "approve" });
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe("blocked_by_validation");
  });
});
