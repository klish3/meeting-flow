// GET /api/audit — compliance only (Python: app/api/audit.py).
import { Router } from "express";
import { firmAudit } from "../services/audit";
import type { Deps } from "../services/deps";
import { principal, requireAuth } from "./middleware";

export function auditRouter(deps: Deps): Router {
  const r = Router();
  r.get("/", requireAuth(deps), (_req, res) => {
    res.json(firmAudit(deps, principal(res)));
  });
  return r;
}
