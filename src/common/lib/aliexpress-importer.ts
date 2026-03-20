import axios from 'axios'
import * as cheerio from 'cheerio'
import { Product, ProductVariant, ImportResult } from '../types/product.types'
import { BaseImporter } from './base-importer'
import { fetchProductFromDsApi } from './aliexpress-ds-api'

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
  'Cache-Control': 'no-cache',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1',
}

export class AliExpressImporter extends BaseImporter {
  platform = 'aliexpress' as const

  async importSingle(url: string): Promise<Product> {
    const urlPrice = this.extractPriceFromUrl(url)
    const idMatch = url.match(/item\/(\d+)\.html/) || url.match(/\/(\d+)\.html/)
    const productId = idMatch?.[1]

    // 1. AliExpress DS API (oficial, gratuita)
    if (productId) {
      try {
        const dsProduct = await fetchProductFromDsApi(productId)
        if (dsProduct) {
          if (!dsProduct.price && urlPrice) dsProduct.price = urlPrice
          console.log('[AliExpress] DS API success')
          return dsProduct
        }
      } catch (err) {
        console.warn(
          '[AliExpress] DS API failed:',
          err instanceof Error ? err.message : err,
        )
      }
    }

    // 2. ScraperAPI (fallback pago)
    const canonicalUrl = productId
      ? `https://www.aliexpress.com/item/${productId}.html`
      : url

    let html: string | null = null
    try {
      html = await this.fetchHtml(canonicalUrl)
    } catch (err) {
      console.warn(
        '[AliExpress] ScraperAPI failed:',
        err instanceof Error ? err.message : err,
      )
    }

    if (html && !this.isFullyBlocked(html)) {
      return this.parseHtml(html, url, urlPrice, productId)
    }

    // 3. Último recurso — dados mínimos da URL
    return this.minimalProduct(url, urlPrice, productId)
  }

  async fetchHtml(url: string): Promise<string> {
    const scraperKey = process.env.SCRAPERAPI_KEY
    let fetchUrl = url
    if (scraperKey) {
      fetchUrl = `http://api.scraperapi.com?api_key=${scraperKey}&url=${encodeURIComponent(url)}&render=true&country_code=br&wait=8000&device_type=desktop`
      console.log('[AliExpress] ScraperAPI render+wait')
    }

    const { data } = await axios.get(fetchUrl, {
      timeout: scraperKey ? 90000 : 20000,
      headers: scraperKey ? ({} as Record<string, string>) : BROWSER_HEADERS,
      maxRedirects: 5,
    })

    return data as string
  }

  private isFullyBlocked(html: string): boolean {
    return (
      html.length < 5000 ||
      html.includes('robot') ||
      html.includes('captcha') ||
      (html.includes('403') && html.length < 10000)
    )
  }

  private parseHtml(
    html: string,
    url: string,
    urlPrice: number,
    productId?: string,
  ): Product {
    const $ = cheerio.load(html)

    const title = this.cleanText(
      this.extractJsonField(html, 'subject') ||
        $('meta[property="og:title"]').attr('content') ||
        $('h1[data-pl="product-title"]').first().text() ||
        $('h1').first().text() ||
        'Produto AliExpress',
    )

    let price = urlPrice
    if (!price) {
      const formatted =
        this.extractJsonField(html, 'formatedActivityPrice') ||
        this.extractJsonField(html, 'formatedPrice') ||
        this.extractJsonField(html, 'formatedMaxActivityPrice')
      if (formatted) price = this.parsePrice(formatted)
    }
    if (!price) {
      const metaPrice =
        $('meta[property="product:price:amount"]').attr('content') ||
        $('meta[property="og:price:amount"]').attr('content') ||
        $('[class*="price--currentPriceText"]').first().text() ||
        $('[class*="price-default--current"]').first().text()
      if (metaPrice) price = this.parsePrice(metaPrice)
    }
    if (!price) {
      for (const pat of [
        /"minActivityAmount"\s*:\s*\{\s*"value"\s*:\s*"?([\d.,]+)"?/,
        /"minAmount"\s*:\s*\{\s*"value"\s*:\s*"?([\d.,]+)"?/,
        /"activityAmount"\s*:\s*\{\s*"value"\s*:\s*"?([\d.,]+)"?/,
        /"salePrice"\s*:\s*\{\s*"value"\s*:\s*"?([\d.,]+)"?/,
      ]) {
        const m = html.match(pat)
        if (m) {
          price = this.parsePrice(m[1])
          if (price > 0) break
        }
      }
    }

    let images: string[] = []
    const imgListMatch = html.match(/"imagePathList"\s*:\s*(\[[^\]]+\])/)
    if (imgListMatch) {
      try {
        images = this.normalizeImages(JSON.parse(imgListMatch[1]) as string[])
      } catch {}
    }
    if (images.length === 0) {
      $('meta[property="og:image"]').each((_, el) => {
        const src = $(el).attr('content')
        if (src) images.push(src)
      })
      images = this.normalizeImages(images)
    }

    let description: string | undefined = $('script[type="application/ld+json"]')
      .toArray()
      .map(el => {
        try {
          return JSON.parse($(el).html() || '')
        } catch {
          return null
        }
      })
      .find(j => j?.description)?.description

    if (!description) {
      const ogDesc =
        $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content')
      if (ogDesc && ogDesc.length > 20) description = this.cleanText(ogDesc)
    }

    let category = ''
    const breadcrumbMatch = html.match(/"breadCrumbPathList"\s*:\s*(\[[\s\S]*?\])\s*[,}]/)
    if (breadcrumbMatch) {
      try {
        const crumbs = JSON.parse(breadcrumbMatch[1]) as Array<{ name: string }>
        const filtered = crumbs
          .map(c => c.name?.trim())
          .filter(n => n && !/^(home|início|inicio|aliexpress)$/i.test(n))
        category = filtered[filtered.length - 1] || ''
      } catch {}
    }
    if (!category) {
      category =
        this.extractJsonField(html, 'categoryName') ||
        $('meta[property="og:category"]').attr('content') ||
        ''
    }

    let tags: string[] = ['aliexpress']
    const keywordsRaw =
      this.extractJsonField(html, 'keywords') ||
      $('meta[name="keywords"]').attr('content') ||
      ''
    if (keywordsRaw) {
      const kwTags = keywordsRaw
        .split(/[,;]/)
        .map(t => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 8)
      if (kwTags.length > 0) tags = [...kwTags, 'aliexpress']
    }

    const variants = this.extractVariants(html, price)

    return {
      title,
      description,
      images,
      price,
      cost_price: 0,
      sku: productId,
      category: category || undefined,
      tags,
      status: 'draft',
      variants: variants.length > 0 ? variants : undefined,
      source_platform: 'aliexpress',
      source_url: url,
    }
  }

  private extractPriceFromUrl(url: string): number {
    try {
      const u = new URL(url)
      const npi = u.searchParams.get('pdp_npi')
      if (!npi) return 0
      const parts = decodeURIComponent(npi).split('!')
      const sale = parts[3] ? parseFloat(parts[3]) : 0
      const orig = parts[2] ? parseFloat(parts[2]) : 0
      return sale > 0 ? sale : orig
    } catch {
      return 0
    }
  }

  private extractVariants(html: string, basePrice: number): ProductVariant[] {
    try {
      const startIdx = html.indexOf('"productSKUPropertyList"')
      if (startIdx === -1) return []
      const arrStart = html.indexOf('[', startIdx)
      if (arrStart === -1) return []

      let depth = 0,
        arrEnd = -1
      for (let i = arrStart; i < Math.min(html.length, arrStart + 80000); i++) {
        if (html[i] === '[') depth++
        else if (html[i] === ']') {
          depth--
          if (depth === 0) {
            arrEnd = i
            break
          }
        }
      }
      if (arrEnd === -1) return []

      const skuProps = JSON.parse(html.substring(arrStart, arrEnd + 1)) as Array<{
        skuPropertyName: string
        skuPropertyValues: Array<{
          propertyValueDisplayName: string
          propertyValueDefinitionName?: string
          skuPropertyImagePath?: string
        }>
      }>

      const groups = skuProps
        .filter(p => p.skuPropertyValues?.length > 0)
        .map(p => ({
          name: p.skuPropertyName,
          values: p.skuPropertyValues
            .map(v => ({
              label: v.propertyValueDisplayName || v.propertyValueDefinitionName || '',
              imageUrl: v.skuPropertyImagePath,
            }))
            .filter(v => v.label),
        }))
        .filter(g => g.values.length > 0)

      if (groups.length === 0) return []

      const labelGroups = groups.map(g => g.values.map(v => v.label))
      const imageByLabel = new Map<string, string>()
      for (const v of groups[0]?.values ?? []) {
        if (v.imageUrl) imageByLabel.set(v.label, v.imageUrl)
      }

      return this.crossProduct(labelGroups)
        .slice(0, 200)
        .map(combo => ({
          title: combo.join(' / '),
          price: basePrice || 0,
          cost_price: 0,
          option1: combo[0],
          option2: combo[1],
          option3: combo[2],
          image_url: imageByLabel.get(combo[0]) || undefined,
        }))
    } catch {
      return []
    }
  }

  private minimalProduct(url: string, price: number, productId?: string): Product {
    return {
      title: 'Produto AliExpress',
      description: undefined,
      images: [],
      price,
      cost_price: 0,
      sku: productId,
      tags: ['aliexpress'],
      status: 'draft',
      source_platform: 'aliexpress',
      source_url: url,
    }
  }

  private extractJsonField(html: string, field: string): string | null {
    const m = html.match(new RegExp(`"${field}"\\s*:\\s*"([^"]+)"`))
    return m ? m[1] : null
  }

  private crossProduct(groups: string[][]): string[][] {
    if (groups.length === 0) return []
    return groups.reduce<string[][]>(
      (acc, g) => acc.flatMap(prev => g.map(item => [...prev, item])),
      [[]],
    )
  }

  async importBulk(urls: string[]): Promise<ImportResult> {
    const results: Product[] = []
    const errors: string[] = []
    for (let i = 0; i < urls.length; i += 3) {
      const batch = urls.slice(i, i + 3)
      const settled = await Promise.allSettled(batch.map(u => this.importSingle(u)))
      for (let j = 0; j < settled.length; j++) {
        const r = settled[j]
        if (r.status === 'fulfilled') results.push(r.value)
        else
          errors.push(
            `${batch[j]}: ${r.reason instanceof Error ? r.reason.message : 'Erro'}`,
          )
      }
      if (i + 3 < urls.length) await new Promise(r => setTimeout(r, 1500))
    }
    return { success: errors.length === 0, products: results, errors, total: urls.length }
  }
}
