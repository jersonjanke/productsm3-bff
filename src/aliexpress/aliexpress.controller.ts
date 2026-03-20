import { Controller, Post, Get, Body, Query } from '@nestjs/common';
import { AliexpressService } from './aliexpress.service';
import { ImportSingleDto } from './dto/import-single.dto';
import { ImportBulkDto } from './dto/import-bulk.dto';
import { ApifyStatusDto } from './dto/apify-status.dto';

@Controller('aliexpress')
export class AliexpressController {
  constructor(private readonly aliexpressService: AliexpressService) {}

  /**
   * POST /api/aliexpress/import/single
   * Importa um único produto AliExpress.
   * Se APIFY_API_TOKEN estiver configurado, retorna { pending: true, runIds, productId }
   * e o frontend deve fazer polling em /import/apify-status.
   */
  @Post('import/single')
  importSingle(@Body() dto: ImportSingleDto) {
    return this.aliexpressService.importSingle(dto.url);
  }

  /**
   * POST /api/aliexpress/import/bulk
   * Importa múltiplos produtos AliExpress.
   */
  @Post('import/bulk')
  importBulk(@Body() dto: ImportBulkDto) {
    return this.aliexpressService.importBulk(dto.urls);
  }

  /**
   * GET /api/aliexpress/import/apify-status?runIds=...&productId=...
   * Verifica o status de um run Apify e retorna o produto quando concluído.
   */
  @Get('import/apify-status')
  getApifyStatus(@Query() query: ApifyStatusDto) {
    const runIds =
      query.runIds ?? (query as unknown as Record<string, string>)['runId'];
    return this.aliexpressService.getApifyStatus(runIds, query.productId);
  }
}
