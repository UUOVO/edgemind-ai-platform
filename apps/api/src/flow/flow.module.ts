import { Module } from '@nestjs/common'
import { KbModule } from '../kb/kb.module'
import { FlowController } from './flow.controller'
import { FlowService } from './flow.service'

@Module({
  imports: [KbModule],
  controllers: [FlowController],
  providers: [FlowService],
  exports: [FlowService]
})
export class FlowModule {}
