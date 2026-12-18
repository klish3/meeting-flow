// App factory + listen (Python: app/main.py).
import express, { type Express } from "express";
import { pathToFileURL } from "node:url";
import { auditRouter } from "./api/audit";
import { clientsRouter } from "./api/clients";
import { devRouter } from "./api/dev";
import { healthRouter } from "./api/health";
import { meetingsRouter } from "./api/meetings";
import { cors, errorHandler, notFoundRoute, requestLog } from "./api/middleware";
import { AuditLog } from "./audit";
import { devEndpointsEnabled, loadConfig, loadShared, type Config } from "./config";
import { MockCrm } from "./crm/mockCrm";
import type { Extractor } from "./extraction/base";
import { ClaudeExtractor } from "./extraction/claude";
import { MockExtractor } from "./extraction/mock";
import { createLogger, type Logger } from "./logging";
import { Repos } from "./repo/memory";
import type { Deps } from "./services/deps";

export interface AppOverrides {
  config?: Partial<Config>;
  extractor?: Extractor;
  logger?: Logger;
}

export interface AppHandle {
  app: Express;
  deps: Deps;
  crm: MockCrm;
}

export function createApp(overrides: AppOverrides = {}): AppHandle {
  const config: Config = { ...loadConfig(), ...overrides.config };
  const { fields, seed } = loadShared(config.sharedDir);
  const sensitive = new Set(fields.filter((f) => f.sensitive).map((f) => f.key));
  const repos = new Repos(seed);
  const crm = new MockCrm(seed, fields);
  const extractor: Extractor =
    overrides.extractor ?? (config.extractor === "claude" ? new ClaudeExtractor() : new MockExtractor());
  const deps: Deps = {
    config,
    fields,
    fieldsByKey: new Map(fields.map((f) => [f.key, f])),
    repos,
    audit: new AuditLog(repos.audit),
    crm,
    extractor,
    logger: overrides.logger ?? createLogger({ level: config.logLevel, sensitiveFields: sensitive }),
  };

  const app = express();
  app.disable("x-powered-by");
  app.use(cors(config.corsOrigins));
  app.use(requestLog(deps));
  // 50k-char transcript can be ~300 KB once JSON-escaped; the char limit itself is enforced by zod.
  app.use(express.json({ limit: "1mb" }));

  const api = express.Router();
  api.use(healthRouter(deps));
  api.use("/clients", clientsRouter(deps));
  api.use("/meetings", meetingsRouter(deps));
  api.use("/audit", auditRouter(deps));
  if (devEndpointsEnabled(config)) api.use("/dev", devRouter(deps, crm));
  app.use("/api", api);

  app.use(notFoundRoute);
  app.use(errorHandler(deps));
  return { app, deps, crm };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { app, deps } = createApp();
  app.listen(deps.config.port, () => {
    deps.logger.info("server.started", {
      port: deps.config.port,
      app_env: deps.config.appEnv,
      extractor: deps.extractor.name,
      shared_dir: deps.config.sharedDir,
    });
  });
}
