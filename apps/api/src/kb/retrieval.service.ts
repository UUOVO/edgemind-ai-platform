import { Injectable, Logger } from '@nestjs/common'
import { DatabaseService } from '../db/database.service'
import { LlmService } from '../llm/llm.service'

export interface SearchHit {
  chunkId: string
  documentId: string
  docName: string
  page: number
  idx: number
  content: string
  score: number
  cosine: number
  keyword: number
  rrf: number
}

export interface SearchOptions {
  topK?: number
  candidateMultiplier?: number
  mmr?: boolean
  rerank?: boolean
}

interface CandidateRow {
  chunk_id: string
  document_id: string
  idx: number
  page: number
  content: string
  doc_name: string
  cosine?: number | string
  keyword_score?: number | string
}

const RRF_K = 60

@Injectable()
export class RetrievalService {
  private readonly logger = new Logger(RetrievalService.name)

  constructor(
    private readonly db: DatabaseService,
    private readonly llm: LlmService
  ) {}

  /** 混合召回：pgvector 余弦 + 关键词（tsvector / trigram / ILIKE），RRF 融合后可选 MMR 与 LLM 重排 */
  async search(orgId: string, query: string, options: SearchOptions = {}): Promise<SearchHit[]> {
    const topK = Math.min(Math.max(options.topK ?? 5, 1), 30)
    const candidateK = Math.min(topK * (options.candidateMultiplier ?? 4), 80)
    const trimmed = query.trim()
    if (!trimmed) return []

    const embedded = await this.llm.embed([trimmed])
    const queryVec = embedded.vectors[0]
    const literal = DatabaseService.vectorLiteral(queryVec)

    const [vectorRows, keywordRows] = await Promise.all([
      this.vectorCandidates(orgId, literal, candidateK),
      this.keywordCandidates(orgId, trimmed, candidateK)
    ])

    const merged = this.fuse([vectorRows, keywordRows])
    let hits = [...merged.values()].sort((a, b) => b.score - a.score)

    if (options.mmr) hits = await this.mmr(hits, queryVec, candidateK)
    if (options.rerank && hits.length > 1) hits = await this.rerank(trimmed, hits)

    return hits.slice(0, topK)
  }

  private async vectorCandidates(
    orgId: string,
    literal: string,
    limit: number
  ): Promise<CandidateRow[]> {
    return this.db.query<CandidateRow>(
      `select c.id::text as chunk_id, c.document_id::text as document_id, c.idx, c.page,
              c.content, d.name as doc_name,
              1 - (e.vec <=> $2::vector) as cosine
         from embeddings e
         join chunks c on c.id = e.chunk_id
         join documents d on d.id = c.document_id
        where e.org_id = $1 and d.status = 'ready'
        order by e.vec <=> $2::vector
        limit $3`,
      [orgId, literal, limit]
    )
  }

  private async keywordCandidates(
    orgId: string,
    query: string,
    limit: number
  ): Promise<CandidateRow[]> {
    const terms = queryTerms(query)
    const params: unknown[] = [orgId, query]
    const ors = ["c.tsv @@ plainto_tsquery('simple', $2)"]
    for (const term of terms) {
      params.push(`%${term}%`)
      ors.push(`c.content ilike $${params.length}`)
    }
    params.push(limit)

    return this.db.query<CandidateRow>(
      `select c.id::text as chunk_id, c.document_id::text as document_id, c.idx, c.page,
              c.content, d.name as doc_name,
              ts_rank(c.tsv, plainto_tsquery('simple', $2)) as keyword_score
         from chunks c
         join documents d on d.id = c.document_id
        where c.org_id = $1 and d.status = 'ready'
          and (${ors.join(' or ')})
        order by keyword_score desc, similarity(c.content, $2) desc
        limit $${params.length}`,
      params
    )
  }

  /** Reciprocal Rank Fusion：只看名次不看分数量纲，天然适配异构召回 */
  private fuse(lists: CandidateRow[][]): Map<string, SearchHit> {
    const merged = new Map<string, SearchHit>()

    lists.forEach((rows) => {
      rows.forEach((row, index) => {
        const rank = index + 1
        const contribution = 1 / (RRF_K + rank)
        const existing = merged.get(row.chunk_id)
        if (existing) {
          existing.score += contribution
          existing.rrf += contribution
          existing.cosine = Math.max(existing.cosine, Number(row.cosine ?? 0))
          existing.keyword = Math.max(existing.keyword, Number(row.keyword_score ?? 0))
          return
        }
        merged.set(row.chunk_id, {
          chunkId: row.chunk_id,
          documentId: row.document_id,
          docName: row.doc_name,
          page: Number(row.page),
          idx: Number(row.idx),
          content: row.content,
          score: contribution,
          rrf: contribution,
          cosine: Number(row.cosine ?? 0),
          keyword: Number(row.keyword_score ?? 0)
        })
      })
    })

    return merged
  }

  /** MMR 去冗余：兼顾相关性（RRF 分）与多样性（向量相似度惩罚） */
  private async mmr(hits: SearchHit[], queryVec: number[], size: number): Promise<SearchHit[]> {
    if (hits.length <= 2) return hits
    const placeholders = hits.map((_, index) => `$${index + 1}`).join(',')
    const rows = await this.db.query<{ chunk_id: string; vec: string }>(
      `select chunk_id::text as chunk_id, vec::text as vec
         from embeddings
        where chunk_id in (${placeholders})`,
      hits.map((hit) => hit.chunkId)
    )
    const vectors = new Map(rows.map((row) => [row.chunk_id, parseVector(row.vec)]))

    const maxScore = Math.max(...hits.map((hit) => hit.score), 1e-9)
    const selected: SearchHit[] = []
    const pool = [...hits]

    while (selected.length < Math.min(size, hits.length) && pool.length > 0) {
      let bestIndex = 0
      let bestValue = -Infinity
      pool.forEach((candidate, index) => {
        const relevance = candidate.score / maxScore
        const vector = vectors.get(candidate.chunkId)
        let maxSimilarity = 0
        if (vector) {
          for (const chosen of selected) {
            const chosenVec = vectors.get(chosen.chunkId)
            if (chosenVec) maxSimilarity = Math.max(maxSimilarity, cosine(vector, chosenVec))
          }
        }
        const value = 0.7 * relevance - 0.3 * maxSimilarity
        if (value > bestValue) {
          bestValue = value
          bestIndex = index
        }
      })
      selected.push(pool.splice(bestIndex, 1)[0])
    }
    return selected
  }

  private async rerank(query: string, hits: SearchHit[]): Promise<SearchHit[]> {
    const candidates = hits.slice(0, 20)
    const listing = candidates
      .map(
        (hit, index) =>
          `[${index + 1}] ${hit.docName} · 第${hit.page}页\n${hit.content.slice(0, 320)}`
      )
      .join('\n\n')

    try {
      const scored = await this.llm.chatJson<{ ranking?: { index: number; score: number }[] }>(
        [
          {
            role: 'system',
            content:
              '你是检索重排器。给定问题与候选片段，评估每个片段对回答问题的价值（0-100）。只输出 JSON：{"ranking":[{"index":1,"score":92}]}，index 为片段编号。'
          },
          { role: 'user', content: `问题：${query}\n\n候选片段：\n${listing}` }
        ],
        { temperature: 0.1, maxTokens: 800 }
      )
      const scoreMap = new Map<number, number>()
      for (const item of scored.ranking ?? []) {
        if (typeof item.index === 'number' && typeof item.score === 'number') {
          scoreMap.set(item.index, item.score)
        }
      }
      if (scoreMap.size === 0) return hits
      return candidates
        .map((hit, index) => ({ ...hit, score: (scoreMap.get(index + 1) ?? 0) / 100 }))
        .sort((a, b) => b.score - a.score)
        .concat(hits.slice(20))
    } catch (error) {
      this.logger.warn(`LLM 重排失败，降级为 RRF 排序：${error instanceof Error ? error.message : error}`)
      return hits
    }
  }
}

function queryTerms(query: string): string[] {
  const cleaned = query.replace(/[，。？！、；：""''（）()【】\[\]{}<>《》?.,!;:/\\]/g, ' ')
  const parts = cleaned.split(/\s+/).filter((item) => item.length >= 2)
  const terms = new Set<string>()
  for (const part of parts) {
    if (part.length <= 8) terms.add(part)
    for (let index = 0; index + 2 <= part.length; index++) {
      const gram = part.slice(index, index + 2)
      if (/[\u4e00-\u9fa5]{2}/.test(gram)) terms.add(gram)
    }
  }
  return [...terms].slice(0, 8)
}

function parseVector(literal: string): number[] {
  return literal
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((value) => Number(value))
}

function cosine(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  const length = Math.min(a.length, b.length)
  for (let index = 0; index < length; index++) {
    dot += a[index] * b[index]
    normA += a[index] * a[index]
    normB += b[index] * b[index]
  }
  if (!normA || !normB) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}
