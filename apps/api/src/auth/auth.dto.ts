import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator'

export class RegisterDto {
  @IsEmail()
  email: string

  @IsString()
  @MinLength(8)
  password: string

  @IsOptional()
  @IsString()
  displayName?: string

  @IsOptional()
  @IsString()
  orgName?: string
}

export class LoginDto {
  @IsEmail()
  email: string

  @IsString()
  password: string

  @IsOptional()
  @IsString()
  orgId?: string
}

export class RefreshDto {
  @IsString()
  refreshToken: string
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  refreshToken?: string
}

export class SwitchOrgDto {
  @IsString()
  orgId: string
}
