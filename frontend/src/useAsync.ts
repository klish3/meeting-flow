import { ref, shallowRef, type Ref } from 'vue'
import { errorMessage } from './api'

/** Loading / error / data triple for one async call. Never swallows errors. */
export function useAsync<T>(fn: () => Promise<T>, immediate = true) {
  const data = shallowRef<T | null>(null) as Ref<T | null>
  const error = ref<string | null>(null)
  const loading = ref(false)

  async function run(): Promise<T | null> {
    loading.value = true
    error.value = null
    try {
      data.value = await fn()
      return data.value
    } catch (e) {
      error.value = errorMessage(e)
      data.value = null // never show stale data next to an error
      return null
    } finally {
      loading.value = false
    }
  }

  if (immediate) void run()
  return { data, error, loading, run }
}
