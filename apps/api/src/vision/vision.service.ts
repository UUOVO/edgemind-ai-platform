import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { DatabaseService } from '../db/database.service'
import { FlowService } from '../flow/flow.service'
import { JobQueueService } from '../jobs/job-queue.service'
import type { JobRecord } from '../jobs/job.types'
import { IngestService } from '../kb/ingest.service'
import { LlmService } from '../llm/llm.service'
import { StorageService } from '../storage/storage.service'

interface AssetRow {
  id: string
  org_id: string
  name: string
  mime: string
  object_key: string
  mode: string
  status: string
  text: string | null
  json: Record<string, unknown> | null
}

@Injectable()
export class VisionService implements OnModuleInit {
  private readonly logger = new Logger(VisionService.name)

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService,
    private readonly llm: LlmService,
    private readonly storage: StorageService,
    private readonly jobs: JobQueueService,
    private readonly ingest: IngestService,
    private readonly flow: FlowService
  ) {}

  onModuleInit(): void {
    this.jobs.register('vision.extract', (job) => this.handle(job))
  }

  async upload(
    orgId: string,
    userId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    mode: 'invoice' | 'general' | 'table'
  ) {
    if (file.size > this.config.uploadMaxBytes) {
      throw new NotFoundException(`图片超过 ${Math.round(this.config.uploadMaxBytes / 1024 / 1024)}MB 限制`)
    }
    const objectKey = `${orgId}/vision/${Date.now()}-${sanitize(file.originalname)}`
    await this.storage.put(objectKey, file.buffer, file.mimetype || 'image/png')

    const asset = await this.db.one<{ id: string }>(
      `insert into vision_assets (org_id, name, mime, size, object_key, mode, status, progress, created_by)
       values ($1, $2, $3, $4, $5, $6, 'queued', 0, $7)
       returning id::text as id`,
      [orgId, file.originalname, file.mimetype || 'image/png', file.size, objectKey, mode, userId]
    )
    const jobId = await this.jobs.enqueue(
      'vision.extract',
      { assetId: asset!.id },
      { orgId, maxAttempts: 3 }
    )
    await this.db.query('update vision_assets set job_id = $2 where id = $1', [asset!.id, jobId])
    return this.get(orgId, asset!.id)
  }

  async list(orgId: string, limit = 50) {
    return this.db.query(
      `select id::text as id, name, mime, size, mode, status, progress, text, json, error,
              document_id::text as document_id, created_at, updated_at
         from vision_assets where org_id = $1 order by created_at desc limit $2`,
      [orgId, Math.min(Math.max(limit, 1), 200)]
    )
  }

  async get(orgId: string, assetId: string) {
    const asset = await this.db.one(
      `select id::text as id, name, mime, size, mode, status, progress, text, json, error,
              document_id::text as document_id, created_at, updated_at
         from vision_assets where id = $1 and org_id = $2`,
      [assetId, orgId]
    )
    if (!asset) throw new NotFoundException('识别记录不存在')
    return asset
  }

  async readFile(orgId: string, assetId: string): Promise<{ mime: string; buffer: Buffer }> {
    const asset = await this.db.one<{ object_key: string; mime: string }>(
      'select object_key, mime from vision_assets where id = $1 and org_id = $2',
      [assetId, orgId]
    )
    if (!asset) throw new NotFoundException('识别记录不存在')
    const buffer = await this.storage.get(asset.object_key)
    return { mime: asset.mime, buffer }
  }

  async retry(orgId: string, assetId: string) {
    await this.db.query(
      `update vision_assets set status = 'queued', progress = 0, error = null, updated_at = now()
        where id = $1 and org_id = $2`,
      [assetId, orgId]
    )
    await this.jobs.enqueue('vision.extract', { assetId }, { orgId, maxAttempts: 3 })
    return this.get(orgId, assetId)
  }

  async remove(orgId: string, assetId: string) {
    const asset = await this.db.one<{ object_key: string }>(
      'select object_key from vision_assets where id = $1 and org_id = $2',
      [assetId, orgId]
    )
    if (!asset) throw new NotFoundException('识别记录不存在')
    await this.db.query('delete from vision_assets where id = $1 and org_id = $2', [assetId, orgId])
    await this.storage.delete(asset.object_key)
    return { ok: true }
  }

  /** 回写：结构化结果沉淀为知识库文档，或直接发起报销工作流 */
  async writeback(
    orgId: string,
    userId: string,
    assetId: string,
    target: 'kb' | 'flow'
  ): Promise<Record<string, unknown>> {
    const asset = await this.db.one<AssetRow>(
      `select id::text as id, org_id::text as org_id, name, mime, object_key, mode, status, text, json
         from vision_assets where id = $1 and org_id = $2`,
      [assetId, orgId]
    )
    if (!asset) throw new NotFoundException('识别记录不存在')
    if (asset.status !== 'done') throw new NotFoundException('识别尚未完成，无法回写')

    if (target === 'flow') {
      return this.flow.launch(orgId, userId, 'invoice-reimbursement', {
        topic: `票据报销：${asset.name}`,
        assetId: asset.id
      })
    }

    const content = [
      `【图片】${asset.name}`,
      `【识别模式】${asset.mode}`,
      asset.json ? `【结构化字段】\n${JSON.stringify(asset.json, null, 2)}` : '',
      asset.text ? `【识别文本】\n${asset.text}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')

    const document = await this.ingest.createFromText(
      orgId,
      userId,
      `票据识别-${asset.name}.txt`,
      content,
      'vision',
      { visionAssetId: asset.id }
    )
    await this.db.query('update vision_assets set document_id = $2 where id = $1', [
      assetId,
      (document as { id: string }).id
    ])
    return { document }
  }

  private async handle(job: JobRecord): Promise<unknown> {
    const assetId = String(job.payload.assetId ?? '')
    if (!assetId) throw new Error('任务缺少 assetId')

    const asset = await this.db.one<AssetRow>(
      `select id::text as id, org_id::text as org_id, name, mime, object_key, mode, status, text, json
         from vision_assets where id = $1`,
      [assetId]
    )
    if (!asset) return { skipped: true }

    try {
      await this.db.query(
        `update vision_assets set status = 'recognizing', progress = 30, updated_at = now() where id = $1`,
        [assetId]
      )
      const buffer = await this.storage.get(asset.object_key)
      const result = await this.llm.vision(
        `data:${asset.mime};base64,${buffer.toString('base64')}`,
        (asset.mode as 'invoice' | 'general' | 'table') ?? 'general'
      )
      await this.db.query(
        `update vision_assets
            set status = 'done', progress = 100, text = $2, json = $3::jsonb, error = null, updated_at = now()
          where id = $1`,
        [assetId, result.text, JSON.stringify(result.json ?? {})]
      )
      return { assetId, model: result.model }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const finalAttempt = job.attempts >= job.max_attempts
      await this.db.query(
        `update vision_assets set status = $2, error = $3, progress = $4, updated_at = now() where id = $1`,
        [assetId, finalAttempt ? 'failed' : 'queued', message, finalAttempt ? 0 : 10]
      )
      throw error
    }
  }
}

function sanitize(name: string): string {
  return name.replace(/[^\w.\u4e00-\u9fa5-]+/g, '_').slice(0, 80)
}
