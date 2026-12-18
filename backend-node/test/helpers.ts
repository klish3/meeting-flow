import { readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, loadShared } from "../src/config";
import { createApp, type AppOverrides } from "../src/main";

export const config = loadConfig();
export const shared = loadShared(config.sharedDir);
export const fields = shared.fields;
export const fieldsByKey = new Map(fields.map((f) => [f.key, f]));
export const transcript = (name: string) => readFileSync(path.join(config.sharedDir, "transcripts", name), "utf8");
export const T1 = "01-annual-review-sarah.txt";
export const T2 = "02-review-with-injection.txt";
export const T3 = "03-short-north.txt";

export function testApp(overrides: AppOverrides = {}) {
  return createApp({ ...overrides, config: { syncBackoffMs: 0, logLevel: "silent", ...overrides.config } });
}
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
