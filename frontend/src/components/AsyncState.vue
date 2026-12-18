<script setup lang="ts">
defineProps<{ loading: boolean; error: string | null; label?: string }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="error" class="notice error" role="alert">
    <div class="row">
      <span><strong>{{ label ? `Could not load ${label}:` : 'Error:' }}</strong> {{ error }}</span>
      <span class="spacer" />
      <button type="button" @click="$emit('retry')">Retry</button>
    </div>
  </div>
  <p v-else-if="loading" class="muted" role="status" aria-live="polite">Loading{{ label ? ` ${label}` : '' }}…</p>
</template>
