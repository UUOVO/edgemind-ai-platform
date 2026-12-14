import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy
} from '@nestjs/common'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { DatabaseService } from '../db/database.service'
import type { EnqueueOptions, JobHandler, JobRecord } from './job.types'

/**
 * 基于 PostgreSQL 的持久化任务队列：`FOR UPDATE SKIP LOCKED` 抢占，
 * 失败按指数退避重试，超过 max_attempts 进入失败状态（死信）。
 * 不依赖 Redis，单机多进程也可安全消费。
 */
@Injectable()
export class JobQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobQueueService.name)
  private readonly handlers = new Map<string, JobHandler>()
  private readonly inFlight = new Set<string>()
  private readonly workerId = `worker-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  private timer?: NodeJS.Timeout
  private polling = false
  private stopped = false

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService
  ) {}

  register(type: string, handler: JobHandler): void {
    this.handlers.set(type, handler)
  }

  onApplicationBootstrap(): void {
    if (!this.config.worker.enabled) {
      this.logger.warn('WORKER_ENABLED=false，本进程不消费任务')
      return
    }
    this.timer = setInterval(() => void this.tick(), this.config.worker.pollIntervalMs)
    this.timer.unref?.()
    this.logger.log(`任务消费者已启动（${this.workerId}，并发 ${this.config.worker.concurrency}）`)
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    const deadline = Date.now() + 5_000
    while (this.inFlight.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  async enqueue(type: string, payload: Record<string, unknown>, options: EnqueueOptions = {}) {
    const delayMs = options.delayMs ?? 0
    const row = await this.db.one<{ id: string }>(
      `insert into jobs (org_id, type, payload, max_attempts, run_at)
       values ($1, $2, $3::jsonb, $4, now() + ($5 || ' milliseconds')::interval)
       returning id`,
      [
        options.orgId ?? null,
        type,
        JSON.stringify(payload),
        options.maxAttempts ?? 3,
        String(Math.max(delayMs, 0))
      ]
    )
    return row?.id ?? null
  }

  async stats(): Promise<Record<string, number>> {
    const rows = await this.db.query<{ status: string; count: string }>(
      'select status, count(*)::text as count from jobs group by status'
    )
    const output: Record<string, number> = { queued: 0, running: 0, succeeded: 0, failed: 0 }
    for (const row of rows) output[row.status] = Number(row.count)
    return output
  }

  private async tick(): Promise<void> {
    if (this.polling || this.stopped) return
    const slots = Math.max(this.config.worker.concurrency - this.inFlight.size, 0)
    if (slots === 0) return

    this.polling = true
    try {
      const claimed = await this.db.query<JobRecord>(
        `update jobs
            set status = 'running',
                attempts = attempts + 1,
                locked_at = now(),
                locked_by = $1,
                updated_at = now()
          where id in (
            select id from jobs
             where status = 'queued' and run_at <= now()
             order by run_at asc, id asc
             limit $2
             for update skip locked
          )
          returning id::text as id, org_id::text as org_id, type, payload, status,
                    attempts, max_attempts, last_error, created_at::text as created_at`,
        [this.workerId, slots]
      )

      for (const job of claimed) {
        void this.run(job)
      }
    } catch (error) {
      this.logger.error(`拉取任务失败：${error instanceof Error ? error.message : error}`)
    } finally {
      this.polling = false
    }
  }

  private async run(job: JobRecord): Promise<void> {
    this.inFlight.add(job.id)
    const handler = this.handlers.get(job.type)
    try {
      if (!handler) throw new Error(`未注册的任务类型：${job.type}`)
      const result = await handler(job)
      await this.db.query(
        `update jobs set status = 'succeeded', result = $2::jsonb, last_error = null, updated_at = now()
          where id = $1`,
        [job.id, JSON.stringify(result ?? null)]
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const willRetry = job.attempts < job.max_attempts
      const backoffMs = Math.min(1000 * 2 ** (job.attempts - 1), 30_000)
      await this.db.query(
        `update jobs
            set status = $2,
                last_error = $3,
                run_at = now() + ($4 || ' milliseconds')::interval,
                locked_at = null,
                locked_by = null,
                updated_at = now()
          where id = $1`,
        [job.id, willRetry ? 'queued' : 'failed', message.slice(0, 2000), String(backoffMs)]
      )
      this.logger.warn(
        `任务 ${job.type}#${job.id} 失败（第 ${job.attempts}/${job.max_attempts} 次）：${message}`
      )
    } finally {
      this.inFlight.delete(job.id)
    }
  }
}
