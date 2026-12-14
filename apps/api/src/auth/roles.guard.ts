import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthPrincipal, IS_PUBLIC_KEY, ROLES_KEY } from './decorators'
import { hasRole } from './password'

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ])
    if (isPublic) return true

    const required = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass()
    ])
    if (!required?.length) return true

    const request = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>()
    const user = request.user
    if (!user) throw new ForbiddenException('未认证')
    if (!hasRole(user.role, required)) {
      throw new ForbiddenException(`需要 ${required.join(' / ')} 角色，当前为 ${user.role}`)
    }
    return true
  }
}
