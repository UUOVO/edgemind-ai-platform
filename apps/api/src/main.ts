import { Logger, ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { json, urlencoded } from 'express'
import { AppModule } from './app.module'
import { APP_CONFIG, type AppConfig } from './config/app-config'
import { DatabaseService } from './db/database.service'
import { seedAll } from './db/seed'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  const config = app.get<AppConfig>(APP_CONFIG)
  const logger = new Logger('Bootstrap')

  app.setGlobalPrefix('api')
  app.enableCors({
    origin: true,
    credentials: true,
    exposedHeaders: ['Content-Disposition']
  })
  app.use(json({ limit: '10mb' }))
  app.use(urlencoded({ extended: true, limit: '10mb' }))
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false })
  )
  app.enableShutdownHooks()

  const swagger = new DocumentBuilder()
    .setTitle('EdgeMind 企业级 AI 平台 API')
    .setDescription('知识库 RAG / 工作流 Agent / 多模态识别，多租户 + RBAC')
    .setVersion(config.version)
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
    .build()
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swagger))

  // 必须先 init：确保 DatabaseService 完成连接与迁移，再写入种子数据
  await app.init()

  const db = app.get(DatabaseService)
  const seed = await seedAll(db, config)
  logger.log(`默认租户已就绪：${seed.orgId}`)
  logger.log(
    `模型：${config.provider} / chat=${config.provider === 'glm' ? config.glm.chatModel : config.ollama.chatModel} / embed=${config.embedDim}d`
  )

  await app.listen(config.port, '0.0.0.0')
  logger.log(`API 已启动：http://127.0.0.1:${config.port}/api，文档 /api/docs`)
  logger.log(`初始化账号：${config.seed.adminEmail} / ${config.seed.adminPassword}`)
}

bootstrap().catch((error) => {
  console.error('启动失败：', error)
  process.exit(1)
})
