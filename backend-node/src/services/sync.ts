// Use case: push approved suggestions to the CRM (Python: app/services/sync.py). SPEC §4 step 5.
// - expected_version = crm_version_at_extraction (never overwrite blindly -> conflict)
// - idempotency_key = "<meeting_id>:<suggestion_id>" (retries never apply twice)
// - retryable errors (429/5xx) retried up to syncMaxAttempts with small exponential backoff
// - every outcome is in the response AND the audit log. Nothing fails silently.
import { canDecide, type Principal } from "../auth";
import { forbidden, invalidState } from "../errors";
import { CrmConflictError, CrmError } from "../crm/base";
import type { FieldValue, Meeting, MeetingStatus, SyncResult } from "../models";
import { auditValue, type Deps } from "./deps";
import { getVisibleMeeting } from "./meetings";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function meetingStatusAfterSync(meeting: Meeting): MeetingStatus {
  const live = meeting.suggestions.filter((s) => s.status !== "rejected");
  return live.every((s) => s.status === "synced") ? "synced" : "partially_synced";
}

export async function syncMeeting(deps: Deps, p: Principal, meetingId: string): Promise<{ meeting: Meeting; results: SyncResult[] }> {
  const { meeting, client } = getVisibleMeeting(deps, p, meetingId);
  if (!canDecide(p, client)) throw forbidden("Only the client's adviser can sync");
  if (meeting.status === "extraction_failed" || meeting.status === "extracting") {
    throw invalidState(`Cannot sync a meeting in status ${meeting.status}`);
  }
  const firmId = p.firm_id;
  const { syncMaxAttempts, syncBackoffMs } = deps.config;
  const results: SyncResult[] = [];

  for (const s of meeting.suggestions) {
    if (s.status !== "approved" && s.status !== "failed") continue;
    const idempotencyKey = `${meeting.id}:${s.id}`;
    let attempts = 0;
    let result: SyncResult | undefined;
    while (!result) {
      attempts++;
      try {
        await deps.crm.updateField(firmId, client.crm_ref, s.field_key, s.final_value as FieldValue, s.crm_version_at_extraction, idempotencyKey);
        s.status = "synced";
        s.last_sync_error = null;
        result = { suggestion_id: s.id, outcome: "synced", attempts, error: null };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof CrmConflictError) {
          s.status = "conflict";
          s.last_sync_error = message;
          result = { suggestion_id: s.id, outcome: "conflict", attempts, error: message };
        } else if (err instanceof CrmError && err.retryable && attempts < syncMaxAttempts) {
          deps.logger.warn("sync.retry", { firm_id: firmId, meeting_id: meeting.id, suggestion_id: s.id, attempt: attempts, error: message });
          await sleep(syncBackoffMs * 2 ** (attempts - 1));
        } else {
          s.status = "failed";
          s.last_sync_error = message;
          result = { suggestion_id: s.id, outcome: "failed", attempts, error: message };
        }
      }
    }
    s.sync_attempts += attempts;
    results.push(result);
    deps.audit.append(firmId, {
      actor_id: p.user_id,
      action: `sync.${result.outcome}`,
      meeting_id: meeting.id,
      suggestion_id: s.id,
      detail: {
        field_key: s.field_key,
        before: auditValue(deps, s.field_key, s.current_value),
        after: auditValue(deps, s.field_key, s.final_value),
        expected_version: s.crm_version_at_extraction,
        idempotency_key: idempotencyKey,
        attempts,
        ...(result.error ? { error: result.error } : {}),
      },
    });
  }

  meeting.status = meetingStatusAfterSync(meeting);
  deps.repos.meetings.save(firmId, meeting);
  deps.logger.info("sync.completed", {
    firm_id: firmId,
    meeting_id: meeting.id,
    status: meeting.status,
    outcomes: results.map((r) => r.outcome),
  });
  return { meeting, results };
}
