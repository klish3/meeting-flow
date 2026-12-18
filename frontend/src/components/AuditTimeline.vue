<script setup lang="ts">
import type { AuditEvent } from '../api'
import { formatTime, userName } from '../store'

defineProps<{ events: AuditEvent[]; showMeeting?: boolean }>()

const short = (h: string | null | undefined) => (h ? h.slice(0, 12) : '—')
function tone(action: string): string {
  if (/failed|conflict|dropped|rejected/.test(action)) return 'bad'
  if (/synced|approved|completed/.test(action)) return 'good'
  if (/edited|dev\./.test(action)) return 'warn'
  return ''
}
</script>

<template>
  <p v-if="events.length === 0" class="muted">No audit events.</p>
  <ol v-else class="timeline">
    <li v-for="e in events" :key="e.seq" :class="tone(e.action)">
      <div class="row head">
        <span class="seq mono">#{{ e.seq }}</span>
        <strong class="action mono">{{ e.action }}</strong>
        <span class="muted small">{{ formatTime(e.at) }}</span>
        <span class="small">by {{ userName(e.actor_id) }}</span>
        <a v-if="showMeeting && e.meeting_id" class="small mono" :href="`#/meetings/${e.meeting_id}`">{{ e.meeting_id }}</a>
        <span class="spacer" />
        <span class="hash mono small" :title="`hash ${e.hash}\nprev ${e.prev_hash}`">{{ short(e.prev_hash) }} → {{ short(e.hash) }}</span>
      </div>
      <details v-if="e.detail && Object.keys(e.detail).length" class="detail">
        <summary class="small muted">detail</summary>
        <pre class="mono">{{ JSON.stringify(e.detail, null, 2) }}</pre>
      </details>
    </li>
  </ol>
</template>

<style scoped>
.timeline { list-style: none; margin: 0; padding: 0; border-left: 2px solid var(--border); }
.timeline li { position: relative; padding: 0.45rem 0 0.45rem 1rem; }
.timeline li::before { content: ''; position: absolute; left: -6px; top: 0.85rem; width: 10px; height: 10px; border-radius: 50%; background: var(--muted); border: 2px solid var(--surface); }
.timeline li.good::before { background: var(--ok); }
.timeline li.bad::before { background: var(--danger); }
.timeline li.warn::before { background: #d99a00; }
.head { gap: 0.6rem; }
.seq { color: var(--muted); min-width: 2.5rem; }
.hash { color: var(--muted); background: var(--surface-2); padding: 0 0.35rem; border-radius: 4px; }
.detail pre { background: var(--surface-2); padding: 0.5rem; border-radius: 6px; overflow-x: auto; margin: 0.25rem 0 0; font-size: 0.78rem; }
.spacer { flex: 1; }
</style>
