import { Body, Controller, Delete, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthPrincipal, CurrentUser, Roles } from '../auth/decorators'
import { StorageService } from '../storage/storage.service'
import { VisionService } from './vision.service'

@ApiTags('vision')
@ApiBearerAuth()
@Controller('vision')
export class VisionController {
  constructor(
    private readonly vision: VisionService,
    private readonly storage: StorageService
  ) {}

  @Roles('editor')
  @Post('assets')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 * 1024 * 1024 } }))
  upload(
    @CurrentUser() user: AuthPrincipal,
    @UploadedFile() file: Express.Multer.File,
    @Body('mode') mode?: string
  ) {
    if (!file) throw new Error('请上传 file 字段')
    const normalized = (mode === 'invoice' || mode === 'table' ? mode : 'general') as
      | 'invoice'
      | 'table'
      | 'general'
    return this.vision.upload(user.orgId, user.id, file, normalized)
  }

  @Get('assets')
  list(@CurrentUser() user: AuthPrincipal, @Query('limit') limit?: string) {
    return this.vision.list(user.orgId, Number(limit) || 50)
  }

  @Get('assets/:id')
  detail(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.vision.get(user.orgId, id)
  }

  /** 原图预览（鉴权后代理读取对象存储，不暴露存储地址） */
  @Get('assets/:id/file')
  async file(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Res() response: Response
  ) {
    const { mime, buffer } = await this.vision.readFile(user.orgId, id)
    response.setHeader('Content-Type', mime)
    response.setHeader('Cache-Control', 'private, max-age=60')
    response.send(buffer)
  }

  @Roles('editor')
  @Post('assets/:id/retry')
  retry(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.vision.retry(user.orgId, id)
  }

  @Roles('editor')
  @Post('assets/:id/writeback')
  writeback(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body('target') target?: 'kb' | 'flow'
  ) {
    return this.vision.writeback(user.orgId, user.id, id, target === 'flow' ? 'flow' : 'kb')
  }

  @Roles('editor')
  @Delete('assets/:id')
  remove(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.vision.remove(user.orgId, id)
  }
}
