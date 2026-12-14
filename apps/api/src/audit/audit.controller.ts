import { Controller, Get, Query } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthPrincipal, CurrentUser, Roles } from '../auth/decorators'
import { AuditService } from './audit.service'

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Roles('admin')
  @Get('logs')
  list(@CurrentUser() user: AuthPrincipal, @Query('limit') limit?: string) {
    return this.audit.list(user.orgId, Number(limit) || 50)
  }
}
