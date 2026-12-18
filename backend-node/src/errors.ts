// Application errors (Python: app/errors.py). The API layer maps these to
// { "error": { "code", "message" } } with the HTTP status below.

export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "validation_error"
  | "blocked_by_validation"
  | "invalid_state";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 422,
  blocked_by_validation: 409,
  invalid_state: 409,
};

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

export const notFound = (what: string) => new AppError("not_found", `${what} not found`);
export const forbidden = (message = "Forbidden") => new AppError("forbidden", message);
export const unauthorized = (message = "Missing or invalid bearer token") => new AppError("unauthorized", message);
export const validationError = (message: string) => new AppError("validation_error", message);
export const invalidState = (message: string) => new AppError("invalid_state", message);
