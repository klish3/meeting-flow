// HTTP plumbing: CORS, auth, request logging, error mapping (Python: app/api/deps.py + exception handlers).
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { principalFromHeader, type Principal } from "../auth";
import { AppError } from "../errors";
import type { Deps } from "../services/deps";

export function cors(origins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function requestLog(deps: Deps): RequestHandler {
  return (req, res, next) => {
    const start = performance.now();
    res.on("finish", () => {
      deps.logger.info("http.request", {
        method: req.method,
        path: req.originalUrl.split("?")[0], // path only: query strings could carry data
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - start),
        user_id: (res.locals.principal as Principal | undefined)?.user_id ?? null,
      });
    });
    next();
  };
}

/** Resolves the bearer token; 401 if missing/unknown. */
export function requireAuth(deps: Deps): RequestHandler {
  return (req, res, next) => {
    res.locals.principal = principalFromHeader(req.headers.authorization, deps.repos.users);
    next();
  };
}

export const principal = (res: Response): Principal => res.locals.principal as Principal;

export const notFoundRoute: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: "not_found", message: `Route ${req.method} ${req.path} not found` } });
};

export function errorHandler(deps: Deps): ErrorRequestHandler {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === "entity.parse.failed") {
      res.status(422).json({ error: { code: "validation_error", message: "Malformed JSON body" } });
      return;
    }
    if (e?.type === "entity.too.large") {
      res.status(422).json({ error: { code: "validation_error", message: "Request body too large" } });
      return;
    }
    if (e?.status && e.status >= 400 && e.status < 500) {
      res.status(422).json({ error: { code: "validation_error", message: "Invalid request body" } });
      return;
    }
    deps.logger.error("http.unhandled_error", { error: err instanceof Error ? err.message : String(err) });
    res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
  };
}
