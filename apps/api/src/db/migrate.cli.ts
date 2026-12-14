import { NestFactory } from '@nestjs/core'
import { DatabaseModule } from './database.module'
import { DatabaseService } from './database.service'
import { APP_CONFIG, type AppConfig } from '../config/app-config'

/** 独立的迁移入口：pnpm migrate */
async function main() {
  const app = await NestFactory.createApplicationContext(DatabaseModule, { logger: ['log', 'warn', 'error'] })
  const db = app.get(DatabaseService)
  const config = app.get<AppConfig>(APP_CONFIG)
  await db.query('select 1')
  console.log(`迁移完成：driver=${db.driver}, embedDim=${config.embedDim}`)
  await app.close()
}

main().catch((error) => {
  console.error('迁移失败：', error)
  process.exit(1)
})
