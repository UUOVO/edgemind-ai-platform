import type {
  AskResult,
  AuditItem,
  AuthResult,
  AuthUser,
  Citation,
  EvalDataset,
  EvalRun,
  FlowRun,
  FlowStats,
  FlowTemplate,
  HealthInfo,
  KbDocument,
  KbStats,
  MemberItem,
  OverviewData,
  SearchHit,
  SystemConfig,
  VisionAsset
} from './types'

const ACCESS_KEY = 'edgemind.access'
const REFRESH_KEY = 'edgemind.refresh'
const ORIGIN = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''

export class ApiError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.status = status
  }
}

export const session = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY)
  },
  get refresh(): string | null {
    return localStorage.getItem(REFRESH_KEY)
  },
  save(result: Pick<AuthResult, 'accessToken' | 'refreshToken'>): void {
    localStorage.setItem(ACCESS_KEY, result.accessToken)
    localStorage.setItem(REFRESH_KEY, result.refreshToken)
  },
  clear(): void {
    localStorage.removeItem(ACCESS_KEY)
    localStorage.removeItem(REFRESH_KEY)
  }
}

async function parseError(response: Response): Promise<never> {
  let message = `请求失败（${response.status}）`
  try {
    const data = (await response.json()) as { message?: string | string[]; error?: string }
    if (Array.isArray(data.message)) message = data.message.join('；')
    else if (data.message) message = data.message
    else if (data.error) message = data.error
  } catch {
    /* 非 JSON 错误体 */
  }
  throw new ApiError(message, response.status)
}

let refreshing: Promise<boolean> | null = null

async function tryRefresh(): Promise<boolean> {
  if (refreshing) return refreshing
  const token = session.refresh
  if (!token) return false
  refreshing = (async () => {
    try {
      const response = await fetch(`${ORIGIN}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: token })
      })
      if (!response.ok) {
        session.clear()
        return false
      }
      const data = (await response.json()) as AuthResult
      session.save(data)
      return true
    } catch {
      return false
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
  retry = true
): Promise<T> {
  const headers = new Headers(init.headers)
  if (!(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const token = session.access
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${ORIGIN}${path}`, { ...init, headers })
  if (response.status === 401 && retry && session.refresh) {
    const ok = await tryRefresh()
    if (ok) return request<T>(path, init, false)
  }
  if (!response.ok) await parseError(response)
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return text ? (JSON.parse(text) as T) : (undefined as T)
}

/* -------------------------------- 鉴权 -------------------------------- */

export const authApi = {
  login: (email: string, password: string, orgId?: string) =>
    request<AuthResult>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, orgId })
    }),
  register: (payload: { email: string; password: string; displayName?: string; orgName?: string }) =>
    request<AuthResult>('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  me: () =>
    request<{ user: Omit<AuthUser, 'orgId' | 'orgName' | 'role'>; orgs: AuthResult['orgs'] }>(
      '/api/auth/me'
    ),
  logout: (refreshToken?: string) =>
    request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken })
    }),
  switchOrg: (orgId: string) =>
    request<AuthResult>('/api/auth/switch-org', { method: 'POST', body: JSON.stringify({ orgId }) })
}

/* -------------------------------- 知识库 -------------------------------- */

export const kbApi = {
  list: (params: { status?: string; q?: string } = {}) => {
    const search = new URLSearchParams()
    if (params.status) search.set('status', params.status)
    if (params.q) search.set('q', params.q)
    const suffix = search.toString() ? `?${search.toString()}` : ''
    return request<KbDocument[]>(`/api/kb/documents${suffix}`)
  },
  stats: () => request<KbStats>('/api/kb/stats'),
  get: (id: string) => request<KbDocument>(`/api/kb/documents/${id}`),
  chunks: (id: string) =>
    request<{ id: string; idx: number; page: number; content: string; token_len: number }[]>(
      `/api/kb/documents/${id}/chunks`
    ),
  upload: (file: File, onProgress?: (percent: number) => void) =>
    new Promise<KbDocument>((resolve, reject) => {
      const form = new FormData()
      form.append('file', file)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${ORIGIN}/api/kb/documents`)
      const token = session.access
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100))
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText) as KbDocument)
        else reject(new ApiError(xhr.responseText || `上传失败（${xhr.status}）`, xhr.status))
      }
      xhr.onerror = () => reject(new ApiError('上传失败，请检查网络'))
      xhr.send(form)
    }),
  createText: (name: string, text: string) =>
    request<KbDocument>('/api/kb/documents/text', {
      method: 'POST',
      body: JSON.stringify({ name, text })
    }),
  loadSamples: () =>
    request<{ created: number; documents: KbDocument[] }>('/api/kb/documents/samples', {
      method: 'POST'
    }),
  reindex: (id: string) =>
    request<KbDocument>(`/api/kb/documents/${id}/reindex`, { method: 'POST' }),
  remove: (id: string) => request<{ ok: boolean }>(`/api/kb/documents/${id}`, { method: 'DELETE' }),
  search: (payload: { query: string; topK?: number; rerank?: boolean; mmr?: boolean }) =>
    request<{ query: string; hits: SearchHit[] }>('/api/kb/search', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  ask: (payload: { question: string; topK?: number; rerank?: boolean; mmr?: boolean }) =>
    request<AskResult>('/api/kb/ask', {
      method: 'POST',
      body: JSON.stringify({ ...payload, stream: false })
    }),
  /** 流式问答：先收到 citations，再逐段 delta，最后 done */
  askStream: (
    payload: { question: string; topK?: number; rerank?: boolean; mmr?: boolean },
    handlers: {
      onCitations?: (citations: Citation[]) => void
      onDelta?: (delta: string, full: string) => void
      onDone?: (result: { latencyMs: number; provider: string }) => void
    },
    signal?: AbortSignal
  ) => streamSse('/api/kb/ask', { ...payload, stream: true }, handlers, signal)
}

/* -------------------------------- 评测 -------------------------------- */

export const evalApi = {
  datasets: () => request<EvalDataset[]>('/api/kb/eval/datasets'),
  createDataset: (payload: { name: string; cases: EvalDataset['cases'] }) =>
    request<EvalDataset>('/api/kb/eval/datasets', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  ensureDefault: () =>
    request<string>('/api/kb/eval/datasets/default', { method: 'POST' }),
  runs: () => request<EvalRun[]>('/api/kb/eval/runs'),
  get: (id: string) => request<EvalRun>(`/api/kb/eval/runs/${id}`),
  run: (payload: { datasetId?: string; topK?: number; rerank?: boolean; withAnswer?: boolean; withJudge?: boolean }) =>
    request<EvalRun>('/api/kb/eval/runs', { method: 'POST', body: JSON.stringify(payload) })
}

/* -------------------------------- 工作流 -------------------------------- */

export const flowApi = {
  templates: () => request<FlowTemplate[]>('/api/flow/templates'),
  stats: () => request<FlowStats>('/api/flow/stats'),
  runs: (limit = 30) => request<FlowRun[]>(`/api/flow/runs?limit=${limit}`),
  get: (id: string) => request<FlowRun>(`/api/flow/runs/${id}`),
  launch: (templateKey: string, input: Record<string, unknown>) =>
    request<FlowRun>('/api/flow/runs', {
      method: 'POST',
      body: JSON.stringify({ templateKey, input })
    }),
  approve: (runId: string, stepKey: string, decision: 'approve' | 'reject', note = '') =>
    request<FlowRun>(`/api/flow/runs/${runId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ stepKey, decision, note })
    }),
  retryStep: (runId: string, stepKey: string) =>
    request<FlowRun>(`/api/flow/runs/${runId}/steps/${stepKey}/retry`, { method: 'POST' }),
  cancel: (runId: string) =>
    request<FlowRun>(`/api/flow/runs/${runId}/cancel`, { method: 'POST' }),
  subscribe: (
    runId: string,
    handlers: { onSnapshot?: (run: FlowRun) => void; onEnd?: (status: string) => void },
    signal?: AbortSignal
  ) => streamSse(`/api/flow/runs/${runId}/events`, undefined, handlers as never, signal)
}

/* -------------------------------- 多模态 -------------------------------- */

export const visionApi = {
  list: () => request<VisionAsset[]>('/api/vision/assets'),
  get: (id: string) => request<VisionAsset>(`/api/vision/assets/${id}`),
  upload: (file: File, mode: 'invoice' | 'general' | 'table') => {
    const form = new FormData()
    form.append('file', file)
    form.append('mode', mode)
    return request<VisionAsset>('/api/vision/assets', { method: 'POST', body: form })
  },
  retry: (id: string) =>
    request<VisionAsset>(`/api/vision/assets/${id}/retry`, { method: 'POST' }),
  writeback: (id: string, target: 'kb' | 'flow') =>
    request<Record<string, unknown>>(`/api/vision/assets/${id}/writeback`, {
      method: 'POST',
      body: JSON.stringify({ target })
    }),
  remove: (id: string) => request<{ ok: boolean }>(`/api/vision/assets/${id}`, { method: 'DELETE' }),
  fileUrl: (id: string) => `${ORIGIN}/api/vision/assets/${id}/file`
}

/* -------------------------------- 系统 -------------------------------- */

export const systemApi = {
  health: () => request<HealthInfo>('/api/health'),
  config: () => request<SystemConfig>('/api/system/config'),
  overview: () => request<OverviewData>('/api/system/overview'),
  metrics: () => request<Record<string, number>>('/api/system/metrics'),
  members: () => request<MemberItem[]>('/api/users'),
  audit: (limit = 50) => request<AuditItem[]>(`/api/audit/logs?limit=${limit}`)
}

/* ------------------------------- SSE 工具 ------------------------------- */

async function streamSse(
  path: string,
  payload: Record<string, unknown> | undefined,
  handlers: {
    onCitations?: (citations: Citation[]) => void
    onDelta?: (delta: string, full: string) => void
    onSnapshot?: (run: FlowRun) => void
    onEnd?: (status: string) => void
    onDone?: (result: { latencyMs: number; provider: string }) => void
  },
  signal?: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = {}
  const token = session.access
  if (token) headers.Authorization = `Bearer ${token}`
  if (payload) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${ORIGIN}${path}`, {
    method: payload ? 'POST' : 'GET',
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
    signal
  })
  if (!response.ok) await parseError(response)
  const reader = response.body?.getReader()
  if (!reader) throw new ApiError('浏览器不支持流式响应')

  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      const lines = block.split('\n')
      const eventLine = lines.find((line) => line.startsWith('event:'))
      const dataLine = lines.find((line) => line.startsWith('data:'))
      if (!dataLine) continue
      const event = eventLine ? eventLine.slice(6).trim() : 'message'
      const raw = dataLine.slice(5).trim()
      if (!raw) continue
      let data: unknown
      try {
        data = JSON.parse(raw)
      } catch {
        continue
      }
      if (event === 'citations') handlers.onCitations?.(data as Citation[])
      else if (event === 'delta') {
        const delta = String(data)
        full += delta
        handlers.onDelta?.(delta, full)
      } else if (event === 'snapshot') handlers.onSnapshot?.(data as FlowRun)
      else if (event === 'end') handlers.onEnd?.((data as { status: string }).status)
      else if (event === 'done') handlers.onDone?.(data as { latencyMs: number; provider: string })
    }
  }
}
