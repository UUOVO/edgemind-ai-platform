export interface JobRecord {
  id: string
  org_id: string | null
  type: string
  payload: Record<string, unknown>
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  attempts: number
  max_attempts: number
  last_error: string | null
  created_at: string
}

export type JobHandler = (job: JobRecord) => Promise<unknown>

export interface EnqueueOptions {
  orgId?: string | null
  delayMs?: number
  maxAttempts?: number
}
