/**
 * AliExpress via Apify Playwright Scraper
 *
 * Env vars:
 *   APIFY_API_TOKEN — Token da conta Apify (Settings → Integrations)
 */

import axios from 'axios'
import { Product, ProductVariant } from '../types/product.types'

const ACTOR_PLAYWRIGHT = 'apify~playwright-scraper'
const ACTOR_EPCTEX = 'epctex~aliexpress-scraper'
const APIFY_BASE = 'https://api.apify.com/v2'

export function extractAliexpressId(url: string): string | null {
  const match = url.match(/\/item\/(\d+)(?:\.html)?/)
  return match?.[1] ?? null
}

export function normalizeAliexpressUrl(url: string): string {
  const id = extractAliexpressId(url)
  if (!id) return url
  return `https://www.aliexpress.com/item/${id}.html`
}

const PAGE_FUNCTION = `
async function pageFunction(context) {
  const { page, log } = context;

  try {
    await page.waitForLoadState('load', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(4000);

    const result = await page.evaluate(() => {
      var parseVal = function(v) {
        if (!v) return 0;
        var n = (typeof v === 'object') ? (v.value || v.formatedAmount || 0) : v;
        return parseFloat(String(n).replace(/[^0-9.]/g, '')) || 0;
      };

      var rp = (window.runParams && window.runParams.data) ? window.runParams.data : null;
      if (rp && rp.titleModule) {
        var pm = rp.priceModule || {};
        var ig = rp.imageModule || {};
        var sk = rp.skuModule   || {};
        var sp = rp.specsModule || {};

        var price = parseVal(pm.minActivityAmount) || parseVal(pm.minAmount) || parseVal(pm.maxActivityAmount) || 0;

        var images = (ig.imagePathList || []).map(function(u) {
          return u.indexOf('//') === 0 ? 'https:' + u : u;
        }).filter(function(u) { return u.indexOf('http') === 0; });

        var specs = (sp.props || []).map(function(s) {
          var o = {}; o[s.attrName] = s.attrValue; return o;
        });

        var skuOptions = (sk.productSKUPropertyList || []).map(function(o) {
          return {
            id: o.skuPropertyId,
            name: o.skuPropertyName,
            values: (o.skuPropertyValues || []).map(function(v) {
              var photo = v.skuPropertyImagePath || null;
              if (photo && photo.indexOf('//') === 0) photo = 'https:' + photo;
              return { name: v.propertyValueName, displayName: v.propertyValueDisplayName || v.propertyValueName, photo: photo };
            })
          };
        });

        return { _source: 'runParams', title: rp.titleModule.subject || '', price: price, images: images, specs: specs, skuOptions: skuOptions };
      }

      var allScripts = Array.from(document.querySelectorAll('script:not([src])'));
      for (var i = 0; i < allScripts.length; i++) {
        var txt = allScripts[i].textContent || '';
        if (txt.length < 500) continue;
        if (txt.indexOf('"Product"') !== -1 || txt.indexOf('"offers"') !== -1) {
          try {
            var d = JSON.parse(txt);
            if (d.name && d.offers) {
              var imgs2 = [d.image].flat().filter(Boolean).map(function(u) {
                return u.indexOf('//') === 0 ? 'https:' + u : u;
              });
              return { _source: 'json-ld', title: d.name, price: parseVal(d.offers.price || d.offers.lowPrice || 0), images: imgs2, specs: [], skuOptions: [] };
            }
          } catch(_) {}
        }
      }

      var h1 = document.querySelector('h1');
      var title3 = h1 ? h1.textContent.trim() : (document.title || '').split('|')[0].trim();

      var priceEl = document.querySelector('[class*="price--current"]') ||
                    document.querySelector('[class*="product-price"]') ||
                    document.querySelector('[itemprop="price"]');
      var price3 = priceEl ? parseFloat((priceEl.textContent || '0').replace(/[^0-9.]/g, '')) || 0 : 0;

      var imgEls = document.querySelectorAll('img[src*="alicdn.com"]');
      var images3 = Array.from(imgEls).map(function(el) { return el.src || ''; }).filter(function(s) { return s.indexOf('http') === 0; });

      return { _source: 'dom', title: title3, price: price3, images: images3, specs: [], skuOptions: [] };
    });

    if (!result || !result.title) {
      log.error('[AliExpress] Nenhum dado encontrado na página. URL: ' + context.request.url);
      return { error: 'Dados não encontrados' };
    }

    log.info('[AliExpress] Extraído via ' + result._source + ' | title=' + result.title.substring(0, 50) + ' | price=' + result.price + ' | images=' + result.images.length);
    return result;

  } catch(e) {
    log.error('[AliExpress] Erro na pageFunction: ' + e.message);
    return { error: e.message };
  }
}
`

async function startEpctexRun(productId: string): Promise<string | null> {
  const token = process.env.APIFY_API_TOKEN
  if (!token) return null

  const mobileUrl = `https://m.aliexpress.com/item/${productId}.html`
  console.log('[Apify/epctex] Starting run for:', productId)

  try {
    const { data } = await axios.post(
      `${APIFY_BASE}/acts/${ACTOR_EPCTEX}/runs`,
      {
        startUrls: [{ url: mobileUrl }],
        maxItems: 1,
        proxy: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] },
      },
      {
        params: { token, timeout: 120, memory: 1024 },
        timeout: 10000,
        headers: { 'Content-Type': 'application/json' },
      },
    )
    const runId = data?.data?.id
    console.log('[Apify/epctex] Run started:', runId)
    return runId ?? null
  } catch (err) {
    console.warn(
      '[Apify/epctex] Falhou ao iniciar:',
      err instanceof Error ? err.message : err,
    )
    return null
  }
}

export async function startApifyRun(productId: string): Promise<string | null> {
  const token = process.env.APIFY_API_TOKEN
  if (!token) return null

  const productUrl = `https://www.aliexpress.com/item/${productId}.html`
  console.log('[Apify] Starting Playwright run for:', productId)

  const { data } = await axios.post(
    `${APIFY_BASE}/acts/${ACTOR_PLAYWRIGHT}/runs`,
    {
      startUrls: [{ url: productUrl }],
      pageFunction: PAGE_FUNCTION,
      proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] },
      maxPagesPerCrawl: 1,
      pageLoadTimeoutSecs: 45,
      pageFunctionTimeoutSecs: 60,
      waitUntil: 'load',
    },
    {
      params: { token, timeout: 300, memory: 4096 },
      timeout: 12000,
      headers: { 'Content-Type': 'application/json' },
    },
  )

  const runId = data?.data?.id
  console.log('[Apify] Playwright run started:', runId)
  return runId ?? null
}

export async function startDualRun(
  productId: string,
): Promise<{ playwright: string | null; epctex: string | null }> {
  const [playwright, epctex] = await Promise.all([
    startApifyRun(productId),
    startEpctexRun(productId),
  ])
  console.log(
    `[Apify/dual] productId=${productId} playwright=${playwright} epctex=${epctex}`,
  )
  return { playwright, epctex }
}

export async function getApifyRunResult(
  runId: string,
  productId: string,
): Promise<{ status: 'running' | 'succeeded' | 'failed'; product?: Product }> {
  const token = process.env.APIFY_API_TOKEN
  if (!token) return { status: 'failed' }

  const { data: runData } = await axios.get(`${APIFY_BASE}/actor-runs/${runId}`, {
    params: { token },
    timeout: 8000,
  })

  const runStatus: string = runData?.data?.status ?? 'RUNNING'
  console.log('[Apify] Run status:', runId, runStatus)

  if (runStatus === 'RUNNING' || runStatus === 'READY' || runStatus === 'ABORTING') {
    return { status: 'running' }
  }

  if (runStatus !== 'SUCCEEDED') {
    const statusMsg = runData?.data?.statusMessage ?? ''
    const exitCode = runData?.data?.exitCode ?? ''
    console.error(
      `[Apify] Run FAILED | runId=${runId} | status=${runStatus} | msg="${statusMsg}" | exit=${exitCode}`,
    )
    return { status: 'failed' }
  }

  const datasetId: string = runData?.data?.defaultDatasetId
  const { data: dsData } = await axios.get(`${APIFY_BASE}/datasets/${datasetId}/items`, {
    params: { token },
    timeout: 8000,
  })

  if (!Array.isArray(dsData) || dsData.length === 0) {
    console.error('[Apify] Dataset vazio para run:', runId)
    return { status: 'failed' }
  }

  const rawItem = dsData[0] as Record<string, unknown>
  console.log(
    `[Apify] Item keys for ${productId}:`,
    Object.keys(rawItem),
    'source:',
    rawItem._source,
  )

  if (rawItem.error) {
    console.error(`[Apify] Page function error for ${productId}:`, rawItem.error)
    return { status: 'failed' }
  }

  const productUrl = `https://www.aliexpress.com/item/${productId}.html`
  const product = parseApifyItem(rawItem, productId, productUrl)

  const titleLower = (product.title ?? '').toLowerCase().trim()
  const BLOCKED_TITLES = ['aliexpress', 'ae', 'alibaba', 'sign in', 'login', '']
  if (BLOCKED_TITLES.includes(titleLower) || titleLower.startsWith('aliexpress.com')) {
    console.error(
      `[Apify] Redirect detetado — título genérico: "${product.title}". AliExpress bloqueou o scraper.`,
    )
    return { status: 'failed' }
  }

  if (product.price === 0 && (!product.images || product.images.length === 0)) {
    console.error(
      `[Apify] Produto vazio após parsing. Raw:`,
      JSON.stringify(rawItem).substring(0, 800),
    )
    return { status: 'failed' }
  }

  return { status: 'succeeded', product }
}

export async function fetchProductFromApify(productId: string): Promise<Product | null> {
  const runId = await startApifyRun(productId)
  if (!runId) return null

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 10000))
    const result = await getApifyRunResult(runId, productId)
    if (result.status === 'succeeded') return result.product ?? null
    if (result.status === 'failed') return null
  }
  return null
}

interface PlaywrightSkuOption {
  id: number
  name: string
  values: Array<{ name: string; displayName: string; photo?: string | null }>
}

function buildVariantsFromPlaywright(
  skuOptions: PlaywrightSkuOption[],
  basePrice: number,
): ProductVariant[] {
  const groups = skuOptions
    .filter(o => o.values?.length > 0)
    .map(o =>
      o.values.map(v => ({
        label: v.displayName || v.name,
        optionName: o.name,
        photo: v.photo ?? undefined,
      })),
    )

  if (groups.length === 0) return []

  const combinations = groups.reduce<Array<(typeof groups)[0]>>(
    (acc, g) => acc.flatMap(prev => g.map(item => [...prev, item])),
    [[]],
  )

  return combinations.slice(0, 200).map(combo => ({
    title: combo.map(c => c.label).join(' / '),
    price: basePrice,
    cost_price: 0,
    option1: combo[0]?.label,
    option2: combo[1]?.label,
    option3: combo[2]?.label,
    image_url: combo[0]?.photo,
  }))
}

function parseApifyItem(
  item: Record<string, unknown>,
  productId: string,
  productUrl: string,
): Product {
  const parsePrice = (v: unknown): number => {
    if (typeof v === 'number') return v
    if (typeof v === 'string') {
      return parseFloat(v.replace(/[^0-9.,]/g, '').replace(',', '.')) || 0
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      return parsePrice(o.value ?? o.formatedAmount ?? 0)
    }
    return 0
  }

  const toImageArr = (v: unknown): string[] => {
    if (!Array.isArray(v)) return []
    return (v as unknown[])
      .map(i => {
        if (typeof i === 'string') return i.startsWith('//') ? 'https:' + i : i
        return ((i as Record<string, unknown>)?.url as string) ?? ''
      })
      .filter(u => typeof u === 'string' && u.startsWith('http'))
  }

  if (
    item._source === 'runParams' ||
    item._source === 'dom' ||
    item._source === 'json-ld'
  ) {
    const title = String(item.title || 'Produto AliExpress')
    const price = parsePrice(item.price)
    const images = toImageArr(item.images)
    const skuOptions = Array.isArray(item.skuOptions)
      ? (item.skuOptions as PlaywrightSkuOption[])
      : []
    const specs = Array.isArray(item.specs)
      ? (item.specs as Array<Record<string, string>>)
      : []

    const description =
      specs.length > 0
        ? specs
            .map(s => {
              const [k, v] = Object.entries(s)[0] ?? []
              return k && v ? `${k}: ${v}` : null
            })
            .filter(Boolean)
            .join('\n')
        : undefined

    const variants = buildVariantsFromPlaywright(skuOptions, price)
    const titleWords = title
      .toLowerCase()
      .split(/\s+/)
      .filter(w => w.length > 3)
      .slice(0, 6)

    return {
      title,
      description,
      images,
      price,
      cost_price: 0,
      sku: productId,
      tags: [...new Set([...titleWords, 'aliexpress'])],
      status: 'draft',
      variants: variants.length > 0 ? variants : undefined,
      source_platform: 'aliexpress',
      source_url: productUrl,
    }
  }

  // Formato legacy epctex
  interface EpctexPrice {
    skuId: string
    price: string
    discountPrice: string
  }

  const title = String(item.title || item.name || item.productTitle || 'Produto AliExpress')

  let price = 0
  const prices = Array.isArray(item.prices) ? (item.prices as EpctexPrice[]) : []
  const discounts = prices.map(p => parsePrice(p.discountPrice)).filter(v => v > 0)
  if (discounts.length > 0) price = Math.min(...discounts)
  if (price === 0) {
    const normals = prices.map(p => parsePrice(p.price)).filter(v => v > 0)
    if (normals.length > 0) price = Math.min(...normals)
  }
  if (price === 0)
    price = parsePrice(
      item.price ?? item.salePrice ?? item.originalPrice ?? item.minPrice ?? 0,
    )

  const images =
    toImageArr(item.photos).length > 0
      ? toImageArr(item.photos)
      : toImageArr(item.images ?? item.imageUrls ?? item.productImages ?? [])

  const specs = Array.isArray(item.specs)
    ? (item.specs as Array<Record<string, string>>)
    : []
  const description =
    specs.length > 0
      ? specs
          .map(s => {
            const [k, v] = Object.entries(s)[0] ?? []
            return k && v ? `${k}: ${v}` : null
          })
          .filter(Boolean)
          .join('\n')
      : typeof item.description === 'string'
        ? item.description
        : undefined

  const category =
    Array.isArray(item.categories) && (item.categories as string[]).length > 0
      ? (item.categories as string[])[0]
      : typeof item.category === 'string'
        ? item.category
        : undefined

  const skuOptions = Array.isArray(item.skuOptions)
    ? (item.skuOptions as PlaywrightSkuOption[])
    : []
  const variants = buildVariantsFromPlaywright(skuOptions, price)
  const titleWords = title
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length > 3)
    .slice(0, 6)

  return {
    title,
    description,
    images,
    price,
    cost_price: 0,
    sku: productId,
    category,
    tags: [...new Set([...titleWords, 'aliexpress'])],
    status: 'draft',
    variants: variants.length > 0 ? variants : undefined,
    source_platform: 'aliexpress',
    source_url: productUrl,
  }
}
