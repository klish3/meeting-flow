// /api/meetings routes (Python: app/api/meetings.py). HTTP only; logic lives in services.
import { Router } from "express";
import { decide } from "../services/decisions";
import type { Deps } from "../services/deps";
import { createMeeting, getMeeting, listMeetings } from "../services/meetings";
import { meetingAudit } from "../services/audit";
import { syncMeeting } from "../services/sync";
import { forbidden } from "../errors";
import { getVisibleMeeting } from "../services/meetings";
import { CreateMeetingBody, DecisionBody, parseBody } from "./schemas";
import { principal, requireAuth } from "./middleware";

export function meetingsRouter(deps: Deps): Router {
  const r = Router();
  r.use(requireAuth(deps));

  r.post("/", async (req, res) => {
    const p = principal(res);
    if (p.role !== "adviser") throw forbidden("Compliance users are read-only");
    const body = parseBody(CreateMeetingBody, req.body);
    const meeting = await createMeeting(deps, p, body);
    res.status(201).json({ meeting });
  });

  r.get("/", (req, res) => {
    const clientId = typeof req.query.client_id === "string" ? req.query.client_id : undefined;
    res.json({ meetings: listMeetings(deps, principal(res), clientId) });
  });

  r.get("/:meeting_id", (req, res) => {
    res.json({ meeting: getMeeting(deps, principal(res), req.params.meeting_id) });
  });

  r.post("/:meeting_id/suggestions/:suggestion_id/decision", async (req, res) => {
    const p = principal(res);
    // Visibility (404) and role (403) are checked before the body (422).
    getVisibleMeeting(deps, p, req.params.meeting_id);
    if (p.role !== "adviser") throw forbidden("Compliance users are read-only");
    const body = parseBody(DecisionBody, req.body);
    const suggestion = await decide(deps, p, req.params.meeting_id, req.params.suggestion_id, body);
    res.json({ suggestion });
  });

  r.post("/:meeting_id/sync", async (req, res) => {
    res.json(await syncMeeting(deps, principal(res), req.params.meeting_id));
  });

  r.get("/:meeting_id/audit", (req, res) => {
    res.json({ events: meetingAudit(deps, principal(res), req.params.meeting_id) });
  });
  return r;
}
