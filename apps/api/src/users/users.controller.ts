import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { IsEmail, IsIn, IsOptional, IsString, MinLength } from 'class-validator'
import { AuthPrincipal, CurrentUser, Roles } from '../auth/decorators'
import { hashPassword } from '../auth/password'
import { DatabaseService } from '../db/database.service'

class CreateUserDto {
  @IsEmail()
  email: string

  @IsString()
  @MinLength(8)
  password: string

  @IsOptional()
  @IsString()
  displayName?: string

  @IsIn(['admin', 'editor', 'viewer'])
  role: 'admin' | 'editor' | 'viewer'
}

class UpdateRoleDto {
  @IsIn(['owner', 'admin', 'editor', 'viewer'])
  role: 'owner' | 'admin' | 'editor' | 'viewer'
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  list(@CurrentUser() user: AuthPrincipal) {
    return this.db.query(
      `select u.id::text as id, u.email, u.display_name, m.role, u.status,
              u.last_login_at, m.created_at
         from memberships m
         join users u on u.id = m.user_id
        where m.org_id = $1
        order by m.created_at asc`,
      [user.orgId]
    )
  }

  @Roles('admin')
  @Post()
  async create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase()
    const existing = await this.db.one<{ id: string }>('select id from users where email = $1', [email])
    const userId =
      existing?.id ??
      (
        await this.db.one<{ id: string }>(
          `insert into users (email, password_hash, display_name) values ($1, $2, $3)
           returning id::text as id`,
          [email, await hashPassword(dto.password), dto.displayName?.trim() || email.split('@')[0]]
        )
      )!.id

    await this.db.query(
      `insert into memberships (org_id, user_id, role) values ($1, $2, $3)
       on conflict (org_id, user_id) do update set role = excluded.role`,
      [user.orgId, userId, dto.role]
    )
    return { id: userId, email, role: dto.role }
  }

  @Roles('admin')
  @Patch(':id')
  async updateRole(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto
  ) {
    await this.db.query(
      'update memberships set role = $3 where org_id = $1 and user_id = $2',
      [user.orgId, id, dto.role]
    )
    return { ok: true }
  }

  @Roles('admin')
  @Delete(':id')
  async remove(@CurrentUser() user: AuthPrincipal, @Param('id') id: string) {
    await this.db.query('delete from memberships where org_id = $1 and user_id = $2', [
      user.orgId,
      id
    ])
    return { ok: true }
  }
}
