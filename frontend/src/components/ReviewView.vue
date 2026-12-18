<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, errorMessage, type FieldDef, type Suggestion, type SyncResult } from '../api'
import { formatTime, isCompliance, loadFields, userName } from '../store'
import { useAsync } from '../useAsync'
import AsyncState from './AsyncState.vue'
import AuditTimeline from './AuditTimeline.vue'
import DevPanel from './DevPanel.vue'
import SuggestionRow from './SuggestionRow.vue'

const props = defineProps<{ meetingId: string }>()

const meeting = useAsync(() => api.meeting(props.meetingId).then((r) => r.meeting))
const fields = useAsync(() => loadFields())
const audit = useAsync(() => api.meetingAudit(props.meetingId).then((r) => r.events))
// Client name is a nicety for the heading; load it once we know the client id.
const clientId = computed(() => meeting.data.value?.client_id ?? null)
const client = useAsync(() => api.client(clientId.value!).then((r) => r.client), false)
watch(clientId, (id) => { if (id && !client.data.value) void client.run() })

const fieldByKey = computed(() => {
  const map = new Map<string, FieldDef>()
  for (const f of fields.data.value ?? []) map.set(f.key, f)
  return map
})

const counts = computed(() => {
  const c: Record<string, number> = {}
  for (const s of meeting.data.value?.suggestions ?? []) c[s.status] = (c[s.status] ?? 0) + 1
  return c
})
const syncable = computed(() => (counts.value.approved ?? 0) + (counts.value.failed ?? 0))

function onUpdated(s: Suggestion) {
  const m = meeting.data.value
  if (!m) return
  meeting.data.value = { ...m, suggestions: m.suggestions.map((x) => (x.id === s.id ? s : x)) }
  delete syncResults.value[s.id]
  void audit.run()
}

const syncing = ref(false)
const syncError = ref<string | null>(null)
const syncResults = ref<Record<string, SyncResult>>({})
const lastSyncSummary = ref<string | null>(null)

async function sync() {
  syncing.value = true
  syncError.value = null
  lastSyncSummary.value = null
  try {
    const r = await api.sync(props.meetingId)
    meeting.data.value = r.meeting
    syncResults.value = Object.fromEntries(r.results.map((x) => [x.suggestion_id, x]))
    const by = (o: string) => r.results.filter((x) => x.outcome === o).length
    lastSyncSummary.value =
      r.results.length === 0
        ? 'Nothing to sync.'
        : `Sync finished: ${by('synced')} synced, ${by('conflict')} conflict, ${by('failed')} failed.`
  } catch (e) {
    syncError.value = errorMessage(e)
  } finally {
    syncing.value = false
    void audit.run()
  }
}

const syncTone = computed(() => {
  const results = Object.values(syncResults.value)
  if (results.length === 0) return 'ok'
  return results.every((r) => r.outcome === 'synced') ? 'ok' : 'warn'
})

function refreshAll() {
  syncResults.value = {}
  lastSyncSummary.value = null
  void meeting.run()
  void audit.run()
}
</script>

<template>
  <div class="breadcrumb">
    <a :href="meeting.data.value ? `#/clients/${meeting.data.value.client_id}` : '#/clients'">← {{ client.data.value?.name ?? 'Client' }}</a>
  </div>

  <AsyncState :loading="meeting.loading.value && !meeting.data.value" :error="meeting.error.value" label="meeting" @retry="meeting.run" />
  <AsyncState :loading="false" :error="fields.error.value" label="field catalog" @retry="fields.run" />

  <template v-if="meeting.data.value">
    <div class="row" style="margin-bottom: 0.75rem">
      <div>
        <h1>Review suggestions{{ client.data.value ? ` — ${client.data.value.name}` : '' }}</h1>
        <div class="row small muted">
          <span class="chip" :class="`s-${meeting.data.value.status}`">{{ meeting.data.value.status }}</span>
          <span>extractor: <strong>{{ meeting.data.value.extractor }}</strong><template v-if="meeting.data.value.extractor === 'mock'"> (deterministic rules, no AI)</template></span>
          <span>{{ formatTime(meeting.data.value.created_at) }}</span>
          <span>adviser {{ userName(meeting.data.value.adviser_id) }}</span>
          <span class="mono">{{ meeting.data.value.id }}</span>
        </div>
      </div>
      <span class="spacer" />
      <button type="button" @click="refreshAll" :disabled="meeting.loading.value">Refresh</button>
    </div>

    <div v-if="isCompliance" class="notice" role="note">
      <strong>Read-only (compliance).</strong> You can see every suggestion, decision and audit event, but cannot approve, edit,
      reject or sync.
    </div>

    <div v-if="meeting.data.value.status === 'extraction_failed'" class="notice error" role="alert">
      <strong>Extraction failed.</strong> {{ meeting.data.value.error ?? 'No error message returned.' }}
      No suggestions were fabricated; nothing will be written to the CRM.
    </div>

    <section class="card" aria-labelledby="sugg-h">
      <div class="row" style="margin-bottom: 0.75rem">
        <h2 id="sugg-h" style="margin: 0">Suggested fact-find changes</h2>
        <span class="muted small">
          <template v-for="(n, st) in counts" :key="st">{{ n }} {{ st }} · </template>
          {{ meeting.data.value.suggestions.length }} total
        </span>
        <span class="spacer" />
        <template v-if="!isCompliance">
          <span v-if="syncable === 0" class="small muted">Approve at least one row to sync.</span>
          <button type="button" class="primary" :disabled="syncing || syncable === 0" @click="sync">
            {{ syncing ? 'Syncing…' : `Sync approved to CRM (${syncable})` }}
          </button>
        </template>
      </div>

      <div v-if="lastSyncSummary" class="notice" :class="syncTone" role="status">{{ lastSyncSummary }}</div>
      <div v-if="syncError" class="notice error" role="alert"><strong>Sync request failed:</strong> {{ syncError }}</div>

      <p v-if="meeting.data.value.suggestions.length === 0" class="muted">No suggestions.</p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Current (CRM)</th>
              <th>Proposed · confidence</th>
              <th>Evidence</th>
              <th>Issues</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <SuggestionRow
              v-for="s in meeting.data.value.suggestions"
              :key="s.id"
              :meeting-id="meeting.data.value.id"
              :suggestion="s"
              :field="fieldByKey.get(s.field_key)"
              :read-only="isCompliance"
              :sync-result="syncResults[s.id]"
              @updated="onUpdated"
            />
          </tbody>
        </table>
      </div>
    </section>

    <div class="lower">
      <section class="card">
        <details>
          <summary>Transcript ({{ meeting.data.value.transcript.length.toLocaleString() }} characters)</summary>
          <pre class="transcript">{{ meeting.data.value.transcript }}</pre>
        </details>
      </section>

      <section v-if="!isCompliance" class="card">
        <details>
          <summary>Dev: CRM fault injection</summary>
          <div style="margin-top: 0.75rem"><DevPanel @changed="refreshAll" /></div>
        </details>
      </section>
    </div>

    <section class="card" aria-labelledby="audit-h">
      <div class="row" style="margin-bottom: 0.5rem">
        <h2 id="audit-h" style="margin: 0">Audit trail for this meeting</h2>
        <span class="spacer" />
        <button type="button" :disabled="audit.loading.value" @click="audit.run">Reload</button>
      </div>
      <AsyncState :loading="audit.loading.value && !audit.data.value" :error="audit.error.value" label="audit events" @retry="audit.run" />
      <AuditTimeline v-if="audit.data.value" :events="audit.data.value" />
    </section>
  </template>
</template>

<style scoped>
.table-wrap { overflow-x: auto; }
.lower { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem; align-items: start; }
.lower .card { margin-bottom: 1.25rem; }
@media (max-width: 900px) { .lower { grid-template-columns: 1fr; } }
.transcript { white-space: pre-wrap; font-family: var(--mono); font-size: 0.82rem; background: var(--surface-2); padding: 0.75rem; border-radius: 6px; max-height: 420px; overflow: auto; margin: 0.75rem 0 0; }
</style>
