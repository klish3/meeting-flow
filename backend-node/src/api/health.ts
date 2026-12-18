// GET /api/health, /api/me, /api/fields (Python: app/api/health.py).
import { Router } from "express";
import type { Deps } from "../services/deps";
import { principal, requireAuth } from "./middleware";

export function healthRouter(deps: Deps): Router {
  const r = Router();
  r.get("/health", (_req, res) => {
    res.json({ status: "ok", backend: "node", extractor: deps.extractor.name });
  });
  r.get("/me", requireAuth(deps), (_req, res) => {
    const p = principal(res);
    const firm = deps.repos.firms.get(p.firm_id)!;
    res.json({ id: p.user_id, name: p.name, role: p.role, firm: { id: firm.id, name: firm.name } });
  });
  r.get("/fields", requireAuth(deps), (_req, res) => {
    res.json({ fields: deps.fields });
  });
  return r;
}
