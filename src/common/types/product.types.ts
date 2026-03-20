export type Platform =
  | 'shopify'
  | 'aliexpress'
  | 'shein'
  | 'alibaba'
  | 'temu'
  | 'shopee'
  | 'google_shopping'
  | 'csv'

export type ProductStatus = 'draft' | 'active' | 'published' | 'archived'

export interface ProductVariant {
  id?: string
  product_id?: string
  title: string
  sku?: string
  barcode?: string
  price: number
  cost_price?: number
  weight?: number
  weight_unit?: string
  inventory_quantity?: number
  option1?: string
  option2?: string
  option3?: string
  image_url?: string
}

export interface Product {
  id?: string
  source_platform?: Platform
  source_url?: string
  title: string
  description?: string
  images: string[]
  price: number
  cost_price?: number
  sku?: string
  barcode?: string
  weight?: number
  weight_unit?: string
  category?: string
  tags?: string[]
  status: ProductStatus
  variants?: ProductVariant[]
}

export interface ImportResult {
  success: boolean
  products: Product[]
  errors: string[]
  total: number
}
