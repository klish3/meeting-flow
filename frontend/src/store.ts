import { computed, reactive, watch } from 'vue'
import seed from '@shared/seed.json'
import { api, configureApi, type FieldDef, type Role } from './api'

// ---- Back ends --------------------------------------------------------------

export const BACKENDS = [
  { key: 'python', label: 'Python (FastAPI) :8000', url: 'http://localhost:8000' },
  { key: 'node', label: 'Node (TypeScript) :8001', url: 'http://localhost:8001' },
] as const
export type BackendKey = (typeof BACKENDS)[number]['key']

// ---- Demo users (from shared/seed.json; demo-only tokens, not secrets) -------

export interface DemoUser {
  id: string
  name: string
  role: Role
  firmId: string
  firmName: string
  token: string
}

export const DEMO_USERS: DemoUser[] = seed.users.map((u) => ({
  id: u.id,
  name: u.name,
  role: u.role as Role,
  firmId: u.firm_id,
  firmName: seed.firms.find((f) => f.id === u.firm_id)?.name ?? u.firm_id,
  token: u.token,
}))

export function userName(id: string | null | undefined): string {
  if (!id) return '—'
  return DEMO_USERS.find((u) => u.id === id)?.name ?? id
}

// ---- Persisted session state ------------------------------------------------

const LS_KEY = 'meetingflow-poc.settings'

function load(): { backend: BackendKey; userId: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? '{}')
    const backend = BACKENDS.some((b) => b.key === raw.backend) ? raw.backend : 'python'
    const userId = DEMO_USERS.some((u) => u.id === raw.userId) ? raw.userId : DEMO_USERS[0].id
    return { backend, userId }
  } catch {
    return { backend: 'python', userId: DEMO_USERS[0].id }
  }
}

export const settings = reactive(load())

export const currentBackend = computed(() => BACKENDS.find((b) => b.key === settings.backend) ?? BACKENDS[0])
export const currentUser = computed(() => DEMO_USERS.find((u) => u.id === settings.userId) ?? DEMO_USERS[0])
export const isCompliance = computed(() => currentUser.value.role === 'compliance')
/** Changes whenever back end or user changes; used to remount views. */
export const sessionKey = computed(() => `${settings.backend}|${settings.userId}`)

watch(
  settings,
  (s) => {
    localStorage.setItem(LS_KEY, JSON.stringify(s))
    configureApi({ baseUrl: currentBackend.value.url, token: currentUser.value.token })
  },
  { immediate: true, deep: true },
)

// ---- Field catalog (GET /api/fields, cached per back end) --------------------

const fieldCache = new Map<string, Promise<FieldDef[]>>()

export function loadFields(): Promise<FieldDef[]> {
  const key = settings.backend
  let p = fieldCache.get(key)
  if (!p) {
    p = api.fields().then((r) => r.fields)
    p.catch(() => fieldCache.delete(key))
    fieldCache.set(key, p)
  }
  return p
}

// ---- Tiny hash router -------------------------------------------------------

export type Route =
  | { name: 'clients' }
  | { name: 'client'; clientId: string }
  | { name: 'new-meeting'; clientId: string }
  | { name: 'meeting'; meetingId: string }
  | { name: 'audit' }
  | { name: 'dev' }

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'clients' && parts[1] && parts[2] === 'new') return { name: 'new-meeting', clientId: parts[1] }
  if (parts[0] === 'clients' && parts[1]) return { name: 'client', clientId: parts[1] }
  if (parts[0] === 'meetings' && parts[1]) return { name: 'meeting', meetingId: parts[1] }
  if (parts[0] === 'audit') return { name: 'audit' }
  if (parts[0] === 'dev') return { name: 'dev' }
  return { name: 'clients' }
}

export const router = reactive({ route: parse(location.hash) as Route })
window.addEventListener('hashchange', () => {
  router.route = parse(location.hash)
  window.scrollTo(0, 0)
})

export function go(path: string): void {
  location.hash = path
}

// ---- Formatting -------------------------------------------------------------

export function formatValue(v: unknown, field?: FieldDef): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') {
    const s = v.toLocaleString('en-GB')
    return field?.label.includes('GBP') ? `£${s}` : s
  }
  return String(v)
}

export function formatTime(iso: string | null | undefined, timeOnly = false): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return timeOnly
    ? d.toLocaleTimeString('en-GB')
    : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' })
}
