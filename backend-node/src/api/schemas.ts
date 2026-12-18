// Request body schemas. zod plays the role Pydantic request models play in the Python version
// (app/api/schemas.py): parse at the edge, 422 validation_error on failure.
import { z } from "zod";
import { FAULT_MODES } from "../crm/base";
import { validationError } from "../errors";

export const MAX_TRANSCRIPT_CHARS = 50_000;

export const CreateMeetingBody = z.object({
  client_id: z.string().min(1),
  transcript: z.string().min(1).max(MAX_TRANSCRIPT_CHARS),
});

export const DecisionBody = z.object({
  decision: z.enum(["approve", "reject", "edit"]),
  value: z.unknown().optional(),
  reason: z.string().max(2000).optional(),
});

export const CrmFaultsBody = z.object({
  mode: z.enum(FAULT_MODES as [string, ...string[]]),
});

/** Parse or throw 422 validation_error with a readable message. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body ?? undefined);
  if (r.success) return r.data;
  const message = r.error.issues
    .map((i) => `${i.path.length ? i.path.join(".") : "body"}: ${i.message}`)
    .join("; ");
  throw validationError(message);
}
