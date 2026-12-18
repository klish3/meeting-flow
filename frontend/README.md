# MeetingFlow POC — web front end

Vue 3 + Vite + TypeScript (Composition API, `<script setup>`), hand-written CSS, no UI library.
Production at the target company uses **Nuxt**; this is plain Vue to keep the POC small (no SSR, a tiny hash router in `src/store.ts`).

## Run

```bash
npm install
npm run dev          # http://localhost:5173 (strict port; the back ends allow CORS from it)
npm run type-check   # vue-tsc --noEmit
npm run build        # type-check + production build into dist/
```

Start one or both back ends first (Python on :8000, Node on :8001 — see their READMEs). The app works without them and shows
"Back end unreachable" in the top bar, re-checking `/api/health` every 5 s.

Demo transcripts and seed users are read straight from `../shared` (Vite `?raw` / JSON imports, allowed via `server.fs.allow`),
so there is one source of truth for the front end and both back ends.

## Code map

| File | Purpose |
| --- | --- |
| `src/api.ts` | Typed client mirroring SPEC.md §5. Sends `Authorization: Bearer <token>`; turns `{error:{code,message}}` into an `ApiError` with a readable message; 404 → "Not found (or not visible to you)"; network failure → "Back end unreachable". |
| `src/store.ts` | Back-end switch + demo user (persisted in `localStorage`), field-catalog cache, hash router, formatting. |
| `src/useAsync.ts`, `AsyncState.vue` | Loading / error / retry for every request — no silent failures. |
| `src/components/*View.vue` | Screens (below). `SuggestionRow.vue` is one review row; `AuditTimeline.vue`, `DevPanel.vue` are shared panels. |

## Screens and what each demonstrates

1. **Top bar** — back-end switch (Python :8000 / Node :8001) with live `/api/health` (backend name + extractor; red when unreachable),
   and a **demo-only** "Signed in as" picker for the four seed users (tokens from `shared/seed.json`). Switching user or back end
   reloads the current screen, so you can open a meeting as Alice, switch to Dan (other firm) and see *Not found (or not visible to you)*.
2. **Clients** (`#/clients`) — only the clients the server says you can see (adviser: own clients; compliance: whole firm), plus
   what `/api/me` says about you.
3. **Client detail** (`#/clients/:id`) — current CRM fact-find grouped by catalog section, with per-field CRM versions (`v1`) and
   🔒 badges on sensitive (special-category) fields; the client's meetings.
4. **New meeting** (`#/clients/:id/new`) — transcript textarea (50,000 char limit) with one-click loaders for the three demo
   transcripts, including the prompt-injection one. Submitting creates the meeting and opens review.
5. **Review** (`#/meetings/:id`) — the heart of the demo. One row per AI suggestion: current vs proposed value, verbatim evidence
   (red "not found in transcript" when the evidence guard fires), confidence bar, issue chips (block = red, warn = amber; hover or
   focus for the message), status. Actions: **Approve** (disabled with an explanation on any block issue), **Edit** (type-appropriate
   input: select of catalog options for enums, number, checkbox, date, text — re-validated by the server, 422 shown inline), **Reject**
   (optional reason). **Sync approved to CRM** shows per-row outcome (synced / conflict / failed, attempts, error) and a summary.
   Collapsible transcript, CRM fault-injection panel, and the meeting's audit timeline. Compliance users see it read-only.
6. **Dev tools** (`#/dev`, also inline on review) — CRM fault mode (`none`, `rate_limit_once`, `server_error_always`,
   `conflict_next`) and **Reset demo data**. The contract has no GET for the fault mode, so the panel shows the mode last set from this browser.
7. **Firm audit** (`#/audit`, compliance) — firm-wide hash-chained log with a "Hash chain valid ✓ / BROKEN ✗" banner; each event shows
   seq, time, actor, action, `prev_hash → hash` (short) and expandable detail. Advisers get a notice and can "try anyway" to see the server's 403.

## Suggested demo path

Alice → James Okafor → New meeting → load transcript 02 → Extract. Point at the blocked `marital_status` (fabricated evidence) and
`attitude_to_risk: "TBC"` (placeholder), and that nothing proposes "Adventurous" despite the injection. Edit risk to a real option,
approve a couple of rows, set fault `conflict_next` or `server_error_always`, Sync, show per-row outcomes. Switch to Carol
(compliance) → read-only review → Firm audit with chain status. Switch to Dan → same meeting URL → not found.
