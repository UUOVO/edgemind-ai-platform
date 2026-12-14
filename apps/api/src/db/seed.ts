import { hashPassword } from '../auth/password'
import type { AppConfig } from '../config/app-config'
import type { DatabaseService } from './database.service'
import { TEMPLATES } from '../flow/templates'
import { SAMPLE_CASES } from '../kb/samples'

/**
 * 幂等初始化：默认租户、管理员、流程定义、黄金评测集。
 * 首次启动即可直接登录体验，不需要手工造数据。
 */
export async function seedAll(
  db: DatabaseService,
  config: AppConfig
): Promise<{ orgId: string; createdOrg: boolean; createdAdmin: boolean }> {
  let org = await db.one<{ id: string }>('select id::text as id from orgs order by created_at asc limit 1')
  const createdOrg = !org
  if (!org) {
    org = await db.one<{ id: string }>(
      'insert into orgs (name, slug) values ($1, $2) returning id::text as id',
      [config.seed.orgName, config.seed.orgSlug]
    )
  }

  let admin = await db.one<{ id: string }>('select id::text as id from users where email = $1', [
    config.seed.adminEmail.toLowerCase()
  ])
  const createdAdmin = !admin
  if (!admin) {
    admin = await db.one<{ id: string }>(
      `insert into users (email, password_hash, display_name)
       values ($1, $2, $3) returning id::text as id`,
      [config.seed.adminEmail.toLowerCase(), await hashPassword(config.seed.adminPassword), '平台管理员']
    )
  }

  const membership = await db.one<{ id: string }>(
    'select id from memberships where org_id = $1 and user_id = $2',
    [org!.id, admin!.id]
  )
  if (!membership) {
    await db.query('insert into memberships (org_id, user_id, role) values ($1, $2, $3)', [
      org!.id,
      admin!.id,
      'owner'
    ])
  }

  for (const template of TEMPLATES) {
    await db.query(
      `insert into workflow_definitions (org_id, key, name, description, steps)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict (org_id, key) do nothing`,
      [org!.id, template.key, template.name, template.description, JSON.stringify(template.steps)]
    )
  }

  const dataset = await db.one<{ id: string }>(
    'select id::text as id from eval_datasets where org_id = $1 limit 1',
    [org!.id]
  )
  if (!dataset) {
    await db.query(
      'insert into eval_datasets (org_id, name, cases) values ($1, $2, $3::jsonb)',
      [
        org!.id,
        '默认黄金评测集',
        JSON.stringify(SAMPLE_CASES.map((item, index) => ({ id: `case-${index + 1}`, ...item })))
      ]
    )
  }

  return { orgId: org!.id, createdOrg, createdAdmin }
}
