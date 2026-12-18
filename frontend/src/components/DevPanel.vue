<script setup lang="ts">
import { computed, ref } from 'vue'
import { api, errorMessage, type FaultMode } from '../api'
import { currentUser, settings } from '../store'

const emit = defineEmits<{ changed: [] }>()

const MODES: { value: FaultMode; label: string; help: string }[] = [
  { value: 'none', label: 'none', help: 'CRM behaves normally.' },
  { value: 'rate_limit_once', label: 'rate_limit_once', help: 'Next CRM write returns 429 once; the sync retries and succeeds.' },
  { value: 'server_error_always', label: 'server_error_always', help: 'Every CRM write returns 500; rows end up failed after 3 attempts.' },
  { value: 'conflict_next', label: 'conflict_next', help: 'Someone else edits the field in the CRM just before our next write → version conflict.' },
]

// The contract has no GET for fault mode, so remember what we last set (per back end + firm).
const storageKey = computed(() => `meetingflow-poc.faults.${settings.backend}.${currentUser.value.firmId}`)
const applied = ref<FaultMode | null>((localStorage.getItem(storageKey.value) as FaultMode | null) ?? null)
const selected = ref<FaultMode>(applied.value ?? 'none')
const busy = ref(false)
const error = ref<string | null>(null)
const message = ref<string | null>(null)
const confirmingReset = ref(false)

async function applyMode() {
  busy.value = true
  error.value = null
  message.value = null
  try {
    const r = await api.setFaults(selected.value)
    applied.value = r.mode
    localStorage.setItem(storageKey.value, r.mode)
    message.value = `CRM fault mode set to "${r.mode}" for ${currentUser.value.firmName}.`
    emit('changed')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

async function reset() {
  busy.value = true
  error.value = null
  message.value = null
  try {
    await api.reset()
    confirmingReset.value = false
    applied.value = 'none'
    selected.value = 'none'
    for (const k of Object.keys(localStorage)) if (k.startsWith('meetingflow-poc.faults.')) localStorage.removeItem(k)
    message.value = 'Demo data reset to seed (all firms). Meetings and audit events were cleared.'
    emit('changed')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section aria-labelledby="dev-h">
    <h2 id="dev-h">Dev tools <span class="chip warn">development only</span></h2>
    <p class="muted small">
      Fault injection for the mock CRM ("a CRM we do not control"), scoped to your firm. Disabled when the back end runs with
      <code>APP_ENV=production</code>.
    </p>

    <fieldset :disabled="busy">
      <legend>CRM fault mode <span v-if="applied" class="muted small">(last set from this browser: <code>{{ applied }}</code>)</span></legend>
      <label v-for="m in MODES" :key="m.value" class="mode">
        <input v-model="selected" type="radio" name="fault-mode" :value="m.value" />
        <span><code>{{ m.label }}</code> <span class="muted small">— {{ m.help }}</span></span>
      </label>
      <button type="button" class="primary" @click="applyMode">Apply fault mode</button>
    </fieldset>

    <div class="row" style="margin-top: 1rem">
      <template v-if="!confirmingReset">
        <button type="button" class="danger" :disabled="busy" @click="confirmingReset = true">Reset demo data…</button>
      </template>
      <template v-else>
        <span class="small">Reset all firms to seed and clear every meeting and audit event?</span>
        <button type="button" class="danger" :disabled="busy" @click="reset">Yes, reset</button>
        <button type="button" :disabled="busy" @click="confirmingReset = false">Cancel</button>
      </template>
    </div>

    <div v-if="message" class="notice ok small" role="status" style="margin-top: 0.75rem">{{ message }}</div>
    <div v-if="error" class="notice error small" role="alert" style="margin-top: 0.75rem">{{ error }}</div>
  </section>
</template>

<style scoped>
fieldset { border: 1px solid var(--border); border-radius: var(--radius); padding: 0.75rem 1rem; margin: 0; }
legend { font-weight: 600; font-size: 0.9rem; padding: 0 0.3rem; }
.mode { display: flex; gap: 0.5rem; align-items: baseline; padding: 0.2rem 0; }
fieldset button { margin-top: 0.5rem; }
</style>
