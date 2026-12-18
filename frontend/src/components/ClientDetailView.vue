<script setup lang="ts">
import { computed } from 'vue'
import { api, type FieldDef } from '../api'
import { formatTime, formatValue, isCompliance, loadFields, userName } from '../store'
import { useAsync } from '../useAsync'
import AsyncState from './AsyncState.vue'

const props = defineProps<{ clientId: string }>()

const detail = useAsync(async () => {
  const [d, fields] = await Promise.all([api.client(props.clientId), loadFields()])
  return { ...d, fields }
})
const meetings = useAsync(() => api.meetings(props.clientId).then((r) => r.meetings))

const sections = computed(() => {
  const d = detail.data.value
  if (!d) return []
  const groups = new Map<string, FieldDef[]>()
  for (const f of d.fields) {
    if (!groups.has(f.section)) groups.set(f.section, [])
    groups.get(f.section)!.push(f)
  }
  return [...groups.entries()].map(([section, fields]) => ({ section, fields }))
})
</script>

<template>
  <div class="breadcrumb"><a href="#/clients">← Clients</a></div>

  <AsyncState :loading="detail.loading.value" :error="detail.error.value" label="client" @retry="detail.run" />

  <template v-if="detail.data.value">
    <div class="row" style="margin-bottom: 1rem">
      <div>
        <h1>{{ detail.data.value.client.name }}</h1>
        <div class="muted small">
          CRM ref <span class="mono">{{ detail.data.value.crm.crm_ref }}</span> · adviser
          {{ userName(detail.data.value.client.adviser_id) }}
        </div>
      </div>
      <span class="spacer" />
      <a v-if="!isCompliance" class="btn primary" :href="`#/clients/${clientId}/new`">+ New meeting</a>
      <span v-else class="muted small">Compliance: read-only</span>
    </div>

    <div class="layout">
      <section class="card" aria-labelledby="ff-h">
        <h2 id="ff-h">Fact-find in CRM <span class="muted small">(current values, read from the mock CRM)</span></h2>
        <div v-for="s in sections" :key="s.section" class="section">
          <h3>{{ s.section }}</h3>
          <dl>
            <template v-for="f in s.fields" :key="f.key">
              <dt>
                {{ f.label }}
                <span v-if="f.sensitive" class="chip lock" title="Special-category data: values are redacted in logs and audit">🔒 sensitive</span>
              </dt>
              <dd>
                {{ formatValue(detail.data.value.crm.fields[f.key], f) }}
                <span class="ver" :title="`CRM field version ${detail.data.value.crm.field_versions[f.key] ?? '?'}`">
                  v{{ detail.data.value.crm.field_versions[f.key] ?? '?' }}
                </span>
              </dd>
            </template>
          </dl>
        </div>
      </section>

      <section class="card" aria-labelledby="m-h">
        <h2 id="m-h">Meetings</h2>
        <AsyncState :loading="meetings.loading.value" :error="meetings.error.value" label="meetings" @retry="meetings.run" />
        <template v-if="meetings.data.value">
          <p v-if="meetings.data.value.length === 0" class="muted">No meetings yet.</p>
          <ul v-else class="meetings">
            <li v-for="m in meetings.data.value" :key="m.id">
              <a :href="`#/meetings/${m.id}`">{{ formatTime(m.created_at) }}</a>
              <div class="row small">
                <span class="chip" :class="`s-${m.status}`">{{ m.status }}</span>
                <span class="muted">{{ m.suggestion_count }} suggestion(s)</span>
                <span class="muted mono">{{ m.id }}</span>
              </div>
            </li>
          </ul>
        </template>
      </section>
    </div>
  </template>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: 2fr 1fr; gap: 1.25rem; align-items: start; }
@media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
.section + .section { margin-top: 1rem; }
.section h3 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); border-bottom: 1px solid var(--border); padding-bottom: 0.25rem; }
dl { display: grid; grid-template-columns: minmax(200px, 1fr) 2fr; gap: 0.35rem 1rem; margin: 0; }
dt { color: var(--muted); display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
dd { margin: 0; }
.ver { font-size: 0.72rem; color: var(--muted); margin-left: 0.4rem; font-family: var(--mono); }
.meetings { list-style: none; padding: 0; margin: 0; }
.meetings li { padding: 0.6rem 0; border-bottom: 1px solid var(--border); }
.meetings li:last-child { border-bottom: none; }
</style>
