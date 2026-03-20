import { Product, Platform, ImportResult } from '../types/product.types'
import * as cheerio from 'cheerio'

export abstract class BaseImporter {
  abstract platform: Platform

  abstract importSingle(url: string): Promise<Product>
  abstract importBulk(urls: string[]): Promise<ImportResult>

  protected extractUniversal(html: string, _url: string): Partial<Product> {
    const $ = cheerio.load(html)

    const ogTitle = $('meta[property="og:title"]').attr('content') || ''
    const ogDesc =
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      ''
    const ogImage =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[property="og:image:url"]').attr('content') ||
      ''
    const ogPrice =
      $('meta[property="product:price:amount"]').attr('content') ||
      $('meta[property="og:price:amount"]').attr('content') ||
      $('meta[property="twitter:data1"]').attr('content') ||
      ''

    let jsonLd: Record<string, unknown> = {}
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const raw = $(el).html() || ''
        const parsed = JSON.parse(raw)
        const items = Array.isArray(parsed) ? parsed : [parsed]
        for (const item of items) {
          if (item['@type'] === 'Product') {
            jsonLd = item
            break
          }
        }
      } catch {}
    })

    const title = this.cleanText((jsonLd.name as string) || ogTitle || '')
    const description = this.cleanText((jsonLd.description as string) || ogDesc || '')

    const jsonLdImages: string[] = Array.isArray(jsonLd.image)
      ? (jsonLd.image as string[])
      : jsonLd.image
        ? [jsonLd.image as string]
        : []
    const images = this.normalizeImages([...jsonLdImages, ogImage])

    let price = 0
    if (jsonLd.offers) {
      const offers = jsonLd.offers as Record<string, unknown>
      const raw =
        offers.price ??
        (Array.isArray(offers)
          ? (offers[0] as Record<string, unknown>).price
          : undefined)
      price = parseFloat(String(raw ?? '0')) || 0
      if (!price && offers.lowPrice) price = parseFloat(String(offers.lowPrice)) || 0
    }
    if (!price && ogPrice) price = this.parsePrice(ogPrice)

    const sku = (jsonLd.sku as string) || undefined
    const barcode =
      (jsonLd.gtin as string) || (jsonLd.gtin13 as string) || undefined
    const category = (jsonLd.category as string) || undefined

    return { title, description, images, price, sku, barcode, category }
  }

  protected cleanText(text: string): string {
    return text
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  protected parsePrice(priceStr: string): number {
    if (!priceStr) return 0
    const cleaned = priceStr.replace(/[^\d.,]/g, '')
    if (cleaned.includes('.') && cleaned.includes(',')) {
      const lastDot = cleaned.lastIndexOf('.')
      const lastComma = cleaned.lastIndexOf(',')
      if (lastDot > lastComma) {
        return parseFloat(cleaned.replace(/,/g, '')) || 0
      } else {
        return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0
      }
    }
    if (cleaned.includes(',') && !cleaned.includes('.')) {
      return parseFloat(cleaned.replace(',', '.')) || 0
    }
    return parseFloat(cleaned) || 0
  }

  protected normalizeImages(images: string[]): string[] {
    return images
      .map(img => {
        if (!img) return ''
        if (img.startsWith('//')) return `https:${img}`
        return img
      })
      .filter(img => img.startsWith('http') && img.length > 10)
      .map(img => img.split('?')[0])
      .filter((img, i, arr) => arr.indexOf(img) === i)
  }
}
