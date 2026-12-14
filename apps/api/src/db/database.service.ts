import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { existsSync, mkdirSync } from 'node:fs'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { MIGRATIONS } from './migrations'

type Row = Record<string, unknown>

/** PGlite 的最小结构，避免动态 import 的类型私有字段冲突 */
interface PgliteLike {
  waitReady?: Promise<void>
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
  exec(sql: string): Promise<unknown>
  close(): Promise<void>
}

/**
 * 统一数据库访问层：
 * - 配置 DATABASE_URL 时使用 node-postgres（线上 / Docker）
 * - 未配置时使用 PGlite（WASM PostgreSQL 16，本地零依赖运行，含 pgvector）
 * 两种驱动共享同一套 SQL 与迁移，保证行为一致。
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name)
  private pool?: import('pg').Pool
  private lite?: PgliteLike
  private ready = false

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async onModuleInit(): Promise<void> {
    await this.connect()
    await this.migrate()
    this.ready = true
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end().catch(() => undefined)
    await this.lite?.close().catch(() => undefined)
  }

  get driver(): 'postgres' | 'pglite' {
    return this.pool ? 'postgres' : 'pglite'
  }

  isReady(): boolean {
    return this.ready
  }

  private async connect(): Promise<void> {
    if (this.config.database.url) {
      const { Pool } = await import('pg')
      this.pool = new Pool({
        connectionString: this.config.database.url,
        max: 10,
        idleTimeoutMillis: 30_000
      })
      await this.pool.query('select 1')
      this.logger.log('已连接 PostgreSQL（DATABASE_URL）')
      return
    }

    const dir = this.config.database.pgliteDir
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const { PGlite } = await import('@electric-sql/pglite')
    const { vector } = await import('@electric-sql/pglite-pgvector')
    const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
    this.lite = new PGlite({ dataDir: dir, extensions: { vector, pg_trgm } }) as unknown as PgliteLike
    await this.lite?.waitReady
    this.logger.log(`已启动 PGlite（${dir}）`)
  }

  private async migrate(): Promise<void> {
    await this.exec(`create table if not exists _migrations (
      id text primary key,
      applied_at timestamptz not null default now()
    )`)

    for (const migration of MIGRATIONS) {
      const applied = await this.one<{ id: string }>('select id from _migrations where id = $1', [
        migration.id
      ])
      if (applied) continue

      const sql = migration.sql.replaceAll('__EMBED_DIM__', String(this.config.embedDim))
      this.logger.log(`执行迁移 ${migration.id}`)
      await this.exec(sql)
      await this.query('insert into _migrations (id) values ($1)', [migration.id])
    }
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (this.pool) {
      const result = await this.pool.query(sql, params as unknown[])
      return result.rows as T[]
    }
    const result = await this.lite!.query(sql, params as unknown[])
    return result.rows as T[]
  }

  async one<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params)
    return rows[0] ?? null
  }

  async exec(sql: string): Promise<void> {
    if (this.pool) {
      await this.pool.query(sql)
      return
    }
    await this.lite!.exec(sql)
  }

  /** 将 JS 数组转成 pgvector 的文本表示 */
  static vectorLiteral(values: number[]): string {
    return `[${values.map((value) => (Number.isFinite(value) ? value.toFixed(6) : '0')).join(',')}]`
  }
}
