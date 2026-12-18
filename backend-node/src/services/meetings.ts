// Use cases: create meeting + extract, list, get (Python: app/services/meetings.py).
import { createHash, randomUUID } from "node:crypto";
import { canDecide, canViewClient, type Principal } from "../auth";
import { forbidden, notFound } from "../errors";
import { validateProposal } from "../extraction/validate";
import type { Client, Meeting, MeetingSummary, Suggestion } from "../models";
import { auditValue, type Deps } from "./deps";

export const newId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

/** Load a client visible to the principal, or 404 (never 403: don't leak existence). */
export function getVisibleClient(deps: Deps, p: Principal, clientId: string): Client {
  const client = deps.repos.clients.get(p.firm_id, clientId);
  if (!client || !canViewClient(p, client)) throw notFound("Client");
  return client;
}

/** Load a meeting whose client is visible to the principal, or 404. */
export function getVisibleMeeting(deps: Deps, p: Principal, meetingId: string): { meeting: Meeting; client: Client } {
  const meeting = deps.repos.meetings.get(p.firm_id, meetingId);
  const client = meeting && deps.repos.clients.get(p.firm_id, meeting.client_id);
  if (!meeting || !client || !canViewClient(p, client)) throw notFound("Meeting");
  return { meeting, client };
}

export async function createMeeting(
  deps: Deps,
  p: Principal,
  input: { client_id: string; transcript: string },
): Promise<Meeting> {
  if (p.role !== "adviser") throw forbidden("Compliance users are read-only");
  const client = getVisibleClient(deps, p, input.client_id);
  if (!canDecide(p, client)) throw forbidden("Only the client's adviser can create meetings");

  const firmId = p.firm_id; // always from the principal, never the request
  const record = await deps.crm.getRecord(firmId, client.crm_ref);
  const currentValues = record?.fields ?? {};
  const fieldVersions = record?.field_versions ?? {};

  const meeting: Meeting = {
    id: newId("m"),
    firm_id: firmId,
    client_id: client.id,
    adviser_id: p.user_id,
    created_at: new Date().toISOString(),
    transcript: input.transcript,
    status: "extracting",
    extractor: deps.extractor.name,
    error: null,
    suggestions: [],
  };
  deps.repos.meetings.add(firmId, meeting);
  const transcriptSha256 = createHash("sha256").update(input.transcript, "utf8").digest("hex");
  deps.audit.append(firmId, {
    actor_id: p.user_id,
    action: "meeting.created",
    meeting_id: meeting.id,
    detail: {
      client_id: client.id,
      extractor: meeting.extractor,
      transcript_length: input.transcript.length,
      transcript_sha256: transcriptSha256,
    },
  });
  // Never log the transcript itself: length + hash only.
  deps.logger.info("meeting.created", {
    firm_id: firmId,
    meeting_id: meeting.id,
    transcript_length: input.transcript.length,
    transcript_sha256: transcriptSha256,
  });

  let raws;
  try {
    raws = await deps.extractor.extract(input.transcript, deps.fields, currentValues);
  } catch (err) {
    // Never fabricate suggestions on failure.
    const message = `Extraction failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500);
    meeting.status = "extraction_failed";
    meeting.error = message;
    meeting.suggestions = [];
    deps.repos.meetings.save(firmId, meeting);
    deps.audit.append(firmId, { actor_id: p.user_id, action: "extraction.failed", meeting_id: meeting.id, detail: { error: message } });
    deps.logger.warn("extraction.failed", { firm_id: firmId, meeting_id: meeting.id, error: message });
    return meeting;
  }

  const suggestions: Suggestion[] = [];
  let dropped = 0;
  for (const raw of raws) {
    const v = validateProposal(raw, deps.fieldsByKey, input.transcript, currentValues);
    if (v.dropped) {
      dropped++;
      deps.audit.append(firmId, {
        actor_id: p.user_id,
        action: "extraction.dropped",
        meeting_id: meeting.id,
        detail: { field_key: String(raw.field_key), reason: "unknown_field" },
      });
      continue;
    }
    suggestions.push({
      id: newId("s"),
      field_key: v.field.key,
      label: v.field.label,
      current_value: currentValues[v.field.key] ?? null,
      proposed_value: raw.proposed_value,
      evidence: raw.evidence,
      confidence: raw.confidence,
      crm_version_at_extraction: fieldVersions[v.field.key] ?? 0,
      issues: v.issues,
      status: "pending",
      final_value: null,
      decided_by: null,
      decided_at: null,
      reason: null,
      sync_attempts: 0,
      last_sync_error: null,
    });
  }
  meeting.suggestions = suggestions;
  meeting.status = "in_review";
  deps.repos.meetings.save(firmId, meeting);
  deps.audit.append(firmId, {
    actor_id: p.user_id,
    action: "extraction.completed",
    meeting_id: meeting.id,
    detail: {
      extractor: meeting.extractor,
      suggestion_count: suggestions.length,
      dropped_count: dropped,
      suggestions: suggestions.map((s) => ({
        suggestion_id: s.id,
        field_key: s.field_key,
        proposed_value: auditValue(deps, s.field_key, s.proposed_value),
        issues: s.issues.map((i) => i.code),
      })),
    },
  });
  return meeting;
}

export function listMeetings(deps: Deps, p: Principal, clientId?: string): MeetingSummary[] {
  if (clientId !== undefined) getVisibleClient(deps, p, clientId); // 404 if not visible
  const visible = deps.repos.meetings.list(p.firm_id).filter((m) => {
    if (clientId !== undefined && m.client_id !== clientId) return false;
    const client = deps.repos.clients.get(p.firm_id, m.client_id);
    return !!client && canViewClient(p, client);
  });
  // Newest first; repo returns insertion order, so reverse breaks created_at ties correctly.
  return visible
    .reverse()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .map((m) => ({ id: m.id, client_id: m.client_id, created_at: m.created_at, status: m.status, suggestion_count: m.suggestions.length }));
}

export function getMeeting(deps: Deps, p: Principal, meetingId: string): Meeting {
  return getVisibleMeeting(deps, p, meetingId).meeting;
}
