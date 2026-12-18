# MeetingFlow POC

A small proof of concept of the core problem in an AI workflow platform for UK financial advisers:

> Every adviser meeting must end up as a usable record on the right client, usually in a CRM we do not control. Customers are regulated, so a silent failure, a lost record, or one firm seeing another firm's data is serious.

A meeting transcript goes in. An extractor (deterministic mock by default, Claude optionally) **proposes** fact-find changes. Every proposal is **validated** against the field catalog and the transcript. The adviser **approves, edits or rejects each change**. Approved changes are **synced to a mock CRM** that can rate-limit, fail or conflict. Every step lands in a **hash-chained audit log** per firm.

All names, firms and clients are fictional demo data.

## What it demonstrates

| Concern | Where |
| --- | --- |
| AI output is a claim, not a fact | `extraction/validate` blocks placeholder enum values (`"TBC"`), fabricated evidence quotes, wrong types and out-of-range numbers before an adviser can approve them |
| Prompt injection in transcripts | Transcript 02 asks "the note-taking AI" to set risk to Adventurous; nothing proposes it. The Claude extractor treats the transcript as untrusted data, and validation runs on its output anyway |
| Who can see what, across firms and inside them | `firm_id` comes only from the token; repositories take `firm_id` first; other firms' and other advisers' records return 404; compliance is read-only (403 on writes) |
| A CRM we don't control | Per-field optimistic concurrency (conflict instead of overwrite), idempotency keys, bounded retries on 429/5xx, explicit `failed`/`conflict` outcomes, nothing silent |
| Regulated record keeping | Append-only audit log, SHA-256 hash chain, sensitive values redacted in audit and logs |
| Secrets out of code and logs | Credentials only from the environment; JSON logs redact tokens, `sk-ant-…` keys and sensitive field values; transcripts are never logged |

## Layout

```
SPEC.md            the agreed plan and HTTP contract (read this first)
shared/            field catalog, seed data, demo transcripts (one source of truth)
backend-python/    FastAPI + Pydantic v2, port 8000
backend-node/      TypeScript + Express + zod, port 8001, same contract and module layout
frontend/          Vue 3 + Vite + TypeScript, port 5173, switch between back ends
contract-tests/    174 black-box HTTP tests written from SPEC.md only; both back ends pass
docs/architecture/ archify diagrams of the system
```

## Run it

Python 3.12 and Node 20+.

```bash
# Python back end (port 8000)
cd backend-python && make setup && make run

# Node back end (port 8001)
cd backend-node && npm install && npm start

# Front end (port 5173)
cd frontend && npm install && npm run dev
```

## Test it

```bash
cd backend-python && make test                 # unit tests
cd backend-node && npm test && npm run typecheck
# black-box contract tests against a running back end
npm test --prefix contract-tests                                   # Python :8000
BASE_URL=http://localhost:8001 npm test --prefix contract-tests    # Node :8001
```

## Use Claude for extraction

The default extractor is a deterministic mock so tests and demos never depend on a network or key. To use Claude (`claude-opus-5-5`, structured outputs), sign in with `ant auth login` (or set `ANTHROPIC_API_KEY`) and start either back end with `EXTRACTOR=claude`. The contract tests assume the mock.

## Not in scope

Audio capture and transcription, real CRM APIs, SSO, persistence across restarts (in-memory repositories behind an interface where MongoDB would slot in), background workers (sync is synchronous; production would use an outbox and a queue), retention policies.
