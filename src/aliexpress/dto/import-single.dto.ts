import { IsString, IsUrl } from 'class-validator'

export class ImportSingleDto {
  @IsString()
  @IsUrl()
  url: string
}
