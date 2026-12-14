import { Injectable, Logger } from '@nestjs/common'
import { DatabaseService } from '../db/database.service'
import type { AuthPrincipal } from '../auth/decorators'

export interface AuditEntry {
  orgId?: string | null
  actor?: AuthPrincipal
  action: string
  resourceType: string
  resourceId?: string | null
  method?: string
  path?: string
  statusCode?: number
  ip?: string
  durationMs?: number
  detail?: Record<string, unknown>
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name)

  constructor(private readonly db: DatabaseService) {}

  /** 审计写入不阻塞主流程，失败只记日志 */
  record(entry: AuditEntry): void {
    void this.db
      .query(
        `insert into audit_logs
           (org_id, actor_id, actor_email, action, resource_type, resource_id,
            method, path, status_code, ip, duration_ms, detail)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          entry.orgId ?? null,
          entry.actor?.id ?? null,
          entry.actor?.email ?? null,
          entry.action,
          entry.resourceType,
          entry.resourceId ?? null,
          entry.method ?? null,
          entry.path ?? null,
          entry.statusCode ?? null,
          entry.ip ?? null,
          entry.durationMs ?? null,
          JSON.stringify(entry.detail ?? {})
        ]
      )
      .catch((error) =>
        this.logger.warn(`审计写入失败：${error instanceof Error ? error.message : error}`)
      )
  }

  async list(orgId: string, limit = 50): Promise<Record<string, unknown>[]> {
    return this.db.query(
      `select id::text as id, actor_email, action, resource_type, resource_id,
              method, path, status_code, ip, duration_ms, detail, created_at
         from audit_logs
        where org_id = $1
        order by created_at desc
        limit $2`,
      [orgId, Math.min(Math.max(limit, 1), 200)]
    )
  }
}
