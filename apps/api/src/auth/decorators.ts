import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common'

export interface AuthPrincipal {
  id: string
  email: string
  displayName: string
  orgId: string
  orgName: string
  role: string
  viaApiKey?: boolean
}

export const IS_PUBLIC_KEY = 'isPublic'
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)

export const ROLES_KEY = 'roles'
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles)

export const CurrentUser = createParamDecorator(
  (data: keyof AuthPrincipal | undefined, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>()
    const user = request.user
    if (!user) return undefined
    return data ? user[data] : user
  }
)

export interface RequestWithUser {
  user?: AuthPrincipal
  userAgent?: string
  ip?: string
  method: string
  path: string
}
