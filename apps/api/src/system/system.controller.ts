import { Controller, Get, Inject } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthPrincipal, CurrentUser, Public, Roles } from '../auth/decorators'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { DatabaseService } from '../db/database.service'
import { JobQueueService } from '../jobs/job-queue.service'
import { LlmService } from '../llm/llm.service'
import { StorageService } from '../storage/storage.service'

@ApiTags('system')
@Controller()
export class SystemController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService,
    private readonly llm: LlmService,
    private readonly jobs: JobQueueService,
    private readonly storage: StorageService
  ) {}

  @Public()
  @Get('health')
  async health() {
    let database = 'down'
    try {
      await this.db.query('select 1')
      database = this.db.driver
    } catch {
      database = 'error'
    }
    return {
      ok: database !== 'error',
      database,
      provider: this.llm.provider,
      providers: this.llm.providers,
      models: this.llm.models,
      storage: this.storage.driver,
      queue: await this.jobs.stats().catch(() => ({})),
      version: this.config.version,
      ts: Date.now()
    }
  }

  @ApiBearerAuth()
  @Get('system/config')
  publicConfig(@CurrentUser() user: AuthPrincipal) {
    return {
      provider: this.llm.provider,
      providers: this.llm.providers,
      hasKey: this.llm.hasKey,
      models: this.llm.models,
      embedDim: this.config.embedDim,
      storage: this.storage.driver,
      features: {
        streaming: true,
        rerank: true,
        vision: true,
        multiTenant: true,
        queue: this.storage.driver === 's3' ? 's3' : 'local'
      },
      org: { id: user.orgId, name: user.orgName, role: user.role }
    }
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Get('system/metrics')
  async metrics(@CurrentUser() user: AuthPrincipal) {
    const row = await this.db.one<Record<string, string>>(
      `select
         (select count(*) from documents where org_id = $1)::text as documents,
         (select count(*) from chunks where org_id = $1)::text as chunks,
         (select count(*) from embeddings where org_id = $1)::text as embeddings,
         (select count(*) from workflow_runs where org_id = $1)::text as runs,
         (select count(*) from workflow_runs where org_id = $1 and status = 'waiting_human')::text as waiting,
         (select count(*) from vision_assets where org_id = $1)::text as assets,
         (select count(*) from memberships where org_id = $1)::text as members,
         (select count(*) from audit_logs where org_id = $1)::text as audit_events`,
      [user.orgId]
    )
    return {
      ...Object.fromEntries(
        Object.entries(row ?? {}).map(([key, value]) => [key, Number(value)])
      ),
      queue: await this.jobs.stats(),
      database: this.db.driver,
      provider: this.llm.provider
    }
  }

  @ApiBearerAuth()
  @Get('system/overview')
  async overview(@CurrentUser() user: AuthPrincipal) {
    const orgId = user.orgId
    const kb = await this.db.one<Record<string, string>>(
      `select
         (select count(*) from documents where org_id = $1)::text as documents,
         (select count(*) from documents where org_id = $1 and status = 'ready')::text as ready,
         (select coalesce(sum(chunk_count), 0) from documents where org_id = $1)::text as chunks,
         (select count(*) from embeddings where org_id = $1)::text as embeddings,
         (select count(*) from documents where org_id = $1 and status = 'failed')::text as failed`,
      [orgId]
    )
    const runs = await this.db.query<{ status: string; count: string }>(
      'select status, count(*)::text as count from workflow_runs where org_id = $1 group by status',
      [orgId]
    )
    const vision = await this.db.one<Record<string, string>>(
      `select
         (select count(*) from vision_assets where org_id = $1)::text as assets,
         (select count(*) from vision_assets where org_id = $1 and status = 'done')::text as done`,
      [orgId]
    )
    const latestEval = await this.db.one<{ id: string; metrics: Record<string, unknown>; created_at: string }>(
      `select id::text as id, metrics, created_at from eval_runs
        where org_id = $1 order by created_at desc limit 1`,
      [orgId]
    )
    const audit = await this.db.query(
      `select actor_email, action, resource_type, status_code, created_at
         from audit_logs where org_id = $1 order by created_at desc limit 8`,
      [orgId]
    )

    const flowStatus: Record<string, number> = {}
    for (const row of runs) flowStatus[row.status] = Number(row.count)

    return {
      kb: {
        documents: Number(kb?.documents ?? 0),
        ready: Number(kb?.ready ?? 0),
        chunks: Number(kb?.chunks ?? 0),
        embeddings: Number(kb?.embeddings ?? 0),
        failed: Number(kb?.failed ?? 0)
      },
      flow: flowStatus,
      vision: { assets: Number(vision?.assets ?? 0), done: Number(vision?.done ?? 0) },
      eval: latestEval ?? null,
      audit,
      model: {
        provider: this.llm.provider,
        models: this.llm.models,
        embedDim: this.config.embedDim,
        hasKey: this.llm.hasKey
      },
      queue: await this.jobs.stats(),
      database: this.db.driver,
      storage: this.storage.driver
    }
  }
}
