import { Inject, Injectable, Logger } from '@nestjs/common'
import { APP_CONFIG, AppConfig, ModelProvider } from '../config/app-config'
import { mockChat, mockEmbed, mockVision } from './mock'
import type { ChatMessage, ChatOptions, EmbedResult, VisionMode, VisionResult } from './llm.types'

type Capability = 'chat' | 'vision' | 'embed'

const VISION_PROMPTS: Record<VisionMode, string> = {
  invoice:
    '你是票据识别引擎。请识别图片中的发票/收据，只输出 JSON，字段：invoiceNumber, issueDate, seller, buyer, amount, tax, currency, items[{name, quantity, amount}]。无法识别的字段用 null。',
  general:
    '你是多模态理解引擎。请描述图片内容并抽取结构化信息，只输出 JSON：{"summary": string, "entities": string[], "keywords": string[]}。',
  table:
    '你是表格识别引擎。请把图片中的表格转成 JSON：{"columns": string[], "rows": string[][]}。只输出 JSON。'
}

/**
 * 模型网关：支持按能力独立选择 provider（chat / vision / embed 可分别使用 GLM、Ollama 或 Mock）。
 * 这样在"对话走云模型、向量走本地"或额度受限时都能平滑降级，而不影响其他能力。
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name)
  private lastCallAt = 0
  private chain: Promise<unknown> = Promise.resolve()

  /** 串行化 + 最小间隔：避免并发打到上游触发 1302 速率限制 */
  private schedule<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const wait = this.lastCallAt + this.config.modelMinIntervalMs - Date.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      this.lastCallAt = Date.now()
      return task()
    })
    this.chain = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get provider(): ModelProvider {
    return this.config.provider
  }

  get providers(): Record<Capability, ModelProvider> {
    return { ...this.config.providers }
  }

  get hasKey(): boolean {
    return Boolean(this.config.glm.apiKey)
  }

  get models(): { chat: string; vision: string; embed: string } {
    return {
      chat: this.modelFor('chat'),
      vision: this.modelFor('vision'),
      embed: this.modelFor('embed')
    }
  }

  private modelFor(capability: Capability): string {
    const provider = this.config.providers[capability]
    if (provider === 'glm') {
      return capability === 'chat'
        ? this.config.glm.chatModel
        : capability === 'vision'
          ? this.config.glm.visionModel
          : this.config.glm.embedModel
    }
    if (provider === 'ollama') {
      return capability === 'chat'
        ? this.config.ollama.chatModel
        : capability === 'vision'
          ? this.config.ollama.visionModel
          : this.config.ollama.embedModel
    }
    return `mock-${capability}`
  }

  private baseUrl(capability: Capability): string {
    return this.config.providers[capability] === 'glm'
      ? this.config.glm.baseUrl
      : this.config.ollama.baseUrl
  }

  private headers(capability: Capability): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.config.providers[capability] === 'glm' && this.config.glm.apiKey) {
      headers.Authorization = `Bearer ${this.config.glm.apiKey}`
    }
    return headers
  }

  private async withTimeout<T>(
    label: string,
    timeoutMs: number,
    run: (signal: AbortSignal) => Promise<T>,
    attempts = 4
  ): Promise<T> {
    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        return await this.schedule(() => run(controller.signal))
      } catch (error) {
        lastError = error
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn(`${label} 第 ${attempt}/${attempts} 次失败：${message}`)
        if (attempt < attempts) {
          // 429 / 限流场景需要更长退避，指数退避 + 抖动
          const backoff = Math.min(800 * 2 ** (attempt - 1), 8000) + Math.random() * 400
          await new Promise((resolve) => setTimeout(resolve, backoff))
        }
      } finally {
        clearTimeout(timer)
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }

  private async readError(response: Response): Promise<string> {
    const text = await response.text().catch(() => '')
    return `上游返回 ${response.status}：${text.slice(0, 300)}`
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    if (this.config.providers.chat === 'mock') return mockChat(messages, options.json)

    return this.withTimeout('对话生成', options.timeoutMs ?? 90_000, async (signal) => {
      const response = await fetch(`${this.baseUrl('chat')}/chat/completions`, {
        method: 'POST',
        headers: this.headers('chat'),
        signal,
        body: JSON.stringify({
          model: this.modelFor('chat'),
          messages,
          temperature: options.temperature ?? 0.3,
          max_tokens: options.maxTokens ?? 1024,
          stream: false,
          ...(options.json ? { response_format: { type: 'json_object' } } : {})
        })
      })
      if (!response.ok) throw new Error(await this.readError(response))
      const data = (await response.json()) as { choices?: { message?: { content?: string } }[] }
      return data.choices?.[0]?.message?.content ?? ''
    })
  }

  async chatJson<T>(messages: ChatMessage[], options: ChatOptions = {}): Promise<T> {
    const text = await this.chat(messages, { ...options, json: true })
    return parseJson<T>(text)
  }

  async *stream(messages: ChatMessage[], options: ChatOptions = {}): AsyncGenerator<string> {
    if (this.config.providers.chat === 'mock') {
      const text = mockChat(messages, false)
      for (const piece of chunkText(text, 12)) {
        await new Promise((resolve) => setTimeout(resolve, 15))
        yield piece
      }
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000)
    try {
      const response = await this.schedule(() =>
        fetch(`${this.baseUrl('chat')}/chat/completions`, {
          method: 'POST',
          headers: this.headers('chat'),
          signal: controller.signal,
          body: JSON.stringify({
            model: this.modelFor('chat'),
            messages,
            temperature: options.temperature ?? 0.3,
            max_tokens: options.maxTokens ?? 1024,
            stream: true
          })
        })
      )
      if (!response.ok || !response.body) throw new Error(await this.readError(response))

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          const payload = trimmed.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          try {
            const parsed = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] }
            const delta = parsed.choices?.[0]?.delta?.content
            if (delta) yield delta
          } catch {
            /* 忽略不完整分片 */
          }
        }
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async embed(texts: string[]): Promise<EmbedResult> {
    if (!texts.length) return { vectors: [], model: this.modelFor('embed'), dim: this.config.embedDim }
    if (this.config.providers.embed === 'mock') {
      return {
        vectors: mockEmbed(texts, this.config.embedDim),
        model: 'mock-embed',
        dim: this.config.embedDim
      }
    }

    return this.withTimeout('向量化', 60_000, async (signal) => {
      const response = await fetch(`${this.baseUrl('embed')}/embeddings`, {
        method: 'POST',
        headers: this.headers('embed'),
        signal,
        body: JSON.stringify({ model: this.modelFor('embed'), input: texts })
      })
      if (!response.ok) throw new Error(await this.readError(response))
      const data = (await response.json()) as { data?: { embedding: number[] }[]; model?: string }
      const vectors = (data.data ?? []).map((item) => item.embedding)
      if (!vectors.length) throw new Error('向量化返回为空')
      return { vectors, model: data.model ?? this.modelFor('embed'), dim: vectors[0].length }
    })
  }

  async vision(imageDataUrl: string, mode: VisionMode = 'general'): Promise<VisionResult> {
    const prompt = VISION_PROMPTS[mode] ?? VISION_PROMPTS.general
    if (this.config.providers.vision === 'mock') {
      const mocked = mockVision(mode)
      return { ...mocked, model: 'mock-vision', provider: 'mock' }
    }

    return this.withTimeout('视觉识别', 120_000, async (signal) => {
      const response = await fetch(`${this.baseUrl('vision')}/chat/completions`, {
        method: 'POST',
        headers: this.headers('vision'),
        signal,
        body: JSON.stringify({
          model: this.modelFor('vision'),
          temperature: 0.1,
          max_tokens: 1500,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: imageDataUrl } },
                { type: 'text', text: prompt }
              ]
            }
          ]
        })
      })
      if (!response.ok) throw new Error(await this.readError(response))
      const data = (await response.json()) as {
        choices?: { message?: { content?: string } }[]
        model?: string
      }
      const text = data.choices?.[0]?.message?.content ?? ''
      return {
        text,
        json: safeParseJson(text),
        model: data.model ?? this.modelFor('vision'),
        provider: this.config.providers.vision
      }
    })
  }
}

function parseJson<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim()
  const start = Math.min(
    ...[cleaned.indexOf('{'), cleaned.indexOf('[')].filter((index) => index >= 0)
  )
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))
  const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned
  return JSON.parse(candidate) as T
}

export function safeParseJson(text: string): Record<string, unknown> | null {
  try {
    return parseJson<Record<string, unknown>>(text)
  } catch {
    return null
  }
}

function chunkText(text: string, size: number): string[] {
  const chunks: string[] = []
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size))
  return chunks
}
