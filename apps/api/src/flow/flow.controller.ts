import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import type { Response } from 'express'
import { AuthPrincipal, CurrentUser, Roles } from '../auth/decorators'
import { ApproveDto, LaunchRunDto } from './flow.dto'
import { FlowService } from './flow.service'

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

@ApiTags('flow')
@ApiBearerAuth()
@Controller('flow')
export class FlowController {
  constructor(private readonly flow: FlowService) {}

  @Get('templates')
  templates(@CurrentUser() user: AuthPrincipal) {
    return this.flow.listTemplates(user.orgId)
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthPrincipal) {
    return this.flow.stats(user.orgId)
  }

  @Roles('editor')
  @Post('runs')
  launch(@CurrentUser() user: AuthPrincipal, @Body() dto: LaunchRunDto) {
    return this.flow.launch(user.orgId, user.id, dto.templateKey, dto.input ?? {})
  }

  @Get('runs')
  list(@CurrentUser() user: AuthPrincipal, @Query('limit') limit?: string) {
    return this.flow.listRuns(user.orgId, Number(limit) || 30)
  }

  @Get('runs/:id')
  detail(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.flow.getRun(user.orgId, id)
  }

  /** SSE 进度推送：基于数据库版本号轮询，跨进程部署同样可用 */
  @Get('runs/:id/events')
  async events(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Res() response: Response
  ) {
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    response.setHeader('Cache-Control', 'no-cache, no-transform')
    response.setHeader('Connection', 'keep-alive')
    response.setHeader('X-Accel-Buffering', 'no')
    response.flushHeaders?.()

    let closed = false
    let lastRev = -1
    let lastStatus = ''
    response.on('close', () => {
      closed = true
    })

    while (!closed) {
      try {
        const run = await this.flow.getRun(user.orgId, id)
        const rev = Number((run as { rev: number }).rev)
        const status = String((run as { status: string }).status)
        if (rev !== lastRev || status !== lastStatus) {
          lastRev = rev
          lastStatus = status
          response.write(`event: snapshot\ndata: ${JSON.stringify(run)}\n\n`)
        }
        if (TERMINAL.has(status)) {
          response.write(`event: end\ndata: ${JSON.stringify({ status })}\n\n`)
          break
        }
      } catch (error) {
        response.write(
          `event: error\ndata: ${JSON.stringify({ message: error instanceof Error ? error.message : String(error) })}\n\n`
        )
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 800))
    }

    response.end()
  }

  @Roles('editor')
  @Post('runs/:id/approve')
  approve(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() dto: ApproveDto
  ) {
    return this.flow.approve(user.orgId, user.id, id, dto.stepKey, dto.decision, dto.note ?? '')
  }

  @Roles('editor')
  @Post('runs/:id/steps/:stepKey/retry')
  retry(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Param('stepKey') stepKey: string
  ) {
    return this.flow.retryStep(user.orgId, id, stepKey)
  }

  @Roles('editor')
  @Post('runs/:id/cancel')
  cancel(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    return this.flow.cancel(user.orgId, id)
  }
}
