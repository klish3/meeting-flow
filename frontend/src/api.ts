// Typed client for the MeetingFlow HTTP contract (SPEC.md section 5).
// Both back ends (Python :8000, Node :8001) implement the same contract.

export type Role = 'adviser' | 'compliance'
export type FieldType = 'string' | 'number' | 'boolean' | 'date' | 'enum'
export type FieldValue = string | number | boolean | null

export interface FieldDef {
  key: string
  label: string
  section: string
  type: FieldType
  options?: string[]
  min?: number
  max?: number
  integer?: boolean
  sensitive?: boolean
}

export interface Health {
  status: string
  backend: 'python' | 'node' | string
  extractor: 'mock' | 'claude' | string
}

export interface Me {
  id: string
  name: string
  role: Role
  firm: { id: string; name: string }
}

export interface Client {
  id: string
  name: string
  adviser_id: string
  crm_ref: string
}

export interface CrmSnapshot {
  crm_ref: string
  fields: Record<string, FieldValue>
  field_versions: Record<string, number>
}

export type IssueCode =
  | 'invalid_enum'
  | 'invalid_type'
  | 'out_of_range'
  | 'evidence_not_found'
  | 'unknown_field'
  | 'no_change'
  | 'sensitive_field'
  | 'low_confidence'

export interface Issue {
  code: IssueCode | string
  severity: 'block' | 'warn'
  message: string
}

export type SuggestionStatus = 'pending' | 'approved' | 'rejected' | 'synced' | 'conflict' | 'failed'

export interface Suggestion {
  id: string
  field_key: string
  label: string
  current_value: FieldValue
  proposed_value: FieldValue
  evidence: string
  confidence: number
  crm_version_at_extraction: number
  issues: Issue[]
  status: SuggestionStatus
  final_value?: FieldValue
  decided_by?: string
  decided_at?: string
  reason?: string
  sync_attempts: number
  last_sync_error?: string | null
}

export type MeetingStatus = 'extracting' | 'in_review' | 'extraction_failed' | 'synced' | 'partially_synced'

export interface Meeting {
  id: string
  firm_id: string
  client_id: string
  adviser_id: string
  created_at: string
  transcript: string
  status: MeetingStatus
  extractor: 'mock' | 'claude' | string
  error?: string | null
  suggestions: Suggestion[]
}

export interface MeetingSummary {
  id: string
  client_id: string
  created_at: string
  status: MeetingStatus
  suggestion_count: number
}

export type Decision =
  | { decision: 'approve' }
  | { decision: 'reject'; reason?: string }
  | { decision: 'edit'; value: FieldValue }

export interface SyncResult {
  suggestion_id: string
  outcome: 'synced' | 'conflict' | 'failed'
  attempts: number
  error?: string | null
}

export interface AuditEvent {
  seq: number
  firm_id: string
  at: string
  actor_id: string
  action: string
  meeting_id?: string | null
  suggestion_id?: string | null
  detail: Record<string, unknown>
  prev_hash: string
  hash: string
}

export type FaultMode = 'none' | 'rate_limit_once' | 'server_error_always' | 'conflict_next'

// ---------------------------------------------------------------------------

/** Every failure is surfaced as an ApiError with a human-readable message. */
export class ApiError extends Error {
  constructor(
    public readonly status: number, // 0 = network / unreachable
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}

interface ApiConfig {
  baseUrl: string
  token: string
}

let config: ApiConfig = { baseUrl: 'http://localhost:8000', token: '' }

export function configureApi(next: ApiConfig): void {
  config = { ...next }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth) headers['Authorization'] = `Bearer ${config.token}`

  let res: Response
  try {
    res = await fetch(config.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'unreachable', `Back end unreachable at ${config.baseUrl} (is it running? CORS allowed?)`)
  }

  const text = await res.text()
  let data: unknown = undefined
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      if (res.ok) throw new ApiError(res.status, 'bad_response', `Back end returned non-JSON for ${method} ${path}`)
    }
  }

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | undefined)?.error
    const code = err?.code ?? `http_${res.status}`
    if (res.status === 404) {
      throw new ApiError(404, code, 'Not found (or not visible to you)')
    }
    const msg = err?.message ?? (res.statusText || 'Request failed')
    throw new ApiError(res.status, code, `${msg} [${code}, HTTP ${res.status}]`)
  }
  return data as T
}

const enc = encodeURIComponent

export const api = {
  health: () => request<Health>('GET', '/api/health', undefined, false),
  me: () => request<Me>('GET', '/api/me'),
  fields: () => request<{ fields: FieldDef[] }>('GET', '/api/fields'),
  clients: () => request<{ clients: Client[] }>('GET', '/api/clients'),
  client: (id: string) => request<{ client: Client; crm: CrmSnapshot }>('GET', `/api/clients/${enc(id)}`),
  meetings: (clientId?: string) =>
    request<{ meetings: MeetingSummary[] }>(
      'GET',
      clientId ? `/api/meetings?client_id=${enc(clientId)}` : '/api/meetings',
    ),
  meeting: (id: string) => request<{ meeting: Meeting }>('GET', `/api/meetings/${enc(id)}`),
  createMeeting: (clientId: string, transcript: string) =>
    request<{ meeting: Meeting }>('POST', '/api/meetings', { client_id: clientId, transcript }),
  decide: (meetingId: string, suggestionId: string, decision: Decision) =>
    request<{ suggestion: Suggestion }>(
      'POST',
      `/api/meetings/${enc(meetingId)}/suggestions/${enc(suggestionId)}/decision`,
      decision,
    ),
  sync: (meetingId: string) =>
    request<{ meeting: Meeting; results: SyncResult[] }>('POST', `/api/meetings/${enc(meetingId)}/sync`, {}),
  meetingAudit: (meetingId: string) =>
    request<{ events: AuditEvent[] }>('GET', `/api/meetings/${enc(meetingId)}/audit`),
  firmAudit: () => request<{ events: AuditEvent[]; chain_valid: boolean }>('GET', '/api/audit'),
  setFaults: (mode: FaultMode) => request<{ mode: FaultMode }>('POST', '/api/dev/crm-faults', { mode }),
  reset: () => request<{ ok: boolean }>('POST', '/api/dev/reset', {}),
}
