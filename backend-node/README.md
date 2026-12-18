# MeetingFlow POC — Node/TypeScript back end

Same HTTP contract as `backend-python/` (see `../SPEC.md`), in TypeScript + Express 5 + zod.
It exists so the two can be read side by side, so module names and layering mirror the Python app.

## Run

```sh
npm install
npm start            # http://localhost:8001  (PORT overrides)
npm run dev          # same, with file watching
```

Environment:

| Var | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8001` | listen port |
| `EXTRACTOR` | `mock` | `mock` or `claude` |
| `APP_ENV` | `development` | `production` disables `/api/dev/*` |
| `SHARED_DIR` | `../shared` | field catalog, seed, transcripts |
| `CORS_ORIGINS` | `http://localhost:5173` | comma-separated |
| `SYNC_MAX_ATTEMPTS` / `SYNC_BACKOFF_MS` | `3` / `50` | CRM retry policy (exponential backoff) |
| `LOG_LEVEL` | `info` | `silent` to mute logs |

Quick check:

```sh
curl localhost:8001/api/health
curl -H 'Authorization: Bearer demo-alice' localhost:8001/api/clients
```

## Test

```sh
npm test             # vitest: unit + supertest end-to-end (no network)
npm run typecheck    # tsc --noEmit
# black-box contract suite, with the server running:
BASE_URL=http://localhost:8001 npm test --prefix ../contract-tests
```

## Switching to Claude

```sh
ant auth login               # or: export ANTHROPIC_API_KEY=...
EXTRACTOR=claude npm start
```

`src/extraction/claude.ts` uses the official `@anthropic-ai/sdk`: `messages.parse` with
`zodOutputFormat` (structured outputs), model `claude-opus-5-5`, `thinking: {type: "adaptive"}`,
`output_config.effort: "medium"`. The transcript is passed as untrusted data inside `<transcript>`
tags. A `refusal` or `max_tokens` stop reason, or any API error, throws, and the meeting becomes
`extraction_failed`. The client is built lazily, so the mock path and the tests never need
credentials. Claude's output goes through the same validation as the mock's.

## Module map (TS ↔ Python)

| Node (`src/…`) | Python (`backend-python/app/…`) | Role |
| --- | --- | --- |
| `main.ts` | `main.py` | app factory + listen, CORS, error mapping |
| `config.ts` | `config.py` | env settings, loads `../shared` |
| `models.ts` | `domain.py` | domain types (Pydantic models in Python) |
| `errors.ts` | `errors.py` | app errors → `{error:{code,message}}` |
| `auth.ts` | `auth.py` | `Principal`, token lookup, policy functions |
| `api/schemas.ts` | request models at the top of `api/routes.py` | request bodies: zod here, Pydantic there |
| `api/middleware.ts` | `api/deps.py` + handlers in `main.py` | auth dependency, request log, CORS, errors |
| `api/health.ts`, `api/clients.ts`, `api/meetings.ts`, `api/audit.ts`, `api/dev.ts` | `api/routes.py` (one router + `dev_router`) | HTTP routes |
| `services/deps.ts` | `container.py` + `services/access.py` | dependency bundle; visible-client/meeting loaders |
| `services/meetings.ts` | `services/meetings.py` (+ `services/clients.py`) | create + extract, list, get |
| `services/decisions.ts` | `services/decisions.py` | approve / edit / reject |
| `services/sync.ts` | `services/sync.py` | CRM push with versions, idempotency, retries |
| `services/audit.ts` | `services/audit_reading.py` | read audit, `chain_valid` |
| `extraction/base.ts` | `extraction/base.py` | `Extractor` interface, `RawProposal` |
| `extraction/mock.ts` | `extraction/mock.py` | SPEC Appendix A rules |
| `extraction/claude.ts` | `extraction/claude.py` | Anthropic SDK extractor |
| `extraction/validate.ts` | `extraction/validate.py` | SPEC §6 checks |
| `crm/base.ts` | `crm/base.py` | `CrmAdapter` interface + error types |
| `crm/mockCrm.ts` | `crm/mock_crm.py` | per-field versions, idempotency, fault modes |
| `repo/memory.ts` | `repo/memory.py` | in-memory repos; `firmId` is always the first arg |
| `audit.ts` | `audit.py` | hash chain; canonical JSON per SPEC §8 (`ensure_ascii=False`) |
| `logging.ts` | `logging.py` | JSON logger + `redact()` |

## Notes and non-goals

- Optional fields are serialised as `null` (Pydantic-style), never omitted. The audit hash is computed over exactly the event object the API returns (minus `hash`).
- An `edit` replaces the suggestion's `issues` with the issues of the adviser's value. An `approve` re-validates the AI's original proposal, so a blocked proposal stays blocked even after an earlier edit.
- Non-goals (SPEC §9): real audio/transcription, real CRM APIs, real SSO, persistence (in memory; a MongoDB repo would sit behind the same interface), background queue (sync is synchronous; production would use an outbox + worker), multi-region, PII retention policies.
