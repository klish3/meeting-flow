<script setup lang="ts">
import { api } from '../api'
import { currentUser, isCompliance } from '../store'
import { useAsync } from '../useAsync'
import AsyncState from './AsyncState.vue'
import AuditTimeline from './AuditTimeline.vue'

// Advisers get a 403 from the server; we still let them try, to show the policy is server-side.
const audit = useAsync(() => api.firmAudit(), isCompliance.value)
</script>

<template>
  <div class="row" style="margin-bottom: 1rem">
    <h1>Firm-wide audit log — {{ currentUser.firmName }}</h1>
    <span class="spacer" />
    <button type="button" :disabled="audit.loading.value" @click="audit.run">Reload</button>
  </div>

  <div v-if="!isCompliance" class="notice warn">
    The firm-wide audit log is compliance-only. The server enforces this (expect 403).
    <button type="button" class="link" @click="audit.run">Try anyway</button>
  </div>

  <AsyncState :loading="audit.loading.value && !audit.data.value" :error="audit.error.value" label="audit log" @retry="audit.run" />

  <template v-if="audit.data.value">
    <div v-if="audit.data.value.chain_valid" class="notice ok chain" role="status">
      <strong>Hash chain valid ✓</strong> — {{ audit.data.value.events.length }} event(s); every hash recomputes from its predecessor.
    </div>
    <div v-else class="notice error chain" role="alert">
      <strong>Hash chain BROKEN ✗</strong> — the log has been altered or is corrupt. Treat it as untrustworthy.
    </div>
    <section class="card">
      <AuditTimeline :events="audit.data.value.events" show-meeting />
    </section>
  </template>
</template>

<style scoped>
.chain { font-size: 1.05rem; }
</style>
