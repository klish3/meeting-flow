# MeetingFlow POC: Python back end

FastAPI + Pydantic v2 implementation of the contract in [`../SPEC.md`](../SPEC.md). Port 8000.
The Node back end (`../backend-node`) uses the same module names, so the two can be read side by side.

## Run

```bash
make setup                                   # once: creates .venv with Python 3.12, installs requirements-dev.txt
.venv/bin/uvicorn app.main:app --port 8000   # or: make run
curl localhost:8000/api/health
```

Demo tokens (from `../shared/seed.json`): `demo-alice`, `demo-bob` (advisers, Amberfield),
`demo-carol` (compliance, Amberfield), `demo-dan` (adviser, Northgate).
Interactive API docs: http://localhost:8000/api/docs

Environment variables:

| Var | Default | Notes |
| --- | --- | --- |
| `APP_ENV` | `development` | `production` removes `/api/dev/*` (they return 404) |
| `EXTRACTOR` | `mock` | `mock` or `claude` |
| `PORT` | `8000` | used by `make run` |
| `CORS_ORIGINS` | `http://localhost:5173` | comma-separated |
| `SHARED_DIR` | `../shared` (relative to the package) | field catalog, seed, transcripts |
| `SYNC_BACKOFF_MS` / `SYNC_MAX_ATTEMPTS` | `50` / `3` | CRM retry policy |

## Test

```bash
make test                     # .venv/bin/python -m pytest  (no network calls)
make contract                 # with the server running: black-box suite in ../contract-tests
```

Unit tests cover each validation issue code, the mock extractor on the three demo
transcripts (Appendix A), log redaction, audit-chain tamper detection, tenancy and role policy,
mock CRM faults (conflict, idempotency, `rate_limit_once` retried, `server_error_always` then failed),
the Claude extractor with an injected fake client, and an end-to-end flow through the HTTP API.

## Using Claude for extraction

```bash
ant auth login                # or: export ANTHROPIC_API_KEY=...
EXTRACTOR=claude .venv/bin/uvicorn app.main:app --port 8000
```

It uses model `claude-opus-5-5` with adaptive thinking, `effort: medium` and structured outputs
(a JSON schema whose `field_key` is an enum of the catalog keys). The system prompt treats the transcript
as untrusted data, and the transcript goes inside `<transcript>` tags. A `refusal` or `max_tokens` stop
reason, an API error, or output that doesn't match the schema raises an error, and the meeting becomes
`extraction_failed` (no suggestions are invented). Claude's output then goes through the same validation
as the mock's. The client is created lazily, so the mock path and the tests never need credentials.
Transcripts and credentials are never logged.

## Where to look

| Path | What |
| --- | --- |
| `app/main.py` | App factory: CORS, routers, JSON request log, error mapping to `{"error":{code,message}}` |
| `app/api/routes.py`, `app/api/deps.py` | HTTP routes and request models; `get_principal` dependency |
| `app/auth.py` | `Principal`, token lookup, policy: `can_view_client`, `can_view_meeting`, `can_decide`, `can_view_firm_audit` |
| `app/services/` | Use cases: `meetings` (create + extract + validate), `decisions`, `sync` (retries, idempotency, conflicts), `audit_reading`, `clients`, `access` (load-and-check helpers, 404 on not visible) |
| `app/extraction/` | `base.py` interface, `mock.py` (Appendix A rules), `claude.py`, `validate.py` (SPEC section 6) |
| `app/crm/` | `base.py` adapter interface and errors; `mock_crm.py` with per-field versions, idempotency keys, fault modes |
| `app/repo/memory.py` | In-memory repositories; every method takes `firm_id` first |
| `app/audit.py` | Hash chain, canonical JSON, `verify_chain` |
| `app/logging.py` | JSON logger and `redact()` |
| `app/config.py`, `app/container.py` | Env settings, shared-file loading, wiring |
| `app/domain.py`, `app/errors.py` | Domain models (Pydantic) and application errors |

Design notes:
- `issues` on a suggestion describe the value that will be written. After an `edit` they're recomputed for
  the adviser's value. An `approve` always re-validates the AI's `proposed_value` first, so editing then
  approving can't push a blocked value through.
- The mock CRM remembers successful writes only, per idempotency key. A failed attempt wasn't applied, so
  retrying it under the same key is allowed to apply.
- Audit `detail` numbers are normalised (`88000.0` becomes `88000`) so Python and JavaScript hash the same bytes.

## Non-goals (POC)

Real audio capture and transcription, real CRM APIs, real SSO (demo bearer tokens stand in for OIDC),
persistence across restarts (in-memory; a MongoDB repository would slot behind the same `firm_id`-first
interface), a background job queue (sync runs inside the request; production would use an outbox and a
worker on SQS), multi-region, and PII retention policies.
