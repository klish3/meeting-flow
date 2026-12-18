// Use cases: read audit trails (Python: app/services/audit.py).
import { verifyChain } from "../audit";
import { canViewFirmAudit, type Principal } from "../auth";
import { forbidden } from "../errors";
import type { AuditEvent } from "../models";
import type { Deps } from "./deps";
import { getVisibleMeeting } from "./meetings";

export function meetingAudit(deps: Deps, p: Principal, meetingId: string): AuditEvent[] {
  getVisibleMeeting(deps, p, meetingId); // 404 if not visible
  return deps.repos.audit.listForMeeting(p.firm_id, meetingId);
}

export function firmAudit(deps: Deps, p: Principal): { events: AuditEvent[]; chain_valid: boolean } {
  if (!canViewFirmAudit(p)) throw forbidden("Firm audit log is compliance-only");
  const events = deps.repos.audit.list(p.firm_id);
  return { events, chain_valid: verifyChain(events) };
}
