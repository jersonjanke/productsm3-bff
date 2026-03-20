import { Injectable } from '@nestjs/common';
import { AliExpressImporter } from '../common/lib/aliexpress-importer';
import {
  startDualRun,
  getApifyRunResult,
  extractAliexpressId,
} from '../common/lib/aliexpress-apify';
import { Product } from '../common/types/product.types';

@Injectable()
export class AliexpressService {
  private readonly importer = new AliExpressImporter();

  // ─── Importação single ────────────────────────────────────────────────────
  async importSingle(
    url: string,
  ): Promise<
    | { pending: true; runIds: string; productId: string }
    | { success: true; product: Product }
  > {
    const idMatch =
      url.match(/item\/(\d+)\.html/) || url.match(/\/(\d+)\.html/);
    const productId = idMatch?.[1];

    // Apify: assíncrono quando token disponível
    if (productId && process.env.APIFY_API_TOKEN) {
      const { playwright, epctex } = await startDualRun(productId);
      const runIds = [playwright, epctex].filter(Boolean).join(',');
      if (runIds) {
        return { pending: true, runIds, productId };
      }
    }

    // Síncrono: DS API → ScraperAPI → fallback mínimo
    const product = await this.importer.importSingle(url);
    return { success: true, product };
  }

  // ─── Importação bulk ──────────────────────────────────────────────────────
  async importBulk(urls: string[]): Promise<
    | {
        pending: true;
        runs: Array<{ runId: string; productId: string }>;
        total: number;
        runsStarted: number;
        skipped: number;
      }
    | { success: boolean; products: Product[]; errors: string[]; total: number }
  > {
    const aliUrls = urls.filter((u) => u.includes('aliexpress.com'));

    if (aliUrls.length > 0 && process.env.APIFY_API_TOKEN) {
      const runs = await Promise.all(
        aliUrls.map(async (url) => {
          const productId = extractAliexpressId(url);
          if (!productId) return null;
          try {
            const { playwright, epctex } = await startDualRun(productId);
            const runIds = [playwright, epctex].filter(Boolean).join(',');
            return runIds ? { runId: runIds, productId } : null;
          } catch {
            return null;
          }
        }),
      );

      const validRuns = runs.filter(Boolean) as Array<{
        runId: string;
        productId: string;
      }>;
      return {
        pending: true,
        runs: validRuns,
        total: urls.length,
        runsStarted: validRuns.length,
        skipped: aliUrls.length - validRuns.length,
      };
    }

    const result = await this.importer.importBulk(urls);
    return result;
  }

  // ─── Polling status Apify ─────────────────────────────────────────────────
  async getApifyStatus(
    runIdsParam: string,
    productId: string,
  ): Promise<{
    status: 'running' | 'succeeded' | 'failed';
    product?: Product;
    error?: string;
  }> {
    const runIds = runIdsParam.split(',').filter(Boolean);

    const results = await Promise.all(
      runIds.map((id) => getApifyRunResult(id, productId)),
    );

    const anyRunning = results.some((r) => r.status === 'running');
    const firstSuccess = results.find((r) => r.status === 'succeeded');
    const allFailed = results.every((r) => r.status === 'failed');

    if (!firstSuccess && anyRunning) {
      return { status: 'running' };
    }

    if (allFailed || (!firstSuccess && !anyRunning)) {
      return {
        status: 'failed',
        error:
          'Todas as estratégias de importação falharam. Tente novamente ou verifique a URL.',
      };
    }

    return { status: 'succeeded', product: firstSuccess!.product };
  }
}
