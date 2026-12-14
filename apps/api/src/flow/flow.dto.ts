import { IsBoolean, IsIn, IsObject, IsOptional, IsString } from 'class-validator'

export class LaunchRunDto {
  @IsString()
  templateKey: string

  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>
}

export class ApproveDto {
  @IsString()
  stepKey: string

  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject'

  @IsOptional()
  @IsString()
  note?: string

  @IsOptional()
  @IsBoolean()
  force?: boolean
}
