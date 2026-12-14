/* ------------------------------ 身份与租户 ------------------------------ */

export interface AuthUser {
  id: string
  email: string
  displayName: string
  orgId: string
  orgName: string
  role: 'owner' | 'admin' | 'editor' | 'viewer'
}

export interface OrgItem {
  id: string
  name: string
  slug: string
  role: string
}

export interface AuthResult {
  accessToken: string
  refreshToken: string
  expiresIn: number
  user: AuthUser
  orgs: OrgItem[]
}

/* ------------------------------- 知识库 ------------------------------- */

export type DocStatus = 'queued' | 'parsing' | 'chunking' | 'embedding' | 'ready' | 'failed'

export interface KbDocument {
  id: string
  name: string
  mime: string
  size: number
  pages: number
  text_length: number
  chunk_count: number
  status: DocStatus
  stage: string
  progress: number
  error: string | null
  source: 'upload' | 'text' | 'vision'
  embed_model: string | null
  embed_dim: number | null
  created_at: string
  updated_at: string
}

export interface SearchHit {
  chunkId: string
  docId: string
  docName: string
  page: number
  idx: number
  text: string
  score: number
  cosine: number
  keyword: number
  rrf: number
}

export interface Citation {
  index: number
  chunkId: string
  docId: string
  docName: string
  page: number
  text: string
  score: number
}

export interface AskResult {
  answer: string
  citations: Citation[]
  latencyMs: number
  provider: string
}

export interface KbStats {
  documents: number
  chunks: number
  embeddings: number
  ready: number
  failed: number
}

/* -------------------------------- 评测 -------------------------------- */

export interface EvalCase {
  id?: string
  question: string
  expectedDocNames?: string[]
  expectedKeywords?: string[]
}

export interface EvalDataset {
  id: string
  name: string
  cases: EvalCase[]
  created_at: string
  updated_at: string
}

export interface EvalCaseResult {
  caseId: string
  question: string
  hit: boolean
  mrr: number
  keywordCoverage: number
  citationRate: number
  answerCoverage: number
  judgeScore: number | null
  latencyMs: number
  detail: { answer?: string; hits?: { chunkId: string; docName: string; page: number; score: number }[] }
}

export interface EvalMetrics {
  hitRate: number
  mrr: number
  keywordCoverage: number
  citationRate: number
  answerCoverage: number
  judgeAvg: number | null
  avgLatencyMs: number
  topK: number
  total: number
}

export interface EvalRun {
  id: string
  dataset_id: string | null
  name: string
  config: Record<string, unknown>
  metrics: EvalMetrics
  status: string
  created_at: string
  cases: EvalCaseResult[]
}

/* ------------------------------- 工作流 ------------------------------- */

export type RunStatus = 'queued' | 'running' | 'waiting_human' | 'succeeded' | 'failed' | 'cancelled'

export interface FlowStep {
  id: string
  run_id: string
  seq: number
  step_key: string
  name: string
  kind: 'tool' | 'human'
  tool: string | null
  input: Record<string, unknown>
  status: string
  attempts: number
  max_attempts: number
  timeout_ms: number
  output: unknown
  error: string | null
  approval: { token?: string; decision?: 'approve' | 'reject'; note?: string; decidedAt?: number } | null
  started_at: string | null
  ended_at: string | null
  duration_ms: number | null
}

export interface FlowRun {
  id: string
  definition_key: string
  title: string
  status: RunStatus
  inputs: Record<string, unknown>
  context: Record<string, unknown>
  logs: { ts: number; level: string; message: string }[]
  deadLetter: { stepKey: string; error: string; at: number }[]
  rev: number
  created_at: string
  steps: FlowStep[]
}

export interface FlowTemplate {
  id: string
  key: string
  name: string
  description: string
  steps: {
    key: string
    name: string
    kind: 'tool' | 'human'
    tool?: string
    timeoutMs?: number
    maxAttempts?: number
    input?: Record<string, unknown>
  }[]
}

export interface FlowStats {
  queued: number
  running: number
  waiting_human: number
  succeeded: number
  failed: number
  cancelled: number
}

/* ------------------------------- 多模态 ------------------------------- */

export interface VisionAsset {
  id: string
  name: string
  mime: string
  size: number
  mode: 'invoice' | 'general' | 'table'
  status: 'queued' | 'recognizing' | 'done' | 'failed'
  progress: number
  text: string | null
  json: Record<string, unknown> | null
  error: string | null
  document_id: string | null
  created_at: string
  updated_at: string
}

/* ------------------------------- 系统 ------------------------------- */

export interface HealthInfo {
  ok: boolean
  database: string
  provider: string
  providers?: Record<string, string>
  models: { chat: string; vision: string; embed: string }
  storage: string
  queue: Record<string, number>
  version: string
  ts: number
}

export interface SystemConfig {
  provider: string
  providers?: Record<string, string>
  hasKey: boolean
  models: { chat: string; vision: string; embed: string }
  embedDim: number
  storage: string
  features: Record<string, unknown>
  org: { id: string; name: string; role: string }
}

export interface OverviewData {
  kb: { documents: number; ready: number; chunks: number; embeddings: number; failed: number }
  flow: FlowStats
  vision: { assets: number; done: number }
  eval: { id: string; metrics: EvalMetrics; created_at: string } | null
  audit: { actor_email: string | null; action: string; resource_type: string; status_code: number | null; created_at: string }[]
  model: {
    provider: string
    models: { chat: string; vision: string; embed: string }
    embedDim: number
    hasKey: boolean
  }
  queue: Record<string, number>
  database: string
  storage: string
}

export interface MemberItem {
  id: string
  email: string
  display_name: string
  role: string
  status: string
  last_login_at: string | null
  created_at: string
}

export interface AuditItem {
  id: string
  actor_email: string | null
  action: string
  resource_type: string
  resource_id: string | null
  method: string | null
  path: string | null
  status_code: number | null
  ip: string | null
  duration_ms: number | null
  detail: Record<string, unknown>
  created_at: string
}
