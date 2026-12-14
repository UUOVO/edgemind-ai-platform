import { Module } from '@nestjs/common'
import { FlowModule } from '../flow/flow.module'
import { KbModule } from '../kb/kb.module'
import { VisionController } from './vision.controller'
import { VisionService } from './vision.service'

@Module({
  imports: [KbModule, FlowModule],
  controllers: [VisionController],
  providers: [VisionService],
  exports: [VisionService]
})
export class VisionModule {}
