"""Application errors. The API layer maps these to {"error": {"code", "message"}}."""

from __future__ import annotations


class AppError(Exception):
    status = 500
    code = "internal"

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class Unauthorized(AppError):
    status, code = 401, "unauthorized"


class Forbidden(AppError):
    status, code = 403, "forbidden"


class NotFound(AppError):
    status, code = 404, "not_found"


class ValidationFailed(AppError):
    status, code = 422, "validation_error"


class BlockedByValidation(AppError):
    status, code = 409, "blocked_by_validation"


class InvalidState(AppError):
    status, code = 409, "invalid_state"
