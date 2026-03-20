import { IsArray, IsString, IsUrl, ArrayNotEmpty } from 'class-validator'

export class ImportBulkDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @IsUrl({}, { each: true })
  urls: string[]
}
