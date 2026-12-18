import { describe, expect, it } from "vitest";
import request from "supertest";
import { canDecide, canViewClient, canViewFirmAudit, type Principal } from "../src/auth";
import { auth, shared, T1, testApp, transcript } from "./helpers";

const P = (token: string): Principal => {
  const u = shared.seed.users.find((x) => x.token === token)!;
  return { user_id: u.id, firm_id: u.firm_id, role: u.role, name: u.name };
};
const client = (id: string) => shared.seed.clients.find((c) => c.id === id)!;

describe("policy functions", () => {
  it("canViewClient", () => {
    expect(canViewClient(P("demo-alice"), client("c_sarah"))).toBe(true);
    expect(canViewClient(P("demo-bob"), client("c_sarah"))).toBe(false); // other adviser
    expect(canViewClient(P("demo-carol"), client("c_priya"))).toBe(true); // compliance: whole firm
    expect(canViewClient(P("demo-dan"), client("c_sarah"))).toBe(false); // cross-firm
    expect(canViewClient(P("demo-carol"), client("c_tom"))).toBe(false); // compliance, other firm
  });
  it("canDecide / canViewFirmAudit", () => {
    expect(canDecide(P("demo-alice"), client("c_sarah"))).toBe(true);
    expect(canDecide(P("demo-carol"), client("c_sarah"))).toBe(false);
    expect(canDecide(P("demo-bob"), client("c_sarah"))).toBe(false);
    expect(canViewFirmAudit(P("demo-carol"))).toBe(true);
    expect(canViewFirmAudit(P("demo-alice"))).toBe(false);
  });
});

describe("policy over HTTP", () => {
  async function setup() {
    const { app } = testApp();
    const r = await request(app).post("/api/meetings").set(auth("demo-alice")).send({ client_id: "c_sarah", transcript: transcript(T1) });
    const m = r.body.meeting;
    return { app, m, s: m.suggestions[0] };
  }

  it("401 without or with unknown token", async () => {
    const { app } = testApp();
    expect((await request(app).get("/api/me")).body).toEqual({ error: { code: "unauthorized", message: expect.any(String) } });
    expect((await request(app).get("/api/me").set(auth("nope"))).status).toBe(401);
  });

  it("cross-firm access is 404 on every id-taking endpoint", async () => {
    const { app, m, s } = await setup();
    const dan = auth("demo-dan");
    const calls = [
      request(app).get("/api/clients/c_sarah").set(dan),
      request(app).get(`/api/meetings?client_id=c_sarah`).set(dan),
      request(app).get(`/api/meetings/${m.id}`).set(dan),
      request(app).get(`/api/meetings/${m.id}/audit`).set(dan),
      request(app).post(`/api/meetings/${m.id}/suggestions/${s.id}/decision`).set(dan).send({ decision: "approve" }),
      request(app).post(`/api/meetings/${m.id}/sync`).set(dan),
      request(app).post("/api/meetings").set(dan).send({ client_id: "c_sarah", transcript: "x" }),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe("not_found");
    }
    expect((await request(app).get("/api/meetings").set(dan)).body.meetings).toEqual([]);
  });

  it("other adviser in the same firm gets 404", async () => {
    const { app, m, s } = await setup();
    const bob = auth("demo-bob");
    expect((await request(app).get(`/api/meetings/${m.id}`).set(bob)).status).toBe(404);
    expect((await request(app).get("/api/clients/c_sarah").set(bob)).status).toBe(404);
    expect((await request(app).post(`/api/meetings/${m.id}/suggestions/${s.id}/decision`).set(bob).send({ decision: "approve" })).status).toBe(404);
    expect((await request(app).get("/api/clients").set(bob)).body.clients.map((c: any) => c.id)).toEqual(["c_priya"]);
  });

  it("compliance can read but writes are 403", async () => {
    const { app, m, s } = await setup();
    const carol = auth("demo-carol");
    expect((await request(app).get(`/api/meetings/${m.id}`).set(carol)).status).toBe(200);
    const writes = await Promise.all([
      request(app).post("/api/meetings").set(carol).send({ client_id: "c_sarah", transcript: "x" }),
      request(app).post(`/api/meetings/${m.id}/suggestions/${s.id}/decision`).set(carol).send({ decision: "approve" }),
      request(app).post(`/api/meetings/${m.id}/sync`).set(carol),
    ]);
    for (const r of writes) expect(r.body.error.code).toBe("forbidden");
    expect((await request(app).get("/api/audit").set(auth("demo-alice"))).status).toBe(403);
    expect((await request(app).get("/api/audit").set(carol)).status).toBe(200);
  });
});
