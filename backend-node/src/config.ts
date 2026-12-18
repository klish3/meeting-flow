// Settings from environment variables (Python: app/config.py, pydantic-settings style).
// Shared data (field catalog, seed, transcripts) is loaded from ../shared at runtime.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FieldDef, Seed } from "./models";

const here = path.dirname(fileURLToPath(import.meta.url));

export type ExtractorName = "mock" | "claude";

export interface Config {
  port: number;
  appEnv: string;
  extractor: ExtractorName;
  sharedDir: string;
  corsOrigins: string[];
  syncMaxAttempts: number;
  syncBackoffMs: number;
  logLevel: "info" | "silent";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const extractor = (env.EXTRACTOR ?? "mock").toLowerCase();
  if (extractor !== "mock" && extractor !== "claude") {
    throw new Error(`EXTRACTOR must be "mock" or "claude", got "${extractor}"`);
  }
  return {
    port: Number(env.PORT ?? 8001),
    appEnv: env.APP_ENV ?? "development",
    extractor,
    sharedDir: path.resolve(env.SHARED_DIR ?? path.join(here, "..", "..", "shared")),
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    syncMaxAttempts: Number(env.SYNC_MAX_ATTEMPTS ?? 3),
    syncBackoffMs: Number(env.SYNC_BACKOFF_MS ?? 50),
    logLevel: env.LOG_LEVEL === "silent" || env.VITEST ? "silent" : "info",
  };
}

export function devEndpointsEnabled(config: Config): boolean {
  return config.appEnv !== "production";
}

export interface SharedData {
  fields: FieldDef[];
  seed: Seed;
}

export function loadShared(sharedDir: string): SharedData {
  const catalog = JSON.parse(readFileSync(path.join(sharedDir, "field-catalog.json"), "utf8")) as {
    fields: FieldDef[];
  };
  const seed = JSON.parse(readFileSync(path.join(sharedDir, "seed.json"), "utf8")) as Seed;
  return { fields: catalog.fields, seed };
}
