// Authentication + authorization policy (Python: app/auth.py). SPEC §2.
// Demo auth: bearer token looked up in seed users. In production the token lookup is replaced by
// the identity provider (OIDC / Xplan SSO); the policy functions below stay the same.
import type { Client, Role } from "./models";
import type { UserRepo } from "./repo/memory";
import { unauthorized } from "./errors";

export interface Principal {
  user_id: string;
  firm_id: string;
  role: Role;
  name: string;
}

export function parseBearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1] : null;
}

/** Resolve an Authorization header to a Principal, or throw 401. */
export function principalFromHeader(header: string | undefined, users: UserRepo): Principal {
  const token = parseBearer(header);
  const user = token ? users.getByToken(token) : undefined;
  if (!user) throw unauthorized();
  return { user_id: user.id, firm_id: user.firm_id, role: user.role, name: user.name };
}

/** Same firm, and either compliance (sees whole firm) or the client's own adviser. */
export function canViewClient(p: Principal, client: Client): boolean {
  if (client.firm_id !== p.firm_id) return false;
  return p.role === "compliance" || client.adviser_id === p.user_id;
}

/** Only the client's own adviser can create meetings, decide or sync. Compliance is read-only. */
export function canDecide(p: Principal, client: Client): boolean {
  return client.firm_id === p.firm_id && p.role === "adviser" && client.adviser_id === p.user_id;
}

export function canViewFirmAudit(p: Principal): boolean {
  return p.role === "compliance";
}
