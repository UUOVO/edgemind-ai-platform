import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthPrincipal, CurrentUser, Roles } from '../auth/decorators'
import { DatabaseService } from '../db/database.service'
import { StorageService } from '../storage/storage.service'
import { AskService } from './ask.service'
import { AskDto, CreateDatasetDto, RunEvalDto, SearchDto, TextDocumentDto } from './kb.dto'
import { EvalService } from './eval.service'
import { IngestService } from './ingest.service'
import { RetrievalService } from './retrieval.service'
import { SAMPLE_DOCS } from './samples'

@ApiTags('kb')
@ApiBearerAuth()
@Controller('kb')
export class KbController {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly ingest: IngestService,
    private readonly retrieval: RetrievalService,
    private readonly ask: AskService,
    private readonly evalService: EvalService
  ) {}

  /* ------------------------------ 文档 ------------------------------ */

  @Roles('editor')
  @Post('documents')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 * 1024 * 1024 } }))
  upload(
    @CurrentUser() user: AuthPrincipal,
    @UploadedFile() file: Express.Multer.File,
    @Body('name') name?: string
  ) {
    if (!file) throw new NotFoundException('请上传 file 字段')
    return this.ingest.createFromUpload(user.orgId, user.id, {
      originalname: name?.trim() || file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      buffer: file.buffer
    })
  }

  @Roles('editor')
  @Post('documents/text')
  createText(@CurrentUser() user: AuthPrincipal, @Body() dto: TextDocumentDto) {
    return this.ingest.createFromText(user.orgId, user.id, dto.name, dto.text)
  }

  @Roles('editor')
  @Post('documents/samples')
  async loadSamples(@CurrentUser() user: AuthPrincipal) {
    const created: unknown[] = []
    for (const sample of SAMPLE_DOCS) {
      created.push(await this.ingest.createFromText(user.orgId, user.id, sample.name, sample.text))
    }
    return { created: created.length, documents: created }
  }

  @Get('documents')
  async listDocuments(
    @CurrentUser() user: AuthPrincipal,
    @Query('status') status?: string,
    @Query('q') keyword?: string
  ) {
    const params: unknown[] = [user.orgId]
    const conditions = ['org_id = $1']
    if (status) {
      params.push(status)
      conditions.push(`status = $${params.length}`)
    }
    if (keyword) {
      params.push(`%${keyword}%`)
      conditions.push(`name ilike $${params.length}`)
    }
    return this.db.query(
      `select id::text as id, name, mime, size, pages, text_length, chunk_count, status, stage,
              progress, error, source, embed_model, embed_dim, metadata, created_at, updated_at
         from documents
        where ${conditions.join(' and ')}
        order by created_at desc`,
      params
    )
  }

  @Get('stats')
  async stats(@CurrentUser() user: AuthPrincipal) {
    const row = await this.db.one<{
      documents: string
      chunks: string
      embeddings: string
      ready: string
      failed: string
    }>(
      `select
         (select count(*) from documents where org_id = $1)::text as documents,
         (select count(*) from chunks where org_id = $1)::text as chunks,
         (select count(*) from embeddings where org_id = $1)::text as embeddings,
         (select count(*) from documents where org_id = $1 and status = 'ready')::text as ready,
         (select count(*) from documents where org_id = $1 and status = 'failed')::text as failed`,
      [user.orgId]
    )
    return {
      documents: Number(row?.documents ?? 0),
      chunks: Number(row?.chunks ?? 0),
      embeddings: Number(row?.embeddings ?? 0),
      ready: Number(row?.ready ?? 0),
      failed: Number(row?.failed ?? 0)
    }
  }

  @Get('documents/:id')
  getDocument(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.ingest.getDocument(user.orgId, id)
  }

  @Get('documents/:id/chunks')
  async chunks(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.db.query(
      `select id::text as id, idx, page, content, token_len
         from chunks where document_id = $1 and org_id = $2 order by idx asc`,
      [id, user.orgId]
    )
  }

  @Roles('editor')
  @Post('documents/:id/reindex')
  reindex(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.ingest.reindex(user.orgId, id)
  }

  @Roles('editor')
  @Delete('documents/:id')
  async remove(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    const doc = await this.db.one<{ object_key: string | null }>(
      'select object_key from documents where id = $1 and org_id = $2',
      [id, user.orgId]
    )
    if (!doc) throw new NotFoundException('文档不存在')
    await this.db.query('delete from documents where id = $1 and org_id = $2', [id, user.orgId])
    if (doc.object_key) await this.storage.delete(doc.object_key)
    return { ok: true }
  }

  /* ------------------------------ 检索 ------------------------------ */

  @Post('search')
  async search(@CurrentUser() user: AuthPrincipal, @Body() dto: SearchDto) {
    const hits = await this.retrieval.search(user.orgId, dto.query, {
      topK: dto.topK ?? 5,
      mmr: dto.mmr ?? false,
      rerank: dto.rerank ?? false
    })
    return {
      query: dto.query,
      hits: hits.map((hit) => ({
        chunkId: hit.chunkId,
        docId: hit.documentId,
        docName: hit.docName,
        page: hit.page,
        idx: hit.idx,
        text: hit.content,
        score: Number(hit.score.toFixed(4)),
        cosine: Number(hit.cosine.toFixed(4)),
        keyword: Number(hit.keyword.toFixed(4)),
        rrf: Number(hit.rrf.toFixed(6))
      }))
    }
  }

  @Post('ask')
  async askQuestion(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: AskDto,
    @Res() response: Response
  ) {
    const options = { topK: dto.topK ?? 5, rerank: dto.rerank, mmr: dto.mmr }

    if (dto.stream === false) {
      const result = await this.ask.answer(user.orgId, dto.question, options)
      response.json(result)
      return
    }

    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    response.setHeader('Cache-Control', 'no-cache, no-transform')
    response.setHeader('Connection', 'keep-alive')
    response.setHeader('X-Accel-Buffering', 'no')
    response.flushHeaders?.()

    let closed = false
    response.on('close', () => {
      closed = true
    })

    try {
      for await (const event of this.ask.stream(user.orgId, dto.question, options)) {
        if (closed) break
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      response.write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`)
    } finally {
      response.end()
    }
  }

  /* ------------------------------ 评测 ------------------------------ */

  @Get('eval/datasets')
  listDatasets(@CurrentUser() user: AuthPrincipal) {
    return this.evalService.listDatasets(user.orgId)
  }

  @Roles('editor')
  @Post('eval/datasets')
  createDataset(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateDatasetDto) {
    return this.evalService.createDataset(user.orgId, dto.name, dto.cases)
  }

  @Roles('editor')
  @Post('eval/datasets/default')
  ensureDefault(@CurrentUser() user: AuthPrincipal) {
    return this.evalService.ensureDefaultDataset(user.orgId)
  }

  @Get('eval/runs')
  listRuns(@CurrentUser() user: AuthPrincipal) {
    return this.evalService.listRuns(user.orgId)
  }

  @Get('eval/runs/:id')
  getRun(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.evalService.getRun(user.orgId, id)
  }

  @Roles('editor')
  @Post('eval/runs')
  runEval(@CurrentUser() user: AuthPrincipal, @Body() dto: RunEvalDto) {
    return this.evalService.run(user.orgId, user.id, dto.datasetId ?? null, {
      topK: dto.topK,
      rerank: dto.rerank,
      withAnswer: dto.withAnswer,
      withJudge: dto.withJudge
    })
  }
}
