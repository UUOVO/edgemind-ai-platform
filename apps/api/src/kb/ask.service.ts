import { Injectable } from '@nestjs/common'
import { LlmService } from '../llm/llm.service'
import { RetrievalService, type SearchHit } from './retrieval.service'

export interface Citation {
  index: number
  chunkId: string
  docId: string
  docName: string
  page: number
  text: string
  score: number
}

export interface AskOptions {
  topK?: number
  rerank?: boolean
  mmr?: boolean
  temperature?: number
  maxTokens?: number
}

const SYSTEM_PROMPT = `你是企业知识库问答助手。只能依据【资料】回答，禁止编造。
要求：
1. 用简洁的中文分点作答，先给结论再给依据；
2. 每个关键结论后标注引用编号，例如 [1]、[2]；
3. 资料不足时明确写"资料中未提及"，不要猜测；
4. 不要输出资料以外的常识性扩写。`

@Injectable()
export class AskService {
  constructor(
    private readonly retrieval: RetrievalService,
    private readonly llm: LlmService
  ) {}

  toCitations(hits: SearchHit[]): Citation[] {
    return hits.map((hit, index) => ({
      index: index + 1,
      chunkId: hit.chunkId,
      docId: hit.documentId,
      docName: hit.docName,
      page: hit.page,
      text: hit.content,
      score: Number(hit.score.toFixed(4))
    }))
  }

  private buildMessages(question: string, citations: Citation[]) {
    const context = citations
      .map((item) => `[${item.index}] ${item.docName} · 第${item.page}页\n${item.text}`)
      .join('\n\n')
    return [
      { role: 'system' as const, content: SYSTEM_PROMPT },
      { role: 'user' as const, content: `【资料】\n${context}\n\n【问题】${question}` }
    ]
  }

  /** 评测等场景复用：直接基于已召回片段生成答案，避免重复检索 */
  async generate(question: string, citations: Citation[], options: AskOptions = {}): Promise<string> {
    if (!citations.length) return '知识库中没有检索到相关内容。'
    const text = await this.llm.chat(this.buildMessages(question, citations), {
      temperature: options.temperature ?? 0.2,
      maxTokens: options.maxTokens ?? 700
    })
    if (!text.trim()) throw new Error('模型返回为空（可能被上游限流）')
    return text
  }

  async prepare(orgId: string, question: string, options: AskOptions = {}) {
    const hits = await this.retrieval.search(orgId, question, {
      topK: options.topK ?? 5,
      rerank: options.rerank !== false,
      mmr: options.mmr !== false
    })
    return { hits, citations: this.toCitations(hits) }
  }

  async answer(orgId: string, question: string, options: AskOptions = {}) {
    const startedAt = Date.now()
    const { citations } = await this.prepare(orgId, question, options)
    if (!citations.length) {
      return {
        answer: '知识库中没有检索到相关内容，请先上传资料或调整问题。',
        citations: [] as Citation[],
        latencyMs: Date.now() - startedAt,
        provider: this.llm.provider,
        degraded: false
      }
    }

    try {
      const text = await this.llm.chat(this.buildMessages(question, citations), {
        temperature: options.temperature ?? 0.2,
        maxTokens: options.maxTokens ?? 900
      })
      if (!text.trim()) throw new Error('模型返回为空（可能被上游限流）')
      return {
        answer: text,
        citations,
        latencyMs: Date.now() - startedAt,
        provider: this.llm.provider,
        degraded: false
      }
    } catch (error) {
      // 模型限流/不可用时降级为抽取式回答，保证接口可用且引用完整
      return {
        answer: this.extractiveAnswer(citations, error),
        citations,
        latencyMs: Date.now() - startedAt,
        provider: this.llm.provider,
        degraded: true
      }
    }
  }

  private extractiveAnswer(citations: Citation[], error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error)
    const lines = [
      `模型服务暂不可用（${reason.slice(0, 80)}），已降级为抽取式回答，以下为检索到的原文依据：`,
      ''
    ]
    citations.slice(0, 3).forEach((item) => {
      lines.push(`[${item.index}] ${item.docName} · 第${item.page}页`)
      lines.push(item.text.replace(/\s+/g, ' ').slice(0, 180))
      lines.push('')
    })
    return lines.join('\n').trim()
  }

  async *stream(orgId: string, question: string, options: AskOptions = {}) {
    const startedAt = Date.now()
    const { citations } = await this.prepare(orgId, question, options)
    yield { type: 'citations' as const, data: citations }

    if (!citations.length) {
      const fallback = '知识库中没有检索到相关内容，请先上传资料或调整问题。'
      yield { type: 'delta' as const, data: fallback }
      yield { type: 'done' as const, data: { latencyMs: Date.now() - startedAt, provider: this.llm.provider } }
      return
    }

    let full = ''
    try {
      for await (const delta of this.llm.stream(this.buildMessages(question, citations), {
        temperature: options.temperature ?? 0.2,
        maxTokens: options.maxTokens ?? 900
      })) {
        full += delta
        yield { type: 'delta' as const, data: delta }
      }
    } catch (error) {
      if (!full) {
        const message = error instanceof Error ? error.message : String(error)
        yield { type: 'delta' as const, data: `生成失败：${message}` }
        full = '生成失败'
      }
    }

    if (!full.trim()) {
      // 上游返回空内容时同样降级，避免前端出现空白回答
      const fallback = this.extractiveAnswer(citations, new Error('模型返回为空'))
      yield { type: 'delta' as const, data: fallback }
      full = fallback
    }

    yield {
      type: 'done' as const,
      data: { latencyMs: Date.now() - startedAt, provider: this.llm.provider, answer: full }
    }
  }
}
