"""App factory: CORS, routers, request logging and error mapping to {"error": {code, message}}."""

from __future__ import annotations

import logging
import time
import uuid
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import dev_router, router
from app.config import Settings
from app.container import Container
from app.errors import AppError
from app.extraction.base import Extractor
from app.logging import log_event

_HTTP_CODES = {401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed"}


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def _validation_message(exc: RequestValidationError) -> str:
    parts = []
    for err in exc.errors()[:5]:
        loc = ".".join(str(x) for x in err.get("loc", ()) if x != "body")
        parts.append(f"{loc or 'body'}: {err.get('msg', 'invalid')}")
    return "; ".join(parts) or "Invalid request"


def create_app(settings: Optional[Settings] = None, extractor: Optional[Extractor] = None) -> FastAPI:
    settings = settings or Settings.from_env()
    # Our JSON request log (path only) replaces uvicorn's access log, which prints query
    # strings verbatim and could leak a token someone put in a URL.
    logging.getLogger("uvicorn.access").disabled = True
    app = FastAPI(title="MeetingFlow POC (Python)", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    app.state.container = Container(settings, extractor=extractor)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def request_log(request: Request, call_next):
        start = time.perf_counter()
        request_id = uuid.uuid4().hex[:12]
        response = await call_next(request)
        # Only method, path and status: never headers or bodies.
        log_event(
            "http.request", request_id=request_id, method=request.method, path=request.url.path,
            status=response.status_code, duration_ms=round((time.perf_counter() - start) * 1000, 1),
        )
        response.headers["X-Request-Id"] = request_id
        return response

    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError):
        return _error(exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        return _error(422, "validation_error", _validation_message(exc))

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        code = _HTTP_CODES.get(exc.status_code, "error")
        message = "Not found" if exc.status_code == 404 else str(exc.detail)
        return _error(exc.status_code, code, message)

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        log_event("http.unhandled", logging.ERROR, error_type=type(exc).__name__)
        return _error(500, "internal", "Internal server error")

    app.include_router(router)
    if settings.dev_endpoints_enabled:
        app.include_router(dev_router)
    return app


app = create_app()
