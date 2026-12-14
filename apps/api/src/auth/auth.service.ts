import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { APP_CONFIG, AppConfig } from '../config/app-config'
import { DatabaseService } from '../db/database.service'
import type { AuthPrincipal } from './decorators'
import { hashPassword, randomToken, sha256, verifyPassword } from './password'

interface UserRow {
  id: string
  email: string
  display_name: string
  password_hash: string
  status: string
}

interface MembershipRow {
  org_id: string
  org_name: string
  org_slug: string
  role: string
}

export interface AuthResult {
  accessToken: string
  refreshToken: string
  expiresIn: number
  user: AuthPrincipal
  orgs: { id: string; name: string; slug: string; role: string }[]
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: DatabaseService,
    private readonly jwt: JwtService
  ) {}

  private async memberships(userId: string): Promise<MembershipRow[]> {
    return this.db.query<MembershipRow>(
      `select m.org_id::text as org_id, o.name as org_name, o.slug as org_slug, m.role
         from memberships m
         join orgs o on o.id = m.org_id
        where m.user_id = $1
        order by m.created_at asc`,
      [userId]
    )
  }

  private async issue(user: UserRow, memberships: MembershipRow[], orgId?: string): Promise<AuthResult> {
    const active = memberships.find((item) => item.org_id === orgId) ?? memberships[0]
    if (!active) throw new UnauthorizedException('账号未加入任何组织')

    const principal: AuthPrincipal = {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      orgId: active.org_id,
      orgName: active.org_name,
      role: active.role
    }

    const accessToken = await this.jwt.signAsync(
      {
        sub: user.id,
        email: user.email,
        name: user.display_name,
        orgId: active.org_id,
        role: active.role
      },
      { expiresIn: this.config.jwt.accessTtlSeconds }
    )

    const refreshToken = randomToken()
    const expiresAt = new Date(Date.now() + this.config.jwt.refreshTtlSeconds * 1000)
    await this.db.query(
      `insert into refresh_tokens (user_id, token_hash, expires_at) values ($1, $2, $3)`,
      [user.id, sha256(refreshToken), expiresAt.toISOString()]
    )

    return {
      accessToken,
      refreshToken,
      expiresIn: this.config.jwt.accessTtlSeconds,
      user: principal,
      orgs: memberships.map((item) => ({
        id: item.org_id,
        name: item.org_name,
        slug: item.org_slug,
        role: item.role
      }))
    }
  }

  async register(input: {
    email: string
    password: string
    displayName?: string
    orgName?: string
  }): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase()
    if (!email.includes('@')) throw new BadRequestException('邮箱格式不正确')
    if (input.password.length < 8) throw new BadRequestException('密码至少 8 位')

    const existing = await this.db.one<{ id: string }>('select id from users where email = $1', [email])
    if (existing) throw new ConflictException('该邮箱已注册')

    const orgName = input.orgName?.trim() || `${input.displayName ?? email.split('@')[0]} 的组织`
    const slugBase = orgName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24)
    const slug = `${slugBase || 'org'}-${randomToken(3)}`

    const org = await this.db.one<{ id: string }>(
      'insert into orgs (name, slug) values ($1, $2) returning id',
      [orgName, slug]
    )
    const user = await this.db.one<UserRow>(
      `insert into users (email, password_hash, display_name)
       values ($1, $2, $3)
       returning id, email, display_name, password_hash, status`,
      [email, await hashPassword(input.password), input.displayName?.trim() || email.split('@')[0]]
    )
    await this.db.query(
      'insert into memberships (org_id, user_id, role) values ($1, $2, $3)',
      [org!.id, user!.id, 'owner']
    )

    return this.issue(user!, await this.memberships(user!.id))
  }

  async login(email: string, password: string, orgId?: string): Promise<AuthResult> {
    const user = await this.db.one<UserRow>(
      'select id, email, display_name, password_hash, status from users where email = $1',
      [email.trim().toLowerCase()]
    )
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new UnauthorizedException('邮箱或密码不正确')
    }
    if (user.status !== 'active') throw new UnauthorizedException('账号已被禁用')

    await this.db.query('update users set last_login_at = now() where id = $1', [user.id])
    return this.issue(user, await this.memberships(user.id), orgId)
  }

  async refresh(refreshToken: string): Promise<AuthResult> {
    const hash = sha256(refreshToken)
    const row = await this.db.one<{ id: string; user_id: string; expires_at: string; revoked_at: string | null }>(
      'select id, user_id::text as user_id, expires_at::text as expires_at, revoked_at::text as revoked_at from refresh_tokens where token_hash = $1',
      [hash]
    )
    if (!row || row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
      throw new UnauthorizedException('刷新令牌无效或已过期')
    }
    await this.db.query('update refresh_tokens set revoked_at = now() where id = $1', [row.id])

    const user = await this.db.one<UserRow>(
      'select id, email, display_name, password_hash, status from users where id = $1',
      [row.user_id]
    )
    if (!user || user.status !== 'active') throw new UnauthorizedException('账号不可用')
    return this.issue(user, await this.memberships(user.id))
  }

  async logout(refreshToken?: string): Promise<{ ok: true }> {
    if (refreshToken) {
      await this.db.query(
        'update refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null',
        [sha256(refreshToken)]
      )
    }
    return { ok: true }
  }

  async switchOrg(userId: string, orgId: string): Promise<AuthResult> {
    const memberships = await this.memberships(userId)
    if (!memberships.some((item) => item.org_id === orgId)) {
      throw new UnauthorizedException('无权访问该组织')
    }
    const user = await this.db.one<UserRow>(
      'select id, email, display_name, password_hash, status from users where id = $1',
      [userId]
    )
    if (!user) throw new UnauthorizedException('账号不存在')
    return this.issue(user, memberships, orgId)
  }

  async profile(userId: string): Promise<{ user: Omit<AuthPrincipal, 'orgId' | 'orgName' | 'role'>; orgs: { id: string; name: string; slug: string; role: string }[] }> {
    const user = await this.db.one<{ id: string; email: string; display_name: string }>(
      'select id::text as id, email, display_name from users where id = $1',
      [userId]
    )
    if (!user) throw new UnauthorizedException('账号不存在')
    const memberships = await this.memberships(userId)
    return {
      user: { id: user.id, email: user.email, displayName: user.display_name },
      orgs: memberships.map((item) => ({
        id: item.org_id,
        name: item.org_name,
        slug: item.org_slug,
        role: item.role
      }))
    }
  }

  async resolveApiKey(rawKey: string): Promise<AuthPrincipal | null> {
    const row = await this.db.one<{ id: string; name: string; org_id: string; org_name: string; role: string }>(
      `select k.id::text as id, k.name, k.org_id::text as org_id, o.name as org_name, m.role
         from api_keys k
         join orgs o on o.id = k.org_id
         left join memberships m on m.org_id = k.org_id
        where k.key_hash = $1 and k.revoked_at is null
        limit 1`,
      [sha256(rawKey)]
    )
    if (!row) return null
    await this.db.query('update api_keys set last_used_at = now() where id = $1', [row.id])
    return {
      id: row.id,
      email: `apikey:${row.name}`,
      displayName: row.name,
      orgId: row.org_id,
      orgName: row.org_name,
      role: row.role ?? 'editor',
      viaApiKey: true
    }
  }
}
