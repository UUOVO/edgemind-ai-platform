import { Module } from '@nestjs/common'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { AuditInterceptor } from './audit/audit.interceptor'
import { AuditModule } from './audit/audit.module'
import { AuthModule } from './auth/auth.module'
import { JwtAuthGuard } from './auth/jwt-auth.guard'
import { RolesGuard } from './auth/roles.guard'
import { DatabaseModule } from './db/database.module'
import { FlowModule } from './flow/flow.module'
import { JobsModule } from './jobs/jobs.module'
import { KbModule } from './kb/kb.module'
import { LlmModule } from './llm/llm.module'
import { StorageModule } from './storage/storage.module'
import { SystemModule } from './system/system.module'
import { UsersModule } from './users/users.module'
import { VisionModule } from './vision/vision.module'

@Module({
  imports: [
    DatabaseModule,
    LlmModule,
    StorageModule,
    JobsModule,
    AuthModule,
    AuditModule,
    SystemModule,
    UsersModule,
    KbModule,
    FlowModule,
    VisionModule
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }
  ]
})
export class AppModule {}
