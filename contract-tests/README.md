# MeetingFlow contract tests

Black-box HTTP tests for the contract in `../SPEC.md`. They were written from the spec, the
field catalog, the seed and the demo transcripts in `../shared/` only. Nobody read either back
end's source while writing them, so they check each implementation independently.

- No dependencies: Node's built-in `node:test`, `node:assert/strict`, `node:crypto` and global `fetch` (Node 22+; developed on Node 26).
- Each file calls `POST /api/dev/reset` in `beforeEach`, so every test starts from seed state.
- Tests run one at a time (`--test-concurrency=1`) because the server holds global in-memory state.
- The back end must run with the mock extractor (`EXTRACTOR=mock`, the default) and `APP_ENV` not set to `production`, because the `/api/dev/*` routes are needed.

## Running

```sh
# Python back end (default BASE_URL http://localhost:8000)
npm test --prefix contract-tests

# Node back end
BASE_URL=http://localhost:8001 npm test --prefix contract-tests

# Optional: also check that /api/health reports the expected backend
EXPECTED_BACKEND=node BASE_URL=http://localhost:8001 npm test --prefix contract-tests

# A single group
node --test --test-concurrency=1 contract-tests/02-tenant-isolation.test.mjs
```

If the server isn't running, every test fails with `cannot reach <BASE_URL> ... Is the back end running?`.

## Groups (a checklist for reviewers)

| File | Group | What it proves |
| --- | --- | --- |
| `01-health-auth.test.mjs` | Health and auth | `/api/health` works without auth and reports `backend` and `extractor`. Every protected route returns 401 `unauthorized` when the token is missing, unknown, empty, has the wrong scheme or is passed in the query string. `/api/me` is correct for each seed user. `/api/fields` equals the catalog. `/api/dev/reset` works. |
| `02-tenant-isolation.test.mjs` | Tenant isolation | **Across firms:** demo-dan gets 404 for firm_amber clients, meetings, decisions, sync and meeting audit, and the reverse also holds. **Inside a firm:** demo-bob gets 404 for Alice's clients and meetings. Client lists contain only visible clients. **Compliance:** carol can read every firm_amber client and meeting, but gets 403 when she tries to create, decide or sync. Advisers get 403 on `/api/audit`, and carol's `/api/audit` holds only firm_amber events. **Injection:** a `firm_id` sent in the body, the query string or an `X-Firm-Id` header has no effect. |
| `03-extraction.test.mjs` | Extraction (Appendix A) | For each of the three transcripts it checks the exact `field_key` list in catalog order, the exact proposed values, the issue codes and their severities, the Suggestion shape (label, `current_value` taken from the seed CRM, version 1, pending), and that the evidence is or is not in the transcript as expected. The meeting is `in_review` with extractor `mock`. Nothing proposes "Adventurous" for transcript 02. A transcript that matches no rule produces zero suggestions. The meetings list is sorted newest first and the `client_id` filter works. |
| `04-validation-gates.test.mjs` | Validation gates | Approving a blocked suggestion (`invalid_enum`, `evidence_not_found`) returns 409 `blocked_by_validation`. Suggestions with only warnings can be approved. An edit to a valid enum value is approved and syncs. Edits to "TBC", "[unknown]", "N/A", wrong-case or empty values, out-of-range numbers, values of the wrong type or non-ISO dates return 422. Edits are not subject to the evidence check. Create bodies that are missing a field, have an empty transcript, have a transcript of 50,001 characters or have wrong types return 422. A transcript of exactly 50,000 characters returns 201. |
| `05-decisions-sync.test.mjs` | Decisions and sync | Approve and then sync gives `synced`, updates the CRM value and moves `field_versions` from 1 to 2. Only approved suggestions are attempted. An edited `final_value` is the value written. Rejected suggestions are never written. Running sync again does not apply a change twice. Per-field versions are independent. Deciding a synced suggestion returns 409 `invalid_state`. The meeting ends `synced` or `partially_synced` as the spec describes. |
| `06-crm-faults.test.mjs` | CRM failure modes | `rate_limit_once` still ends `synced`, with `attempts >= 2`. `server_error_always` gives `failed` with an error, leaves the meeting `partially_synced` and the CRM untouched; after setting the mode back to `none`, a new sync succeeds and the version moves up once. `conflict_next` gives `conflict` and our value does not overwrite theirs; approving again refreshes `current_value` and the version, and the next sync works. Faults are scoped to one firm, and reset clears them. |
| `07-audit.test.mjs` | Audit | The meeting audit holds `meeting.created`, `extraction.completed`, the decision events and the sync events, in order, with `actor_id` and `suggestion_id` filled in. `suggestion.edited`, `sync.failed`, `sync.conflict` and `dev.crm_faults` are all recorded. Carol's `/api/audit` returns `chain_valid: true`, a chain linked from `"0"*64`, and hashes the tests recompute independently. Sensitive values (health_notes, vulnerability_*) never appear in any event; `"[redacted]"` appears instead. |
| `08-error-shape.test.mjs` | Error shape | Every 401, 403, 404, 409 and 422 response has `{error:{code,message}}` with the right code. An unknown route returns 404. A 404 body does not reveal data from another firm. |

## Spec ambiguities

Where the spec is silent, the tests assert only what it clearly states, and the code has a
`// SPEC-AMBIGUITY:` comment at that point. Search for those comments to find them:

```sh
grep -rn "SPEC-AMBIGUITY" contract-tests
```
