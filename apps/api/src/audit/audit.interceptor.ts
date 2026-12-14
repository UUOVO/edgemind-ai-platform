import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor
} from '@nestjs/common'
import { Observable, tap } from 'rxjs'
import { AuditService } from './audit.service'
import type { AuthPrincipal } from '../auth/decorators'

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      method: string
      originalUrl?: string
      url: string
      ip?: string
      user?: AuthPrincipal
      params?: Record<string, string>
    }>()
    if (!MUTATING.has(request.method)) return next.handle()

    const startedAt = Date.now()
    const path = (request.originalUrl ?? request.url ?? '').split('?')[0]
    const segments = path.split('/').filter(Boolean)
    const resourceType = segments[1] ?? 'unknown'
    const resourceId = request.params?.id ?? null

    return next.handle().pipe(
      tap({
        next: () =>
          this.audit.record({
            orgId: request.user?.orgId,
            actor: request.user,
            action: `${request.method} ${resourceType}`,
            resourceType,
            resourceId,
            method: request.method,
            path,
            statusCode: 200,
            ip: request.ip,
            durationMs: Date.now() - startedAt
          }),
        error: (error: { status?: number; message?: string }) =>
          this.audit.record({
            orgId: request.user?.orgId,
            actor: request.user,
            action: `${request.method} ${resourceType}`,
            resourceType,
            resourceId,
            method: request.method,
            path,
            statusCode: error?.status ?? 500,
            ip: request.ip,
            durationMs: Date.now() - startedAt,
            detail: { error: error?.message?.slice(0, 300) }
          })
      })
    )
  }
}
