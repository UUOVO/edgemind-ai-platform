import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { DatabaseService } from '../db/database.service'
import { JobQueueService } from '../jobs/job-queue.service'
import type { JobRecord } from '../jobs/job.types'
import { LlmService } from '../llm/llm.service'
import { StorageService } from '../storage/storage.service'
import { parseDocument } from './parser'
import { chunkPages } from './chunker'

export interface UploadFileLike {
  originalname: string
  mimetype: string
  size: number
  buffer: Buffer
}

interface DocumentRow {
  id: string
  org_id: string
  name: string
  mime: string
  object_key: string | null
  status: string
  source: string
}

const EMBED_BATCH = 16
const INSERT_BATCH = 50

@Injectable()
export class IngestService implements OnModuleInit {
  private readonly logger = new Logger(IngestService.name)

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService,
    private readonly llm: LlmService,
    private readonly storage: StorageService,
    private readonly jobs: JobQueueService
  ) {}

  onModuleInit(): void {
    this.jobs.register('kb.ingest', (job) => this.handle(job))
  }

  async createFromUpload(orgId: string, userId: string, file: UploadFileLike): Promise<Record<string, unknown>> {
    if (file.size > this.config.uploadMaxBytes) {
      throw new NotFoundException(`文件超过 ${Math.round(this.config.uploadMaxBytes / 1024 / 1024)}MB 限制`)
    }
    const objectKey = `${orgId}/documents/${Date.now()}-${sanitize(file.originalname)}`
    await this.storage.put(objectKey, file.buffer, file.mimetype)

    const doc = await this.db.one<{ id: string }>(
      `insert into documents (org_id, name, mime, size, status, stage, progress, object_key, source, created_by)
       values ($1, $2, $3, $4, 'queued', '排队中', 0, $5, 'upload', $6)
       returning id`,
      [orgId, file.originalname, file.mimetype || 'application/octet-stream', file.size, objectKey, userId]
    )
    await this.jobs.enqueue('kb.ingest', { documentId: doc!.id }, { orgId, maxAttempts: 3 })
    return this.getDocument(orgId, doc!.id)
  }

  async createFromText(
    orgId: string,
    userId: string | null,
    name: string,
    text: string,
    source: 'text' | 'vision' = 'text',
    metadata: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    const buffer = Buffer.from(text, 'utf8')
    const objectKey = `${orgId}/documents/${Date.now()}-${sanitize(name)}`
    await this.storage.put(objectKey, buffer, 'text/plain')

    const doc = await this.db.one<{ id: string }>(
      `insert into documents (org_id, name, mime, size, status, stage, progress, object_key, source, metadata, created_by)
       values ($1, $2, 'text/plain', $3, 'queued', '排队中', 0, $4, $5, $6::jsonb, $7)
       returning id`,
      [orgId, name, buffer.byteLength, objectKey, source, JSON.stringify(metadata), userId]
    )
    await this.jobs.enqueue('kb.ingest', { documentId: doc!.id }, { orgId, maxAttempts: 3 })
    return this.getDocument(orgId, doc!.id)
  }

  async reindex(orgId: string, documentId: string): Promise<Record<string, unknown>> {
    const doc = await this.db.one<DocumentRow>(
      'select id::text as id, org_id::text as org_id, name, mime, object_key, status, source from documents where id = $1 and org_id = $2',
      [documentId, orgId]
    )
    if (!doc) throw new NotFoundException('文档不存在')
    await this.db.query('delete from chunks where document_id = $1', [documentId])
    await this.db.query(
      `update documents set status = 'queued', stage = '重新排队', progress = 0, error = null, chunk_count = 0, updated_at = now()
        where id = $1`,
      [documentId]
    )
    await this.jobs.enqueue('kb.ingest', { documentId }, { orgId, maxAttempts: 3 })
    return this.getDocument(orgId, documentId)
  }

  async getDocument(orgId: string, documentId: string): Promise<Record<string, unknown>> {
    const doc = await this.db.one(
      `select id::text as id, name, mime, size, pages, text_length, chunk_count, status, stage, progress,
              error, source, embed_model, embed_dim, metadata, created_at, updated_at
         from documents where id = $1 and org_id = $2`,
      [documentId, orgId]
    )
    if (!doc) throw new NotFoundException('文档不存在')
    return doc
  }

  async handle(job: JobRecord): Promise<unknown> {
    const documentId = String(job.payload.documentId ?? '')
    if (!documentId) throw new Error('任务缺少 documentId')

    const doc = await this.db.one<DocumentRow>(
      `select id::text as id, org_id::text as org_id, name, mime, object_key, status, source
         from documents where id = $1`,
      [documentId]
    )
    if (!doc) {
      this.logger.warn(`文档已删除，跳过入库任务：${documentId}`)
      return { skipped: true }
    }
    if (!doc.object_key) throw new Error('文档缺少对象存储键')

    try {
      await this.updateDoc(documentId, { status: 'parsing', stage: '解析文档', progress: 10 })
      const buffer = await this.storage.get(doc.object_key)
      const parsed = await parseDocument(buffer, doc.mime, doc.name)

      await this.updateDoc(documentId, { status: 'chunking', stage: '切分知识块', progress: 30 })
      const drafts = chunkPages(parsed.pages)
      if (!drafts.length) throw new Error('解析后没有有效正文')

      await this.db.query('delete from chunks where document_id = $1', [documentId])
      const chunkIds = await this.insertChunks(doc.org_id, documentId, drafts)

      await this.updateDoc(documentId, {
        status: 'embedding',
        stage: `向量化 0/${drafts.length}`,
        progress: 45,
        chunk_count: drafts.length,
        pages: parsed.pages.length,
        text_length: parsed.pages.join('\n').length
      })

      const { model, dim } = await this.embedAll(doc.org_id, documentId, drafts, chunkIds)

      await this.db.query(
        `update documents
            set status = 'ready', stage = '可检索', progress = 100, error = null,
                embed_model = $2, embed_dim = $3, updated_at = now()
          where id = $1`,
        [documentId, model, dim]
      )
      return { documentId, chunks: drafts.length, model, dim }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const finalAttempt = job.attempts >= job.max_attempts
      if (finalAttempt) {
        await this.updateDoc(documentId, { status: 'failed', stage: '入库失败', error: message })
      } else {
        await this.updateDoc(documentId, { stage: `重试中（${job.attempts}/${job.max_attempts}）：${message}`, error: message })
      }
      throw error
    }
  }

  private async updateDoc(
    documentId: string,
    patch: Record<string, string | number | null>
  ): Promise<void> {
    const entries = Object.entries(patch)
    const sets = entries.map(([key], index) => `${key} = $${index + 2}`)
    await this.db.query(
      `update documents set ${sets.join(', ')}, updated_at = now() where id = $1`,
      [documentId, ...entries.map(([, value]) => value)]
    )
  }

  private async insertChunks(
    orgId: string,
    documentId: string,
    drafts: { idx: number; page: number; content: string; tokenLen: number }[]
  ): Promise<Map<number, string>> {
    const ids = new Map<number, string>()
    for (let offset = 0; offset < drafts.length; offset += INSERT_BATCH) {
      const batch = drafts.slice(offset, offset + INSERT_BATCH)
      const params: unknown[] = [orgId, documentId]
      const values = batch.map((draft) => {
        params.push(draft.idx, draft.page, draft.content, draft.tokenLen)
        const base = params.length - 3
        return `($1, $2, $${base}, $${base + 1}, $${base + 2}, $${base + 3})`
      })
      const rows = await this.db.query<{ id: string; idx: number }>(
        `insert into chunks (org_id, document_id, idx, page, content, token_len)
         values ${values.join(',')}
         returning id::text as id, idx`,
        params
      )
      for (const row of rows) ids.set(Number(row.idx), row.id)
    }
    return ids
  }

  private async embedAll(
    orgId: string,
    documentId: string,
    drafts: { idx: number; content: string }[],
    chunkIds: Map<number, string>
  ): Promise<{ model: string; dim: number }> {
    await this.db.query('delete from embeddings where document_id = $1', [documentId])
    let model = ''
    let dim = this.config.embedDim

    for (let offset = 0; offset < drafts.length; offset += EMBED_BATCH) {
      const batch = drafts.slice(offset, offset + EMBED_BATCH)
      const result = await this.llm.embed(batch.map((draft) => draft.content))
      model = result.model
      dim = result.dim

      const params: unknown[] = []
      const values = batch.map((draft, index) => {
        const vector = result.vectors[index]
        if (!vector) throw new Error(`向量化返回数量不足：batch=${batch.length}, got=${result.vectors.length}`)
        params.push(orgId, chunkIds.get(draft.idx), documentId, model, dim, DatabaseService.vectorLiteral(vector))
        const base = params.length - 5
        return `($${base}, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::vector)`
      })
      await this.db.query(
        `insert into embeddings (org_id, chunk_id, document_id, model, dim, vec)
         values ${values.join(',')}`,
        params
      )

      const done = Math.min(offset + batch.length, drafts.length)
      const progress = 45 + Math.round((done / drafts.length) * 50)
      await this.updateDoc(documentId, {
        stage: `向量化 ${done}/${drafts.length}`,
        progress: Math.min(progress, 95)
      })
    }

    return { model, dim }
  }
}

function sanitize(name: string): string {
  return name.replace(/[^\w.\u4e00-\u9fa5-]+/g, '_').slice(0, 80)
}
