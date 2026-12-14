export type ChatRole = 'system' | 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

export interface ChatOptions {
  json?: boolean
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
}

export interface EmbedResult {
  vectors: number[][]
  model: string
  dim: number
}

export interface VisionResult {
  text: string
  json: Record<string, unknown> | null
  model: string
  provider: string
}

export type VisionMode = 'invoice' | 'general' | 'table'
