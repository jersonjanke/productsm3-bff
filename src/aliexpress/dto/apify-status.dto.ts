import { IsString, IsOptional, IsBooleanString } from 'class-validator'

export class ApifyStatusDto {
  @IsString()
  runIds: string

  @IsString()
  productId: string

  @IsOptional()
  @IsString()
  jobId?: string

  @IsOptional()
  @IsBooleanString()
  bulk?: string
}
