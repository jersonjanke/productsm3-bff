/**
 * AliExpress DS (Dropshipping) API
 *
 * Env vars:
 *   ALIEXPRESS_APP_KEY    — App Key (open.aliexpress.com)
 *   ALIEXPRESS_APP_SECRET — App Secret (open.aliexpress.com)
 */

import axios from 'axios'
import * as crypto from 'crypto'
import { Product, ProductVariant } from '../types/product.types'

const DS_API_ENDPOINT = 'https://api-sg.aliexpress.com/sync'

interface DsApiParams {
  method: string
  app_key: string
  timestamp: string
  sign_method: string
  product_id: string
  target_currency: string
  target_language: string
  [key: string]: string
}

function generateSign(params: DsApiParams, secret: string): string {
  const sorted = Object.keys(params).sort()
  let str = secret
  for (const key of sorted) str += key + params[key]
  str += secret
  return crypto.createHash('md5').update(str).digest('hex').toUpperCase()
}

function nowTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').split('.')[0]
}

export async function fetchProductFromDsApi(
  productId: string,
  currency = 'BRL',
  language = 'pt_BR',
): Promise<Product | null> {
  const appKey = process.env.ALIEXPRESS_APP_KEY
  const appSecret = process.env.ALIEXPRESS_APP_SECRET
  if (!appKey || !appSecret) return null

  const params: DsApiParams = {
    method: 'aliexpress.ds.product.get',
    app_key: appKey,
    timestamp: nowTimestamp(),
    sign_method: 'md5',
    product_id: productId,
    target_currency: currency,
    target_language: language,
  }

  const sign = generateSign(params, appSecret)
  const body = new URLSearchParams({ ...params, sign }).toString()

  const { data } = await axios.post(DS_API_ENDPOINT, body, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15000,
  })

  const result = data?.aliexpress_ds_product_get_response?.result
  if (!result) {
    console.warn('[AliExpress DS API] No result:', JSON.stringify(data).substring(0, 300))
    return null
  }

  return parseDsApiResult(result, productId)
}

function parseDsApiResult(
  result: Record<string, unknown>,
  productId: string,
): Product {
  const base = result.ae_item_base_info_dto as Record<string, unknown> | undefined

  const title = String(base?.subject || 'Produto AliExpress')

  const category =
    String(base?.first_level_category_name || base?.second_level_category_name || '') ||
    undefined

  const actDto = base?.activity_price_currency_dto as Record<string, unknown> | undefined
  const origDto = base?.original_price_currency_dto as Record<string, unknown> | undefined
  const priceRaw =
    actDto?.activity_amount ||
    origDto?.original_amount ||
    base?.activity_price ||
    base?.original_price ||
    '0'
  const price = parseFloat(String(priceRaw).replace(',', '.')) || 0

  const media = result.ae_multimedia_info_dto as Record<string, unknown> | undefined
  const images = String(media?.image_urls || '')
    .split(';')
    .map(u => u.trim())
    .filter(u => u.startsWith('http'))
    .map(u => u.split('?')[0])

  const propsArr = result.ae_item_properties as Array<Record<string, unknown>> | undefined
  const description =
    Array.isArray(propsArr) && propsArr.length > 0
      ? propsArr.map(p => `${p.attr_name}: ${p.attr_value}`).join('\n')
      : undefined

  const skusInfo = result.ae_skus_info_dto as Record<string, unknown> | undefined
  const skuList = (skusInfo?.ae_sku_info_d_t_os as Record<string, unknown>)
    ?.ae_sku_info_d_t_o as Array<Record<string, unknown>> | undefined

  const variants: ProductVariant[] = []
  if (Array.isArray(skuList)) {
    for (const sku of skuList.slice(0, 200)) {
      const propsStr = String(sku.sku_attr || '')
      const salePriceDto = sku.offer_sale_price_currency_dto as
        | Record<string, unknown>
        | undefined
      const skuPrice =
        parseFloat(
          String(salePriceDto?.offer_sale_price || sku.sku_price || price).replace(',', '.'),
        ) || price

      const props = propsStr
        .split(';')
        .map(p => {
          const labelPart = p.split('#')[1] || p
          return labelPart.split(':')[1]?.trim() || labelPart.trim()
        })
        .filter(Boolean)

      variants.push({
        title: props.join(' / ') || String(sku.sku_id || ''),
        price: skuPrice,
        cost_price: 0,
        option1: props[0],
        option2: props[1],
        option3: props[2],
        sku: String(sku.sku_id || ''),
      })
    }
  }

  const keywordsRaw = String(base?.keywords || '')
  const tags = keywordsRaw
    ? [
        ...keywordsRaw
          .split(',')
          .map(t => t.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 8),
        'aliexpress',
      ]
    : ['aliexpress']

  return {
    title,
    description,
    images,
    price,
    cost_price: 0,
    sku: productId,
    category,
    tags,
    status: 'draft',
    variants: variants.length > 0 ? variants : undefined,
    source_platform: 'aliexpress',
    source_url: `https://www.aliexpress.com/item/${productId}.html`,
  }
}
