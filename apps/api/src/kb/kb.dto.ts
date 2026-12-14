import { Type } from 'class-transformer'
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateNested
} from 'class-validator'

export class AskDto {
  @IsString()
  @MinLength(1)
  question: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  topK?: number

  @IsOptional()
  @IsBoolean()
  rerank?: boolean

  @IsOptional()
  @IsBoolean()
  mmr?: boolean

  @IsOptional()
  @IsBoolean()
  stream?: boolean
}

export class SearchDto {
  @IsString()
  @MinLength(1)
  query: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  topK?: number

  @IsOptional()
  @IsBoolean()
  rerank?: boolean

  @IsOptional()
  @IsBoolean()
  mmr?: boolean
}

export class TextDocumentDto {
  @IsString()
  @MinLength(1)
  name: string

  @IsString()
  @MinLength(1)
  text: string
}

export class EvalCaseDto {
  @IsOptional()
  @IsString()
  id?: string

  @IsString()
  @MinLength(1)
  question: string

  @IsOptional()
  @IsArray()
  expectedDocNames?: string[]

  @IsOptional()
  @IsArray()
  expectedKeywords?: string[]
}

export class CreateDatasetDto {
  @IsString()
  @MinLength(1)
  name: string

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EvalCaseDto)
  cases: EvalCaseDto[]
}

export class RunEvalDto {
  @IsOptional()
  @IsString()
  datasetId?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  topK?: number

  @IsOptional()
  @IsBoolean()
  rerank?: boolean

  @IsOptional()
  @IsBoolean()
  withAnswer?: boolean

  @IsOptional()
  @IsBoolean()
  withJudge?: boolean
}
