<script setup lang="ts">
import TopBar from './components/TopBar.vue'
import ClientsView from './components/ClientsView.vue'
import ClientDetailView from './components/ClientDetailView.vue'
import NewMeetingView from './components/NewMeetingView.vue'
import ReviewView from './components/ReviewView.vue'
import FirmAuditView from './components/FirmAuditView.vue'
import DevPanel from './components/DevPanel.vue'
import { router, sessionKey } from './store'
</script>

<template>
  <TopBar />
  <!-- Keyed on back end + user so every view reloads with the new identity. -->
  <main class="container" :key="sessionKey">
    <ClientsView v-if="router.route.name === 'clients'" />
    <ClientDetailView v-else-if="router.route.name === 'client'" :client-id="router.route.clientId" />
    <NewMeetingView v-else-if="router.route.name === 'new-meeting'" :client-id="router.route.clientId" />
    <ReviewView v-else-if="router.route.name === 'meeting'" :meeting-id="router.route.meetingId" :key="router.route.meetingId" />
    <FirmAuditView v-else-if="router.route.name === 'audit'" />
    <div v-else-if="router.route.name === 'dev'" class="card">
      <DevPanel />
    </div>
  </main>
</template>
