<script setup lang="ts">
import { computed, ref } from 'vue'
import { api, errorMessage, type Decision, type FieldDef, type FieldValue, type Suggestion, type SyncResult } from '../api'
import { formatTime, formatValue, userName } from '../store'

const props = defineProps<{
  meetingId: string
  suggestion: Suggestion
  field?: FieldDef
  readOnly: boolean
  syncResult?: SyncResult
}>()
const emit = defineEmits<{ updated: [s: Suggestion] }>()

const s = computed(() => props.suggestion)
const blockIssues = computed(() => s.value.issues.filter((i) => i.severity === 'block'))
const hasBlock = computed(() => blockIssues.value.length > 0)
const evidenceMissing = computed(() => s.value.issues.some((i) => i.code === 'evidence_not_found'))
const isSynced = computed(() => s.value.status === 'synced')
const canAct = computed(() => !props.readOnly && !isSynced.value)
const edited = computed(
  () => s.value.final_value !== undefined && s.value.final_value !== null && s.value.final_value !== s.value.proposed_value,
)
const confidencePct = computed(() => Math.round(Math.max(0, Math.min(1, s.value.confidence)) * 100))
const fieldType = computed(() => props.field?.type ?? 'string')

const mode = ref<'idle' | 'edit' | 'reject'>('idle')
const busy = ref(false)
const error = ref<string | null>(null)
const editValue = ref<FieldValue>(null)
const reason = ref('')

function startEdit() {
  const start = s.value.final_value ?? s.value.proposed_value
  if (fieldType.value === 'enum') {
    editValue.value = props.field?.options?.includes(String(start)) ? start : ''
  } else if (fieldType.value === 'boolean') {
    editValue.value = start === true
  } else {
    editValue.value = start
  }
  error.value = null
  mode.value = 'edit'
}

function normalisedEditValue(): FieldValue {
  const v = editValue.value
  if (fieldType.value === 'number') {
    if (v === '' || v === null) return null
    return typeof v === 'number' ? v : Number(v)
  }
  return v
}

async function decide(d: Decision) {
  busy.value = true
  error.value = null
  try {
    const { suggestion } = await api.decide(props.meetingId, s.value.id, d)
    emit('updated', suggestion)
    mode.value = 'idle'
    reason.value = ''
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

const approve = () => decide({ decision: 'approve' })
const saveEdit = () => decide({ decision: 'edit', value: normalisedEditValue() })
const confirmReject = () => decide({ decision: 'reject', reason: reason.value.trim() || undefined })
</script>

<template>
  <tr :class="{ blocked: hasBlock && s.status === 'pending' }">
    <td class="field">
      <strong :title="s.field_key">{{ s.label }}</strong>
      <span v-if="field?.sensitive" class="chip lock" title="Special-category data: values are redacted in logs and audit">🔒 sensitive</span>
    </td>

    <td>{{ formatValue(s.current_value, field) }}</td>

    <td>
      <span :class="{ struck: edited }">{{ formatValue(s.proposed_value, field) }}</span>
      <div v-if="edited" class="small">
        <span class="muted">Edited to</span> <strong>{{ formatValue(s.final_value, field) }}</strong>
      </div>
      <div class="conf">
      <div
        class="bar"
        role="meter"
        :aria-valuenow="confidencePct"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-label="`Confidence ${confidencePct}%`"
      >
        <div class="fill" :class="{ low: s.confidence < 0.6 }" :style="{ width: confidencePct + '%' }" />
      </div>
      <span class="small muted">{{ confidencePct }}%</span>

      </div>
    </td>

    <td class="evidence">
      <blockquote :class="{ missing: evidenceMissing }">“{{ s.evidence }}”</blockquote>
      <div v-if="evidenceMissing" class="missing-label">⚠ not found in transcript</div>
    </td>

    <td>
      <div class="chips">
        <span
          v-for="i in s.issues"
          :key="i.code"
          class="chip"
          :class="i.severity"
          :title="i.message"
          tabindex="0"
          :aria-label="`${i.severity}: ${i.code}. ${i.message}`"
        >{{ i.severity === 'block' ? '⛔' : '⚠' }} {{ i.code }}</span>
        <span v-if="s.issues.length === 0" class="muted small">none</span>
      </div>
    </td>

    <td class="status">
      <span class="chip" :class="`s-${s.status}`">{{ s.status }}</span>
      <div v-if="syncResult" class="small sync-out">
        last sync: <strong :class="`o-${syncResult.outcome}`">{{ syncResult.outcome }}</strong>,
        {{ syncResult.attempts }} attempt(s)
        <div v-if="syncResult.error" class="err">{{ syncResult.error }}</div>
      </div>
      <div v-else-if="s.sync_attempts > 0" class="small muted">
        {{ s.sync_attempts }} sync attempt(s)
        <div v-if="s.last_sync_error" class="err">{{ s.last_sync_error }}</div>
      </div>
      <div v-if="s.status === 'conflict'" class="small hint">
        CRM changed since extraction. Re-approve to refresh the current value and retry, or reject.
      </div>
      <div v-if="s.decided_by" class="small muted">
        {{ userName(s.decided_by) }} · {{ formatTime(s.decided_at, true) }}
      </div>
      <div v-if="s.reason" class="small muted">Reason: {{ s.reason }}</div>
    </td>

    <td class="actions">
      <template v-if="canAct && mode === 'idle'">
        <button
          v-if="s.status !== 'approved'"
          type="button"
          class="ok"
          :disabled="busy || hasBlock"
          :title="hasBlock ? 'Blocked by validation: edit to a valid value or reject' : 'Approve the proposed value'"
          @click="approve"
        >Approve</button>
        <button type="button" :disabled="busy" @click="startEdit">Edit</button>
        <button type="button" class="danger" :disabled="busy" @click="mode = 'reject'; error = null">Reject</button>
        <div v-if="hasBlock" class="small block-note">
          Can't approve as-is: {{ blockIssues.map((i) => i.code).join(', ') }}. Edit or reject.
        </div>
      </template>

      <form v-else-if="canAct && mode === 'edit'" class="stack" @submit.prevent="saveEdit">
        <label :for="`edit-${s.id}`" class="sr-only">New value for {{ s.label }}</label>
        <select v-if="fieldType === 'enum'" :id="`edit-${s.id}`" v-model="editValue">
          <option value="" disabled>Choose…</option>
          <option v-for="o in field?.options ?? []" :key="o" :value="o">{{ o }}</option>
        </select>
        <input
          v-else-if="fieldType === 'number'"
          :id="`edit-${s.id}`"
          v-model.number="editValue"
          type="number"
          :min="field?.min"
          :max="field?.max"
          :step="field?.integer ? 1 : 'any'"
        />
        <label v-else-if="fieldType === 'boolean'" class="row">
          <input :id="`edit-${s.id}`" v-model="editValue" type="checkbox" /> {{ editValue ? 'Yes' : 'No' }}
        </label>
        <input v-else-if="fieldType === 'date'" :id="`edit-${s.id}`" v-model="editValue" type="date" />
        <input v-else :id="`edit-${s.id}`" v-model="editValue" type="text" />
        <div class="row">
          <button type="submit" class="primary" :disabled="busy">Save &amp; approve</button>
          <button type="button" :disabled="busy" @click="mode = 'idle'">Cancel</button>
        </div>
      </form>

      <form v-else-if="canAct && mode === 'reject'" class="stack" @submit.prevent="confirmReject">
        <label :for="`reason-${s.id}`" class="small muted">Reason (optional)</label>
        <input :id="`reason-${s.id}`" v-model="reason" type="text" placeholder="e.g. client unsure" />
        <div class="row">
          <button type="submit" class="danger" :disabled="busy">Confirm reject</button>
          <button type="button" :disabled="busy" @click="mode = 'idle'">Cancel</button>
        </div>
      </form>

      <span v-else-if="isSynced" class="small muted">In CRM</span>
      <span v-else class="small muted">Read-only</span>

      <div v-if="error" class="err small" role="alert">{{ error }}</div>
    </td>
  </tr>
</template>

<style scoped>
tr.blocked { background: #fffafa; }
.field { min-width: 115px; }
td { font-size: 0.9rem; padding: 0.55rem 0.45rem; }
.field .chip { margin-top: 0.25rem; }
.struck { text-decoration: line-through; color: var(--muted); }
.evidence { min-width: 170px; max-width: 300px; }
blockquote { margin: 0; padding: 0.1rem 0 0.1rem 0.6rem; border-left: 3px solid var(--border); font-style: italic; color: #333d4c; font-size: 0.88rem; }
blockquote.missing { border-left-color: var(--danger); color: var(--danger); }
.missing-label { color: var(--danger); font-weight: 600; font-size: 0.8rem; margin-top: 0.2rem; }
.conf { display: flex; align-items: center; gap: 0.4rem; margin-top: 0.35rem; }
.bar { height: 8px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; width: 64px; flex: none; }
.fill { height: 100%; background: var(--accent); }
.fill.low { background: #d99a00; }
.chips { display: flex; flex-direction: column; gap: 0.25rem; align-items: flex-start; }
.status { min-width: 120px; }
.sync-out { margin-top: 0.25rem; }
.o-synced { color: var(--ok); }
.o-conflict, .o-failed { color: var(--danger); }
.err { color: var(--danger); margin-top: 0.25rem; word-break: break-word; }
.hint { color: var(--warn); margin-top: 0.25rem; }
.actions { min-width: 160px; }
.actions > button { margin: 0 0.2rem 0.25rem 0; padding: 0.3rem 0.55rem; }
.block-note { color: var(--danger); margin-top: 0.25rem; max-width: 170px; }
.actions input[type='text'], .actions input[type='number'], .actions input[type='date'], .actions select { width: 100%; }
</style>
