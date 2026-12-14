import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit
} from '@nestjs/common'
import { DatabaseService } from '../db/database.service'
import { JobQueueService } from '../jobs/job-queue.service'
import type { JobRecord } from '../jobs/job.types'
import { LlmService } from '../llm/llm.service'
import { StorageService } from '../storage/storage.service'
import { IngestService } from '../kb/ingest.service'
import { RetrievalService } from '../kb/retrieval.service'
import { findTemplate, TEMPLATES, type FlowTemplate, type StepTemplate } from './templates'

interface RunRow {
  id: string
  org_id: string
  definition_key: string
  title: string
  status: string
  inputs: Record<string, unknown>
  context: Record<string, unknown>
  logs: { ts: number; level: string; message: string }[]
  dead_letter: { stepKey: string; error: string; at: number }[]
  rev: number
  created_at: string
}

interface StepRow {
  id: string
  run_id: string
  seq: number
  step_key: string
  name: string
  kind: string
  tool: string | null
  input: Record<string, unknown>
  status: string
  attempts: number
  max_attempts: number
  timeout_ms: number
  output: unknown
  error: string | null
  approval: Record<string, unknown> | null
  started_at: string | null
  ended_at: string | null
  duration_ms: number | null
}

interface ToolContext {
  orgId: string
  run: RunRow
  steps: StepRow[]
  context: Record<string, unknown>
  signal: AbortSignal
  actorId: string | null
}

const STEP_BUDGET_MS = 20_000

@Injectable()
export class FlowService implements OnModuleInit {
  private readonly logger = new Logger(FlowService.name)

  constructor(
    private readonly db: DatabaseService,
    private readonly jobs: JobQueueService,
    private readonly llm: LlmService,
    private readonly retrieval: RetrievalService,
    private readonly ingest: IngestService,
    private readonly storage: StorageService
  ) {}

  onModuleInit(): void {
    this.jobs.register('flow.tick', (job) => this.handleTick(job))
  }

  /* ---------------------------- 定义与模板 ---------------------------- */

  async ensureDefinitions(orgId: string): Promise<void> {
    for (const template of TEMPLATES) {
      await this.db.query(
        `insert into workflow_definitions (org_id, key, name, description, steps)
         values ($1, $2, $3, $4, $5::jsonb)
         on conflict (org_id, key)
         do update set name = excluded.name, description = excluded.description,
                       steps = excluded.steps, updated_at = now()`,
        [
          orgId,
          template.key,
          template.name,
          template.description,
          JSON.stringify(template.steps)
        ]
      )
    }
  }

  async listTemplates(orgId: string) {
    await this.ensureDefinitions(orgId)
    return this.db.query(
      `select id::text as id, key, name, description, steps, updated_at
         from workflow_definitions where org_id = $1 order by key asc`,
      [orgId]
    )
  }

  /* ------------------------------ 运行管理 ------------------------------ */

  async launch(
    orgId: string,
    userId: string | null,
    templateKey: string,
    inputs: Record<string, unknown>
  ) {
    const template = findTemplate(templateKey)
    if (!template) throw new NotFoundException(`流程模板不存在：${templateKey}`)
    await this.ensureDefinitions(orgId)

    const definition = await this.db.one<{ id: string }>(
      'select id::text as id from workflow_definitions where org_id = $1 and key = $2',
      [orgId, templateKey]
    )

    const title = `${template.name} · ${String(inputs.topic ?? '').slice(0, 20) || '未命名'}`
    const run = await this.db.one<{ id: string }>(
      `insert into workflow_runs (org_id, definition_id, definition_key, title, status, inputs, context, logs, created_by)
       values ($1, $2, $3, $4, 'queued', $5::jsonb, $6::jsonb, $7::jsonb, $8)
       returning id::text as id`,
      [
        orgId,
        definition?.id ?? null,
        templateKey,
        title,
        JSON.stringify(inputs),
        JSON.stringify({ input: inputs }),
        JSON.stringify([{ ts: Date.now(), level: 'info', message: '流程已创建，等待调度' }]),
        userId
      ]
    )

    await this.insertSteps(orgId, run!.id, template)
    await this.jobs.enqueue('flow.tick', { runId: run!.id }, { orgId, maxAttempts: 2 })
    return this.getRun(orgId, run!.id)
  }

  private async insertSteps(orgId: string, runId: string, template: FlowTemplate): Promise<void> {
    const params: unknown[] = [orgId, runId]
    const values = template.steps.map((step, index) => {
      const maxAttempts = step.maxAttempts ?? (step.kind === 'human' ? 1 : 2)
      const timeoutMs = step.timeoutMs ?? (step.kind === 'human' ? 0 : 30_000)
      params.push(
        index + 1,
        step.key,
        step.name,
        step.kind,
        step.kind === 'human' ? 'human.approve' : step.tool ?? null,
        JSON.stringify(step.input ?? {}),
        maxAttempts,
        timeoutMs
      )
      const base = params.length - 7
      return `($1, $2, $${base}, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::jsonb, $${base + 6}, $${base + 7})`
    })

    await this.db.query(
      `insert into workflow_steps
         (org_id, run_id, seq, step_key, name, kind, tool, input, max_attempts, timeout_ms)
       values ${values.join(',')}`,
      params
    )
  }

  async listRuns(orgId: string, limit = 30) {
    return this.db.query(
      `select id::text as id, definition_key, title, status, rev, created_at, updated_at, finished_at
         from workflow_runs where org_id = $1 order by created_at desc limit $2`,
      [orgId, Math.min(Math.max(limit, 1), 100)]
    )
  }

  async getRun(orgId: string, runId: string) {
    const run = await this.db.one<RunRow>(
      `select id::text as id, org_id::text as org_id, definition_key, title, status, inputs, context,
              logs, dead_letter, rev, created_at::text as created_at
         from workflow_runs where id = $1 and org_id = $2`,
      [runId, orgId]
    )
    if (!run) throw new NotFoundException('流程运行不存在')

    const steps = await this.db.query<StepRow>(
      `select id::text as id, run_id::text as run_id, seq, step_key, name, kind, tool, input, status,
              attempts, max_attempts, timeout_ms, output, error, approval,
              started_at::text as started_at, ended_at::text as ended_at, duration_ms
         from workflow_steps where run_id = $1 order by seq asc`,
      [runId]
    )

    return {
      ...run,
      context: run.context ?? {},
      logs: run.logs ?? [],
      deadLetter: run.dead_letter ?? [],
      steps
    }
  }

  async stats(orgId: string) {
    const rows = await this.db.query<{ status: string; count: string }>(
      'select status, count(*)::text as count from workflow_runs where org_id = $1 group by status',
      [orgId]
    )
    const output: Record<string, number> = {
      queued: 0,
      running: 0,
      waiting_human: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0
    }
    for (const row of rows) output[row.status] = Number(row.count)
    return output
  }

  async approve(
    orgId: string,
    userId: string | null,
    runId: string,
    stepKey: string,
    decision: 'approve' | 'reject',
    note = ''
  ) {
    const run = await this.db.one<RunRow>(
      `select id::text as id, org_id::text as org_id, definition_key, title, status, inputs, context, logs,
              dead_letter, rev, created_at::text as created_at
         from workflow_runs where id = $1 and org_id = $2`,
      [runId, orgId]
    )
    if (!run) throw new NotFoundException('流程运行不存在')
    if (run.status !== 'waiting_human') throw new BadRequestException('当前流程不在人工卡点状态')

    const step = await this.db.one<StepRow>(
      `select id::text as id, run_id::text as run_id, seq, step_key, name, kind, tool, input, status,
              attempts, max_attempts, timeout_ms, output, error, approval,
              started_at::text as started_at, ended_at::text as ended_at, duration_ms
         from workflow_steps
        where run_id = $1 and (step_key = $2 or id::text = $2)`,
      [runId, stepKey]
    )
    if (!step) throw new NotFoundException('步骤不存在')
    if (step.status !== 'waiting_human') throw new BadRequestException('该步骤不在待审批状态')

    const approval = {
      token: `approve-${step.id}`,
      decision,
      note,
      decidedAt: Date.now(),
      decidedBy: userId
    }
    const durationMs = step.started_at ? Date.now() - new Date(step.started_at).getTime() : null

    if (decision === 'approve') {
      await this.db.query(
        `update workflow_steps set status = 'succeeded', approval = $2::jsonb, ended_at = now(),
                duration_ms = $3 where id = $1`,
        [step.id, JSON.stringify(approval), durationMs]
      )
      await this.appendLog(runId, 'info', `✓ 人工审批通过：${step.name}${note ? `（${note}）` : ''}`)
      await this.db.query(
        `update workflow_runs set status = 'running', rev = rev + 1, updated_at = now() where id = $1`,
        [runId]
      )
      await this.db.query(
        `insert into approvals (org_id, run_id, step_id, decision, note, decided_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [orgId, runId, step.id, decision, note, userId]
      )
      await this.jobs.enqueue('flow.tick', { runId }, { orgId, maxAttempts: 2 })
    } else {
      await this.db.query(
        `update workflow_steps set status = 'failed', approval = $2::jsonb, error = $3, ended_at = now(),
                duration_ms = $4 where id = $1`,
        [step.id, JSON.stringify(approval), `人工驳回${note ? `：${note}` : ''}`, durationMs]
      )
      await this.db.query(
        `update workflow_runs
            set status = 'failed', rev = rev + 1, updated_at = now(), finished_at = now(),
                dead_letter = dead_letter || $2::jsonb
          where id = $1`,
        [runId, JSON.stringify([{ stepKey: step.step_key, error: `人工驳回${note ? `：${note}` : ''}`, at: Date.now() }])]
      )
      await this.appendLog(runId, 'error', `✗ 人工驳回：${step.name}${note ? `（${note}）` : ''}`)
      await this.db.query(
        `insert into approvals (org_id, run_id, step_id, decision, note, decided_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [orgId, runId, step.id, decision, note, userId]
      )
    }

    return this.getRun(orgId, runId)
  }

  async retryStep(orgId: string, runId: string, stepKey: string) {
    const step = await this.db.one<StepRow>(
      `select id::text as id, step_key, name from workflow_steps
        where run_id = $1 and (step_key = $2 or id::text = $2)`,
      [runId, stepKey]
    )
    if (!step) throw new NotFoundException('步骤不存在')

    await this.db.query(
      `update workflow_steps set status = 'pending', attempts = 0, error = null, output = null,
              started_at = null, ended_at = null, duration_ms = null
        where id = $1`,
      [step.id]
    )
    await this.db.query(
      `update workflow_runs
          set status = 'running', rev = rev + 1, updated_at = now(), finished_at = null,
              dead_letter = coalesce((
                select jsonb_agg(item) from jsonb_array_elements(dead_letter) item
                 where item->>'stepKey' <> $2
              ), '[]'::jsonb)
        where id = $1 and org_id = $3`,
      [runId, step.step_key, orgId]
    )
    await this.appendLog(runId, 'info', `↻ 手动重跑：${step.name}`)
    await this.jobs.enqueue('flow.tick', { runId }, { orgId, maxAttempts: 2 })
    return this.getRun(orgId, runId)
  }

  async cancel(orgId: string, runId: string) {
    await this.db.query(
      `update workflow_steps set status = 'skipped'
        where run_id = $1 and status in ('pending', 'waiting_human')`,
      [runId]
    )
    await this.db.query(
      `update workflow_runs set status = 'cancelled', rev = rev + 1, updated_at = now(), finished_at = now()
        where id = $1 and org_id = $2`,
      [runId, orgId]
    )
    await this.appendLog(runId, 'warn', '流程已取消')
    return this.getRun(orgId, runId)
  }

  /* ------------------------------ 调度执行 ------------------------------ */

  private async handleTick(job: JobRecord): Promise<unknown> {
    const runId = String(job.payload.runId ?? '')
    if (!runId) throw new Error('任务缺少 runId')

    const run = await this.db.one<RunRow>(
      `select id::text as id, org_id::text as org_id, definition_key, title, status, inputs, context,
              logs, dead_letter, rev, created_at::text as created_at
         from workflow_runs where id = $1`,
      [runId]
    )
    if (!run || ['succeeded', 'failed', 'cancelled'].includes(run.status)) {
      return { skipped: true, status: run?.status }
    }

    if (run.status === 'queued') {
      await this.db.query(
        `update workflow_runs set status = 'running', rev = rev + 1, updated_at = now() where id = $1`,
        [runId]
      )
      run.status = 'running'
    }
    if (run.status === 'waiting_human') return { skipped: true, status: 'waiting_human' }

    const startedAt = Date.now()
    const steps = await this.db.query<StepRow>(
      `select id::text as id, run_id::text as run_id, seq, step_key, name, kind, tool, input, status,
              attempts, max_attempts, timeout_ms, output, error, approval,
              started_at::text as started_at, ended_at::text as ended_at, duration_ms
         from workflow_steps where run_id = $1 order by seq asc`,
      [runId]
    )

    const context = run.context ?? {}
    const actorId = (run as unknown as { created_by?: string }).created_by ?? null

    for (const step of steps) {
      if (step.status !== 'pending') continue
      if (Date.now() - startedAt > STEP_BUDGET_MS) {
        await this.jobs.enqueue('flow.tick', { runId }, { orgId: run.org_id, maxAttempts: 2 })
        return { deferred: true }
      }

      if (step.kind === 'human') {
        await this.db.query(
          `update workflow_steps
              set status = 'waiting_human', started_at = coalesce(started_at, now()),
                  approval = coalesce(approval, $2::jsonb)
            where id = $1`,
          [step.id, JSON.stringify({ token: `approve-${step.id}` })]
        )
        await this.db.query(
          `update workflow_runs set status = 'waiting_human', rev = rev + 1, updated_at = now() where id = $1`,
          [runId]
        )
        await this.appendLog(runId, 'warn', `⏸ 人工卡点：${step.name}，等待审批`)
        return { waitingHuman: step.step_key }
      }

      const result = await this.executeStep(run, step, context, actorId)
      if (!result.ok) {
        return { failed: step.step_key, error: result.error }
      }
      context[step.step_key] = result.data ?? result.text
    }

    await this.db.query(
      `update workflow_runs
          set status = 'succeeded', rev = rev + 1, updated_at = now(), finished_at = now(),
              context = $2::jsonb
        where id = $1`,
      [runId, JSON.stringify(context)]
    )
    await this.appendLog(runId, 'info', '全部步骤完成')
    return { succeeded: true }
  }

  private async executeStep(
    run: RunRow,
    step: StepRow,
    context: Record<string, unknown>,
    actorId: string | null
  ): Promise<{ ok: true; text: string; data?: unknown } | { ok: false; error: string }> {
    const input = resolveValue(step.input ?? {}, context) as Record<string, unknown>
    let lastError = ''

    for (let attempt = 1; attempt <= step.max_attempts; attempt++) {
      await this.db.query(
        `update workflow_steps
            set status = 'running', attempts = $2, started_at = coalesce(started_at, now()), error = null
          where id = $1`,
        [step.id, attempt]
      )
      await this.appendLog(
        run.id,
        'info',
        `▶ ${step.name} 开始（超时 ${Math.round(step.timeout_ms / 1000)}s，第 ${attempt}/${step.max_attempts} 次）`
      )

      const startedAt = Date.now()
      try {
        const result = await this.runWithTimeout(
          (signal) =>
            this.callTool(step.tool ?? '', input, {
              orgId: run.org_id,
              run,
              steps: [],
              context,
              signal,
              actorId
            }),
          step.timeout_ms
        )
        const durationMs = Date.now() - startedAt
        await this.db.query(
          `update workflow_steps
              set status = 'succeeded', ended_at = now(), duration_ms = $2, output = $3::jsonb, error = null
            where id = $1`,
          [step.id, durationMs, JSON.stringify(result.data ?? { text: result.text })]
        )
        await this.appendLog(
          run.id,
          'info',
          `✓ ${step.name} 完成（第 ${attempt} 次尝试，${Math.round(durationMs / 100) / 10}s）`
        )
        return { ok: true, ...result }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        await this.db.query(
          `update workflow_steps set error = $2, ended_at = now(), duration_ms = $3 where id = $1`,
          [step.id, lastError.slice(0, 1000), Date.now() - startedAt]
        )
        if (attempt < step.max_attempts) {
          const backoff = Math.min(300 * 2 ** (attempt - 1), 2000)
          await this.appendLog(
            run.id,
            'warn',
            `↻ ${step.name} 第 ${attempt} 次失败：${lastError}，${backoff}ms 后重试`
          )
          await new Promise((resolve) => setTimeout(resolve, backoff))
          continue
        }
      }
    }

    await this.db.query(
      `update workflow_steps set status = 'failed' where id = $1`,
      [step.id]
    )
    await this.db.query(
      `update workflow_runs
          set status = 'failed', rev = rev + 1, updated_at = now(), finished_at = now(),
              dead_letter = dead_letter || $2::jsonb
        where id = $1`,
      [run.id, JSON.stringify([{ stepKey: step.step_key, error: lastError, at: Date.now() }])]
    )
    await this.appendLog(run.id, 'error', `✗ ${step.name} 失败：${lastError}（已进入死信）`)
    return { ok: false, error: lastError }
  }

  private async runWithTimeout<T>(
    run: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number
  ): Promise<T> {
    if (!timeoutMs) return run(new AbortController().signal)
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error(`执行超时（>${Math.round(timeoutMs / 1000)}s）`))
      }, timeoutMs)
    })
    try {
      return await Promise.race([run(controller.signal), timeout])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /* ------------------------------ 工具注册表 ------------------------------ */

  private async callTool(
    tool: string,
    input: Record<string, unknown>,
    ctx: ToolContext
  ): Promise<{ text: string; data?: unknown }> {
    switch (tool) {
      case 'kb.search':
        return this.toolKbSearch(input, ctx)
      case 'llm.generate':
        return this.toolLlmGenerate(input, ctx)
      case 'vision.extract':
        return this.toolVisionExtract(input, ctx)
      case 'report.compose':
        return this.toolReportCompose(input, ctx)
      case 'kb.ingest':
        return this.toolKbIngest(input, ctx)
      default:
        throw new Error(`工具未注册：${tool}`)
    }
  }

  private async toolKbSearch(input: Record<string, unknown>, ctx: ToolContext) {
    const query = asString(input.query).trim()
    if (!query) throw new Error('检索关键词为空')
    const topK = Number(input.topK) || 5
    const hits = await this.retrieval.search(ctx.orgId, query, {
      topK,
      mmr: true,
      rerank: true
    })
    if (!hits.length) throw new Error('知识库中没有可检索内容，请先在知识库页上传文档')

    ctx.context.retrieval = hits.map((hit) => ({
      docName: hit.docName,
      page: hit.page,
      score: Number(hit.score.toFixed(4)),
      text: hit.content
    }))
    ctx.context.knowledge = hits
      .map((hit, index) => `[${index + 1}] ${hit.docName} · 第${hit.page}页\n${hit.content}`)
      .join('\n\n')

    return {
      text: `召回 ${hits.length} 条片段（Top1：${hits[0].docName} 第${hits[0].page}页）`,
      data: { count: hits.length, docs: hits.map((hit) => `${hit.docName}#p${hit.page}`) }
    }
  }

  private async toolLlmGenerate(input: Record<string, unknown>, ctx: ToolContext) {
    const system = asString(input.system, '你是严谨的企业助手。')
    const prompt = asString(input.prompt)
    if (!prompt.trim()) throw new Error('生成提示词为空')
    const text = await this.llm.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
      ],
      { temperature: 0.3, maxTokens: 1200 }
    )
    ctx.context.generateText = text
    return { text: text.slice(0, 200) + (text.length > 200 ? '…' : ''), data: { chars: text.length } }
  }

  private async toolVisionExtract(input: Record<string, unknown>, ctx: ToolContext) {
    const contextInput = (ctx.context.input ?? {}) as Record<string, unknown>
    const assetId = asString(input.assetId) || asString(contextInput.assetId)
    if (!assetId) throw new Error('缺少图片资产 ID，请从多模态页发起流程')

    const asset = await this.db.one<{ object_key: string; mime: string }>(
      'select object_key, mime from vision_assets where id = $1 and org_id = $2',
      [assetId, ctx.orgId]
    )
    if (!asset) throw new Error('图片资产不存在或已被清理')

    const buffer = await this.storage.get(asset.object_key)
    const mode = (asString(input.mode) || 'invoice') as 'invoice' | 'general' | 'table'
    const result = await this.llm.vision(
      `data:${asset.mime};base64,${buffer.toString('base64')}`,
      mode
    )
    ctx.context.fields = result.json ?? { raw: result.text }
    ctx.context.fieldsText = JSON.stringify(ctx.context.fields, null, 2)

    return {
      text: result.json ? `识别完成，字段数 ${Object.keys(result.json).length}` : '识别完成（非结构化）',
      data: result.json ?? { raw: result.text }
    }
  }

  private async toolReportCompose(input: Record<string, unknown>, ctx: ToolContext) {
    const title = asString(input.title, '流程报告')
    const lines: string[] = [`# ${title}`, '']
    lines.push(`- 流程：${ctx.run.title}`)
    lines.push(`- 生成时间：${new Date().toLocaleString('zh-CN')}`)
    lines.push(`- 运行 ID：\`${ctx.run.id}\``, '')

    const retrieval = ctx.context.retrieval as
      | { docName: string; page: number; score: number; text: string }[]
      | undefined
    if (retrieval?.length) {
      lines.push('## 一、检索依据')
      retrieval.forEach((item, index) => {
        lines.push(
          `${index + 1}. ${item.docName} 第 ${item.page} 页（相关度 ${item.score}）`,
          `   > ${item.text.replace(/\n/g, ' ').slice(0, 220)}`
        )
      })
      lines.push('')
    }

    if (ctx.context.fields) {
      lines.push('## 二、结构化字段')
      lines.push('```json', JSON.stringify(ctx.context.fields, null, 2), '```', '')
    }

    if (ctx.context.generateText) {
      lines.push('## 三、模型结论')
      lines.push(String(ctx.context.generateText), '')
    }

    const approvals = await this.db.query<{ name: string; approval: Record<string, unknown> | null }>(
      `select name, approval from workflow_steps where run_id = $1 and kind = 'human' order by seq asc`,
      [ctx.run.id]
    )
    if (approvals.length) {
      lines.push('## 四、人工决策')
      for (const step of approvals) {
        const approval = step.approval ?? {}
        const decision = approval.decision === 'approve' ? '通过' : approval.decision === 'reject' ? '驳回' : '待处理'
        lines.push(`- ${step.name}：${decision}${approval.note ? `（${String(approval.note)}）` : ''}`)
      }
      lines.push('')
    }

    const report = lines.join('\n')
    ctx.context.report = report
    return { text: `报告已生成，共 ${report.length} 字`, data: { chars: report.length, report } }
  }

  private async toolKbIngest(input: Record<string, unknown>, ctx: ToolContext) {
    const name = asString(input.name, `流程归档-${ctx.run.id}`)
    const parts: string[] = []
    if (ctx.context.fields) {
      parts.push('【结构化字段】', JSON.stringify(ctx.context.fields, null, 2))
    }
    if (ctx.context.generateText) {
      parts.push('【模型结论】', String(ctx.context.generateText))
    }
    if (!parts.length) parts.push(asString(ctx.context.input))
    const text = parts.join('\n\n')

    const doc = (await this.ingest.createFromText(
      ctx.orgId,
      ctx.actorId,
      name,
      text,
      'vision',
      { flowRunId: ctx.run.id }
    )) as { id: string; name: string }
    return { text: `已写入知识库：${doc.name}`, data: { docId: doc.id } }
  }

  /* -------------------------------- 辅助 -------------------------------- */

  private async appendLog(runId: string, level: string, message: string): Promise<void> {
    const row = await this.db.one<{ logs: { ts: number; level: string; message: string }[] }>(
      'select logs from workflow_runs where id = $1',
      [runId]
    )
    const logs = Array.isArray(row?.logs) ? row!.logs : []
    logs.push({ ts: Date.now(), level, message })
    const trimmed = logs.slice(-200)
    await this.db.query(
      `update workflow_runs set logs = $2::jsonb, rev = rev + 1, updated_at = now() where id = $1`,
      [runId, JSON.stringify(trimmed)]
    )
  }
}

function asString(value: unknown, fallback = ''): string {
  if (value === undefined || value === null) return fallback
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

function getPath(root: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((accumulator, key) => {
    if (accumulator && typeof accumulator === 'object') {
      return (accumulator as Record<string, unknown>)[key]
    }
    return undefined
  }, root)
}

function resolveValue(value: unknown, context: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{\s*([\w.]+)\s*\}\}$/)
    if (whole) {
      const resolved = getPath(context, whole[1])
      return resolved === undefined || resolved === null ? '' : resolved
    }
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path: string) => {
      const resolved = getPath(context, path)
      if (resolved === undefined || resolved === null) return ''
      return typeof resolved === 'string' ? resolved : JSON.stringify(resolved, null, 2)
    })
  }
  if (Array.isArray(value)) return value.map((item) => resolveValue(item, context))
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = resolveValue(item, context)
    }
    return output
  }
  return value
}
