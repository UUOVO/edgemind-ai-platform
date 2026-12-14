import { Module } from '@nestjs/common'
import { AskService } from './ask.service'
import { EvalService } from './eval.service'
import { IngestService } from './ingest.service'
import { KbController } from './kb.controller'
import { RetrievalService } from './retrieval.service'

@Module({
  controllers: [KbController],
  providers: [IngestService, RetrievalService, AskService, EvalService],
  exports: [IngestService, RetrievalService, AskService, EvalService]
})
export class KbModule {}
