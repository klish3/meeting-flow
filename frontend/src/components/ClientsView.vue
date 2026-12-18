<script setup lang="ts">
import { api } from '../api'
import { currentUser, userName } from '../store'
import { useAsync } from '../useAsync'
import AsyncState from './AsyncState.vue'

const me = useAsync(() => api.me())
const clients = useAsync(() => api.clients().then((r) => r.clients))
</script>

<template>
  <div class="row" style="margin-bottom: 1rem">
    <h1>Clients</h1>
    <span class="spacer" />
    <span v-if="me.data.value" class="muted small">
      Server says you are <strong>{{ me.data.value.name }}</strong> ({{ me.data.value.role }}) at
      <strong>{{ me.data.value.firm.name }}</strong>
    </span>
    <span v-else-if="me.error.value" class="small" style="color: var(--danger)">/api/me: {{ me.error.value }}</span>
  </div>

  <p class="muted">
    <template v-if="currentUser.role === 'compliance'">Compliance sees every client in the firm, read-only.</template>
    <template v-else>Advisers see only their own clients. Other advisers' and other firms' clients are invisible (404).</template>
  </p>

  <div class="card">
    <AsyncState :loading="clients.loading.value" :error="clients.error.value" label="clients" @retry="clients.run" />
    <template v-if="clients.data.value">
      <p v-if="clients.data.value.length === 0" class="muted">No clients visible to you.</p>
      <table v-else>
        <thead>
          <tr><th>Client</th><th>CRM ref</th><th>Adviser</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="c in clients.data.value" :key="c.id">
            <td><a :href="`#/clients/${c.id}`"><strong>{{ c.name }}</strong></a></td>
            <td class="mono">{{ c.crm_ref }}</td>
            <td>{{ userName(c.adviser_id) }}</td>
            <td style="text-align: right"><a class="btn" :href="`#/clients/${c.id}`">Open</a></td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>
