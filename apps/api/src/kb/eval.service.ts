import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { DatabaseService } from '../db/database.service'
import { LlmService } from '../llm/llm.service'
import { AskService, type Citation } from './ask.service'
import { RetrievalService } from './retrieval.service'
import { SAMPLE_CASES } from './samples'

export interface EvalCase {
  id?: string
  question: string
  expectedDocNames?: string[]
  expectedKeywords?: string[]
}

export interface EvalRunOptions {
  topK?: number
  rerank?: boolean
  withAnswer?: boolean
  withJudge?: boolean
}

interface CaseRow {
  case_id: string
  question: string
  hit: boolean
  mrr: string | number
  keyword_coverage: string | number
  citation_rate: string | number
  answer_coverage: string | number
  judge_score: string | number | null
  latency_ms: number
  detail: Record<string, unknown>
}

@Injectable()
export class EvalService {
  private readonly logger = new Logger(EvalService.name)

  constructor(
    private readonly db: DatabaseService,
    private readonly retrieval: RetrievalService,
    private readonly ask: AskService,
    private readonly llm: LlmService
  ) {}

  async listDatasets(orgId: string) {
    return this.db.query(
      `select id::text as id, name, cases, created_at, updated_at
         from eval_datasets where org_id = $1 order by created_at desc`,
      [orgId]
    )
  }

  async createDataset(orgId: string, name: string, cases: EvalCase[]) {
    const row = await this.db.one(
      `insert into eval_datasets (org_id, name, cases) values ($1, $2, $3::jsonb)
       returning id::text as id, name, cases, created_at, updated_at`,
      [orgId, name, JSON.stringify(cases)]
    )
    return row
  }

  async ensureDefaultDataset(orgId: string) {
    const existing = await this.db.one<{ id: string }>(
      'select id::text as id from eval_datasets where org_id = $1 order by created_at asc limit 1',
      [orgId]
    )
    if (existing) return existing.id
    const created = await this.createDataset(
      orgId,
      '默认黄金评测集',
      SAMPLE_CASES.map((item, index) => ({ id: `case-${index + 1}`, ...item }))
    )
    return (created as { id: string }).id
  }

  async listRuns(orgId: string, limit = 20) {
    return this.db.query(
      `select id::text as id, dataset_id::text as dataset_id, name, config, metrics, status,
              created_at, finished_at
         from eval_runs where org_id = $1 order by created_at desc limit $2`,
      [orgId, Math.min(limit, 100)]
    )
  }

  async getRun(orgId: string, runId: string) {
    const run = await this.db.one<{
      id: string
      dataset_id: string | null
      name: string
      config: Record<string, unknown>
      metrics: Record<string, unknown>
      status: string
      created_at: string
    }>(
      `select id::text as id, dataset_id::text as dataset_id, name, config, metrics, status, created_at
         from eval_runs where id = $1 and org_id = $2`,
      [runId, orgId]
    )
    if (!run) throw new NotFoundException('评测记录不存在')
    const results = await this.db.query<CaseRow>(
      `select case_id, question, hit, mrr, keyword_coverage, citation_rate, answer_coverage,
              judge_score, latency_ms, detail
         from eval_results where eval_run_id = $1 order by id asc`,
      [runId]
    )
    return {
      ...run,
      cases: results.map((row) => ({
        caseId: row.case_id,
        question: row.question,
        hit: row.hit,
        mrr: Number(row.mrr),
        keywordCoverage: Number(row.keyword_coverage),
        citationRate: Number(row.citation_rate),
        answerCoverage: Number(row.answer_coverage),
        judgeScore: row.judge_score === null ? null : Number(row.judge_score),
        latencyMs: row.latency_ms,
        detail: row.detail
      }))
    }
  }

  /** 逐个用例执行检索（可选生成/裁判），指标与明细全部落库，支持回归对比 */
  async run(
    orgId: string,
    userId: string | null,
    datasetId: string | null,
    options: EvalRunOptions = {}
  ): Promise<Record<string, unknown>> {
    const resolvedId = datasetId ?? (await this.ensureDefaultDataset(orgId))
    const dataset = await this.db.one<{ id: string; name: string; cases: EvalCase[] }>(
      'select id::text as id, name, cases from eval_datasets where id = $1 and org_id = $2',
      [resolvedId, orgId]
    )
    if (!dataset) throw new NotFoundException('评测集不存在')

    const cases = Array.isArray(dataset.cases) ? dataset.cases : []
    if (!cases.length) throw new NotFoundException('评测集没有用例')

    const config = {
      topK: options.topK ?? 5,
      rerank: options.rerank !== false,
      withAnswer: options.withAnswer !== false,
      withJudge: Boolean(options.withJudge)
    }

    const runRow = await this.db.one<{ id: string }>(
      `insert into eval_runs (org_id, dataset_id, name, config, status, created_by)
       values ($1, $2, $3, $4::jsonb, 'running', $5)
       returning id::text as id`,
      [orgId, resolvedId, `${dataset.name} · ${new Date().toLocaleString('zh-CN')}`, JSON.stringify(config), userId]
    )
    const runId = runRow!.id

    const collected: {
      hit: boolean
      mrr: number
      keywordCoverage: number
      citationRate: number
      answerCoverage: number
      judgeScore: number | null
      latencyMs: number
    }[] = []

    for (const [index, testCase] of cases.entries()) {
      const startedAt = Date.now()
      const hits = await this.retrieval.search(orgId, testCase.question, {
        topK: config.topK,
        rerank: config.rerank
      })
      const citations = this.ask.toCitations(hits)

      const expectedDocs = (testCase.expectedDocNames ?? []).filter(Boolean)
      const expectedKeywords = (testCase.expectedKeywords ?? []).filter(Boolean)

      let hitRank = 0
      if (expectedDocs.length) {
        hitRank =
          hits.findIndex((item) => expectedDocs.some((doc) => item.docName.includes(doc))) + 1
      }
      const hit = expectedDocs.length === 0 ? hits.length > 0 : hitRank > 0
      const mrr = hitRank > 0 ? 1 / hitRank : 0

      const contexts = hits.map((item) => item.content).join('\n')
      const keywordCoverage = ratio(expectedKeywords, (keyword) => contexts.includes(keyword))

      let answer = ''
      let answerCoverage = 0
      let citationRate = 0
      let judgeScore: number | null = null

      if (config.withAnswer) {
        try {
          answer = await this.ask.generate(testCase.question, citations, { maxTokens: 700 })
        } catch (error) {
          this.logger.warn(
            `用例生成失败，跳过答案指标：${error instanceof Error ? error.message : String(error)}`
          )
          answer = ''
        }
        answerCoverage = ratio(expectedKeywords, (keyword) => answer.includes(keyword))
        const referenced = [...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]))
        citationRate = referenced.some((ref) => ref >= 1 && ref <= citations.length) ? 1 : 0
      }

      if (config.withJudge && answer) {
        judgeScore = await this.judge(testCase.question, answer, contexts)
      }

      const latencyMs = Date.now() - startedAt
      await this.db.query(
        `insert into eval_results
           (org_id, eval_run_id, case_id, question, hit, mrr, keyword_coverage, citation_rate,
            answer_coverage, judge_score, latency_ms, detail)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          orgId,
          runId,
          testCase.id ?? `case-${index + 1}`,
          testCase.question,
          hit,
          mrr,
          keywordCoverage,
          citationRate,
          answerCoverage,
          judgeScore,
          latencyMs,
          JSON.stringify({
            answer,
            hits: hits.map((item) => ({
              chunkId: item.chunkId,
              docName: item.docName,
              page: item.page,
              score: Number(item.score.toFixed(4))
            }))
          })
        ]
      )

      collected.push({ hit, mrr, keywordCoverage, citationRate, answerCoverage, judgeScore, latencyMs })
    }

    const metrics = {
      hitRate: collected.filter((item) => item.hit).length / collected.length,
      mrr: average(collected.map((item) => item.mrr)),
      keywordCoverage: average(collected.map((item) => item.keywordCoverage)),
      citationRate: average(collected.map((item) => item.citationRate)),
      answerCoverage: average(collected.map((item) => item.answerCoverage)),
      judgeAvg: (() => {
        const scores = collected.map((item) => item.judgeScore).filter((item): item is number => item !== null)
        return scores.length ? average(scores) : null
      })(),
      avgLatencyMs: Math.round(average(collected.map((item) => item.latencyMs))),
      topK: config.topK,
      total: collected.length
    }

    await this.db.query(
      `update eval_runs set status = 'succeeded', metrics = $2::jsonb, finished_at = now() where id = $1`,
      [runId, JSON.stringify(metrics)]
    )

    return this.getRun(orgId, runId)
  }

  private async judge(question: string, answer: string, contexts: string): Promise<number | null> {
    try {
      const result = await this.llm.chatJson<{ score?: number }>(
        [
          {
            role: 'system',
            content:
              '你是严格的评测裁判。根据资料判断答案是否正确、是否有引用支撑、是否编造，输出 JSON：{"score": 1-5}。'
          },
          {
            role: 'user',
            content: `问题：${question}\n\n资料：${contexts.slice(0, 2000)}\n\n答案：${answer}`
          }
        ],
        { temperature: 0, maxTokens: 200 }
      )
      const score = Number(result.score)
      return Number.isFinite(score) ? Math.min(Math.max(score, 1), 5) : null
    } catch (error) {
      this.logger.warn(`LLM 裁判失败：${error instanceof Error ? error.message : error}`)
      return null
    }
  }
}

function ratio(expected: string[], predicate: (value: string) => boolean): number {
  if (!expected.length) return 0
  return expected.filter(predicate).length / expected.length
}

function average(values: number[]): number {
  if (!values.length) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}
