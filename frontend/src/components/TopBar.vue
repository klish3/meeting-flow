<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { api, errorMessage, type Health } from '../api'
import { BACKENDS, DEMO_USERS, currentBackend, isCompliance, router, settings } from '../store'

const health = ref<Health | null>(null)
const healthError = ref<string | null>(null)
const checking = ref(false)

async function checkHealth() {
  checking.value = true
  try {
    health.value = await api.health()
    healthError.value = null
  } catch (e) {
    health.value = null
    healthError.value = errorMessage(e)
  } finally {
    checking.value = false
  }
}

watch(() => settings.backend, () => {
  health.value = null
  healthError.value = null
  void checkHealth()
}, { immediate: true })

// Poll so the indicator turns green as soon as a back end comes up.
const timer = window.setInterval(checkHealth, 5000)
onBeforeUnmount(() => window.clearInterval(timer))
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <a href="#/clients" class="brand">MeetingFlow <span>POC</span></a>

      <nav class="nav" aria-label="Main">
        <a href="#/clients" :aria-current="['clients', 'client', 'new-meeting', 'meeting'].includes(router.route.name) ? 'page' : undefined">Clients</a>
        <a v-if="isCompliance" href="#/audit" :aria-current="router.route.name === 'audit' ? 'page' : undefined">Firm audit</a>
        <a href="#/dev" :aria-current="router.route.name === 'dev' ? 'page' : undefined">Dev tools</a>
      </nav>

      <span class="spacer" />

      <div class="control">
        <label for="backend">Back end</label>
        <select id="backend" v-model="settings.backend">
          <option v-for="b in BACKENDS" :key="b.key" :value="b.key">{{ b.label }}</option>
        </select>
        <span
          class="health"
          :class="health ? 'up' : healthError ? 'down' : 'unknown'"
          role="status"
          aria-live="polite"
          :title="healthError ?? (health ? `${currentBackend.url}/api/health OK` : 'Checking…')"
        >
          <span class="dot" aria-hidden="true" />
          <template v-if="health">{{ health.backend }} · extractor: {{ health.extractor }}</template>
          <template v-else-if="healthError">unreachable</template>
          <template v-else>checking…</template>
        </span>
      </div>

      <div class="control">
        <label for="user">Signed in as <span class="demo-tag">demo only</span></label>
        <select id="user" v-model="settings.userId">
          <option v-for="u in DEMO_USERS" :key="u.id" :value="u.id">
            {{ u.name }} — {{ u.role }}, {{ u.firmName }}
          </option>
        </select>
      </div>
    </div>
    <div v-if="healthError" class="unreachable" role="alert">
      Back end unreachable at <code>{{ currentBackend.url }}</code>. Start it, or switch back end above. Retrying every 5 s.
    </div>
  </header>
</template>

<style scoped>
.topbar { background: var(--surface); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 10; }
.topbar-inner { max-width: 1280px; margin: 0 auto; padding: 0.6rem 1.5rem; display: flex; gap: 1.25rem; align-items: center; flex-wrap: wrap; }
.brand { font-weight: 700; font-size: 1.1rem; color: var(--text); text-decoration: none; }
.brand span { color: var(--accent); }
.nav { display: flex; gap: 0.25rem; }
.nav a { padding: 0.3rem 0.6rem; border-radius: 6px; text-decoration: none; color: var(--muted); font-weight: 500; }
.nav a:hover { background: var(--surface-2); color: var(--text); }
.nav a[aria-current='page'] { background: var(--accent-soft); color: var(--accent); }
.spacer { flex: 1; }
.control { display: flex; align-items: center; gap: 0.5rem; }
.control label { color: var(--muted); font-size: 0.8rem; }
.demo-tag { font-size: 0.68rem; font-weight: 700; text-transform: uppercase; background: var(--warn-soft); color: var(--warn); border: 1px solid var(--warn-border); border-radius: 4px; padding: 0 0.3rem; }
.health { display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.8rem; padding: 0.15rem 0.55rem; border-radius: 999px; border: 1px solid var(--border); }
.health .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.health.up { background: var(--ok-soft); color: var(--ok); border-color: #9fd3b0; }
.health.up .dot { background: var(--ok); }
.health.down { background: var(--danger-soft); color: var(--danger); border-color: var(--danger-border); }
.health.down .dot { background: var(--danger); }
.unreachable { background: var(--danger-soft); color: var(--danger); border-top: 1px solid var(--danger-border); padding: 0.4rem 1.5rem; font-size: 0.85rem; text-align: center; }
</style>
