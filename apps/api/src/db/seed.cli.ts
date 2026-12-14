import { NestFactory } from '@nestjs/core'
import { DatabaseModule } from './database.module'
import { DatabaseService } from './database.service'
import { APP_CONFIG, type AppConfig } from '../config/app-config'
import { seedAll } from './seed'

/** 独立的初始化入口：pnpm seed */
async function main() {
  const app = await NestFactory.createApplicationContext(DatabaseModule, { logger: ['log', 'warn', 'error'] })
  const db = app.get(DatabaseService)
  const config = app.get<AppConfig>(APP_CONFIG)
  const result = await seedAll(db, config)
  console.log(
    `初始化完成：orgId=${result.orgId}，管理员=${config.seed.adminEmail}，密码=${config.seed.adminPassword}`
  )
  await app.close()
}

main().catch((error) => {
  console.error('初始化失败：', error)
  process.exit(1)
})
