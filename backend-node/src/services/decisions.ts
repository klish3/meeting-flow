// Use case: adviser decides on one suggestion (Python: app/services/decisions.py). SPEC §4 step 4.
import type { Principal } from "../auth";
import { canDecide } from "../auth";
import { AppError, forbidden, invalidState, notFound, validationError } from "../errors";
import { hasBlock, validateEdit, validateProposal } from "../extraction/validate";
import type { Issue, Suggestion } from "../models";
import { auditValue, type Deps } from "./deps";
import { getVisibleMeeting } from "./meetings";

export interface DecisionInput {
  decision: "approve" | "reject" | "edit";
  value?: unknown;
  reason?: string;
}

export async function decide(
  deps: Deps,
  p: Principal,
  meetingId: string,
  suggestionId: string,
  input: DecisionInput,
): Promise<Suggestion> {
  const { meeting, client } = getVisibleMeeting(deps, p, meetingId); // 404 first
  const suggestion = meeting.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw notFound("Suggestion");
  if (!canDecide(p, client)) throw forbidden("Only the client's adviser can decide suggestions");
  if (suggestion.status === "synced") throw invalidState("Suggestion is already synced to the CRM");

  const firmId = p.firm_id;
  const field = deps.fieldsByKey.get(suggestion.field_key)!;
  const before = suggestion.current_value;

  // `issues` always describe the value that would be written:
  //  - approve: re-validate the AI proposal from scratch (so approving after an earlier edit can't
  //    smuggle a blocked proposal through);
  //  - edit: validate the adviser's value (type checks; no evidence check, SPEC §6) plus warnings.
  let issues: Issue[] | undefined;
  if (input.decision === "edit") {
    if (input.value === undefined) throw validationError("edit requires a value");
    const typeIssues = validateEdit(field, input.value);
    if (hasBlock(typeIssues)) throw validationError(typeIssues.map((i) => `${i.code}: ${i.message}`).join("; "));
    issues = [
      ...typeIssues,
      ...(input.value === suggestion.current_value
        ? [{ code: "no_change", severity: "warn", message: "Value equals the current CRM value" } as Issue]
        : []),
      ...(field.sensitive ? [{ code: "sensitive_field", severity: "warn", message: "Special-category data: handle with care" } as Issue] : []),
    ];
  } else if (input.decision === "approve") {
    const v = validateProposal(
      { field_key: suggestion.field_key, proposed_value: suggestion.proposed_value, evidence: suggestion.evidence, confidence: suggestion.confidence },
      deps.fieldsByKey,
      meeting.transcript,
      { [suggestion.field_key]: suggestion.current_value },
    );
    issues = v.dropped ? [] : v.issues;
    if (hasBlock(issues)) {
      throw new AppError("blocked_by_validation", "Suggestion has blocking validation issues; edit or reject it");
    }
  }

  // Re-approving a conflict: refresh current value + version from the CRM before approving.
  if (input.decision !== "reject" && suggestion.status === "conflict") {
    const record = await deps.crm.getRecord(firmId, client.crm_ref);
    suggestion.current_value = record?.fields[suggestion.field_key] ?? null;
    suggestion.crm_version_at_extraction = record?.field_versions[suggestion.field_key] ?? 0;
  }

  const now = new Date().toISOString();
  suggestion.decided_by = p.user_id;
  suggestion.decided_at = now;
  suggestion.last_sync_error = null;
  if (input.decision === "reject") {
    suggestion.status = "rejected";
    suggestion.final_value = null;
    suggestion.reason = input.reason ?? null;
  } else {
    suggestion.status = "approved";
    if (issues) suggestion.issues = issues;
    suggestion.final_value = input.decision === "edit" ? input.value : suggestion.proposed_value;
    suggestion.reason = input.reason ?? null;
  }
  deps.repos.meetings.save(firmId, meeting);

  const action = { approve: "suggestion.approved", edit: "suggestion.edited", reject: "suggestion.rejected" }[input.decision];
  deps.audit.append(firmId, {
    actor_id: p.user_id,
    action,
    meeting_id: meeting.id,
    suggestion_id: suggestion.id,
    detail: {
      field_key: suggestion.field_key,
      before: auditValue(deps, suggestion.field_key, before),
      after: input.decision === "reject" ? null : auditValue(deps, suggestion.field_key, suggestion.final_value),
      ...(input.decision === "edit" ? { proposed: auditValue(deps, suggestion.field_key, suggestion.proposed_value) } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    },
  });
  return suggestion;
}
