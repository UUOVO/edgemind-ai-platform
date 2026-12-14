import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Reflector } from '@nestjs/core'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { AuthService } from './auth.service'
import { AuthPrincipal, IS_PUBLIC_KEY } from './decorators'

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      method: string
      headers: Record<string, string | undefined>
      user?: AuthPrincipal
    }>()

    if (request.method === 'OPTIONS') return true

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ])

    const apiKey = request.headers['x-api-key']
    if (apiKey) {
      const principal = await this.auth.resolveApiKey(apiKey)
      if (principal) {
        request.user = principal
        return true
      }
      throw new UnauthorizedException('API Key 无效')
    }

    const header = request.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      if (isPublic) return true
      throw new UnauthorizedException('缺少访问令牌')
    }

    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string
        email: string
        name?: string
        orgId: string
        role: string
      }>(header.slice(7), { secret: this.config.jwt.secret })

      request.user = {
        id: payload.sub,
        email: payload.email,
        displayName: payload.name ?? payload.email,
        orgId: payload.orgId,
        orgName: '',
        role: payload.role
      }
      return true
    } catch {
      if (isPublic) return true
      throw new UnauthorizedException('访问令牌无效或已过期')
    }
  }
}
