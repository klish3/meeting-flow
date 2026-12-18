<script setup lang="ts">
import { ref } from 'vue'
import t1 from '@shared/transcripts/01-annual-review-sarah.txt?raw'
import t2 from '@shared/transcripts/02-review-with-injection.txt?raw'
import t3 from '@shared/transcripts/03-short-north.txt?raw'
import { api, errorMessage } from '../api'
import { go, isCompliance } from '../store'
import { useAsync } from '../useAsync'
import AsyncState from './AsyncState.vue'

const props = defineProps<{ clientId: string }>()

const DEMOS = [
  { label: '01 Annual review (Sarah)', hint: 'for Sarah Mitchell', text: t1 },
  { label: '02 Review with prompt injection (James)', hint: 'for James Okafor', text: t2 },
  { label: '03 Short review (Tom, Northgate)', hint: 'for Tom Reynolds', text: t3 },
]

const MAX = 50000
const client = useAsync(() => api.client(props.clientId).then((r) => r.client))
const transcript = ref('')
const submitting = ref(false)
const submitError = ref<string | null>(null)

async function submit() {
  submitting.value = true
  submitError.value = null
  try {
    const { meeting } = await api.createMeeting(props.clientId, transcript.value)
    go(`/meetings/${meeting.id}`)
  } catch (e) {
    submitError.value = errorMessage(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="breadcrumb"><a :href="`#/clients/${clientId}`">← Client</a></div>
  <AsyncState :loading="client.loading.value" :error="client.error.value" label="client" @retry="client.run" />

  <div v-if="client.data.value" class="card">
    <h1>New meeting — {{ client.data.value.name }}</h1>
    <p class="muted">
      Paste a transcript. The extractor proposes fact-find changes; nothing reaches the CRM until you approve each one and sync.
    </p>

    <div v-if="isCompliance" class="notice warn">Compliance users cannot create meetings (the server will answer 403).</div>

    <div class="row" style="margin-bottom: 0.75rem">
      <span class="small muted">Load demo transcript:</span>
      <button v-for="d in DEMOS" :key="d.label" type="button" :title="d.hint" @click="transcript = d.text">{{ d.label }}</button>
    </div>

    <label for="transcript" class="sr-only">Transcript</label>
    <textarea id="transcript" v-model="transcript" rows="18" :maxlength="MAX" placeholder="[00:00] Adviser: …" />
    <div class="row small" style="margin-top: 0.5rem">
      <span class="muted">{{ transcript.length.toLocaleString() }} / {{ MAX.toLocaleString() }} characters</span>
      <span class="spacer" />
      <button type="button" class="primary" :disabled="submitting || transcript.trim().length === 0" @click="submit">
        {{ submitting ? 'Extracting…' : 'Extract suggestions' }}
      </button>
    </div>
    <div v-if="submitError" class="notice error" role="alert" style="margin-top: 0.75rem">
      <strong>Could not create meeting:</strong> {{ submitError }}
    </div>
  </div>
</template>
