// GET /api/clients, /api/clients/:client_id (Python: app/api/clients.py).
import { Router } from "express";
import { canViewClient } from "../auth";
import type { Deps } from "../services/deps";
import { getVisibleClient } from "../services/meetings";
import { principal, requireAuth } from "./middleware";

const clientOut = (c: { id: string; name: string; adviser_id: string; crm_ref: string }) => ({
  id: c.id,
  name: c.name,
  adviser_id: c.adviser_id,
  crm_ref: c.crm_ref,
});

export function clientsRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));
  r.get("/", (_req, res) => {
    const p = principal(res);
    const clients = deps.repos.clients.list(p.firm_id).filter((c) => canViewClient(p, c));
    res.json({ clients: clients.map(clientOut) });
  });
  r.get("/:client_id", async (req, res) => {
    const p = principal(res);
    const client = getVisibleClient(deps, p, req.params.client_id);
    const record = await deps.crm.getRecord(p.firm_id, client.crm_ref);
    res.json({
      client: clientOut(client),
      crm: { crm_ref: client.crm_ref, fields: record?.fields ?? {}, field_versions: record?.field_versions ?? {} },
    });
  });
  return r;
}
