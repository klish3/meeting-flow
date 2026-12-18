// Dev-only endpoints (Python: app/api/dev.py). Mounted only when APP_ENV != "production".
import { Router } from "express";
import type { MockCrm } from "../crm/mockCrm";
import type { FaultMode } from "../crm/base";
import type { Deps } from "../services/deps";
import { principal, requireAuth } from "./middleware";
import { CrmFaultsBody, parseBody } from "./schemas";

export function devRouter(deps: Deps, crm: MockCrm): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.post("/crm-faults", (req, res) => {
    const p = principal(res);
    const { mode } = parseBody(CrmFaultsBody, req.body);
    crm.setFaultMode(p.firm_id, mode as FaultMode); // scoped to the caller's firm
    deps.audit.append(p.firm_id, { actor_id: p.user_id, action: "dev.crm_faults", detail: { mode } });
    res.json({ mode });
  });
  r.post("/reset", (_req, res) => {
    deps.repos.reset();
    crm.reset();
    deps.logger.info("dev.reset", { by: principal(res).user_id });
    res.json({ ok: true });
  });
  return r;
}
