import { Body, Controller, Get, Post } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthService } from './auth.service'
import { LoginDto, LogoutDto, RefreshDto, RegisterDto, SwitchOrgDto } from './auth.dto'
import { AuthPrincipal, CurrentUser, Public } from './decorators'

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto)
  }

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password, dto.orgId)
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken)
  }

  @Post('logout')
  logout(@Body() dto: LogoutDto) {
    return this.auth.logout(dto.refreshToken)
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthPrincipal) {
    return this.auth.profile(user.id)
  }

  @ApiBearerAuth()
  @Post('switch-org')
  switchOrg(@CurrentUser() user: AuthPrincipal, @Body() dto: SwitchOrgDto) {
    return this.auth.switchOrg(user.id, dto.orgId)
  }
}
