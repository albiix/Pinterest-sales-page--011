import { z } from 'zod';
import type { CurrencyCode } from './currency.ts';

export const CATEGORY_SLUG_REGEX = /^[a-z0-9-]+$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export const COUPON_CODE_REGEX = /^[A-Z0-9_-]{2,32}$/;

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(60, 'Max 60 characters'),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required')
    .max(60, 'Max 60 characters')
    .regex(CATEGORY_SLUG_REGEX, 'Use lowercase letters, numbers, and hyphens only'),
  description: z.string().trim().min(1, 'Description is required').max(280, 'Max 280 characters'),
  accentColor: z.string().trim().regex(HEX_COLOR_REGEX, 'Must be a valid 6-digit hex color'),
  sortOrder: z.coerce.number().int().min(0).max(1000),
});

export type CategoryFormValues = z.infer<typeof categorySchema>;

export const productSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120, 'Max 120 characters'),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required')
    .max(120, 'Max 120 characters')
    .regex(CATEGORY_SLUG_REGEX, 'Use lowercase letters, numbers, and hyphens only'),
  subtitle: z.string().trim().min(1, 'Short description is required').max(180, 'Max 180 characters'),
  description: z.string().trim().min(10, 'Enter at least 10 characters').max(2500, 'Max 2500 characters'),
  author: z.string().trim().min(1, 'Author is required').max(80, 'Max 80 characters'),
  productType: z.enum(['ebook', 'bundle']).default('ebook'),
  categoryId: z.string().trim().min(1, 'Select a category').max(128),
  priceInr: z.coerce.number().int().min(0, 'Price must be 0 or greater').max(100000),
  compareAtInr: z.coerce.number().int().min(0).max(100000),
  coverImage: z.string().trim().min(1, 'Cover image is required').max(500),
  previewImagesText: z.string().trim().optional().default(''),
  accentHex: z.string().trim().regex(HEX_COLOR_REGEX, 'Valid 6-digit hex required'),
  pages: z.coerce.number().int().min(1, 'At least 1 page').max(5000),
  recipeCount: z.coerce.number().int().min(1, 'At least 1 recipe').max(2000),
  edition: z.string().trim().min(1, 'Edition is required').max(60),
  fileName: z.string().trim().min(1, 'File name is required').max(120),
  fileSizeLabel: z.string().trim().min(1, 'File size label is required').max(30),
  storagePdfKey: z.string().trim().max(200).optional().default(''),
  bundleProductIds: z.array(z.string()).max(20).optional().default([]),
  published: z.boolean(),
  featured: z.boolean(),
  tableOfContentsText: z.string().trim().min(1, 'Add at least 1 section'),
  sampleRecipesText: z.string().trim().min(1, 'Add at least 1 recipe title'),
});

export type ProductFormValues = z.infer<typeof productSchema>;

export const couponSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Min 2 characters')
    .max(32, 'Max 32 characters')
    .regex(COUPON_CODE_REGEX, 'Use uppercase letters, numbers, hyphens, or underscores'),
  discountType: z.enum(['percent', 'fixed']),
  discountValue: z.coerce.number().int().min(1, 'Must be at least 1').max(50000),
  minOrderInr: z.coerce.number().int().min(0).max(100000),
  active: z.boolean(),
  description: z.string().trim().min(1, 'Description is required').max(160),
});

export type CouponFormValues = z.infer<typeof couponSchema>;

export const checkoutCustomerSchema = z.object({
  customerName: z.string().trim().min(1, 'Enter your name').max(100),
  customerEmail: z.string().trim().email('Enter a valid email address').max(160),
});

export type CheckoutCustomerFormValues = z.infer<typeof checkoutCustomerSchema>;

export const storeSettingsSchema = z.object({
  announcementEnabled: z.boolean(),
  announcementText: z.string().trim().max(160),
  supportEmail: z.string().trim().email('Enter a valid support email').max(160),
});

export type StoreSettingsFormValues = z.infer<typeof storeSettingsSchema>;

export interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  accentColor: string;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductRecord {
  id: string;
  title: string;
  slug: string;
  subtitle: string;
  description: string;
  author: string;
  productType: 'ebook' | 'bundle';
  categoryId: string;
  categoryName: string;
  priceInr: number;
  compareAtInr: number;
  coverImage: string;
  previewImages: string[];
  accentHex: string;
  pages: number;
  recipeCount: number;
  edition: string;
  fileName: string;
  fileSizeLabel: string;
  storagePdfKey: string;
  bundleProductIds: string[];
  published: boolean;
  featured: boolean;
  tableOfContents: string[];
  sampleRecipes: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CouponRecord {
  id: string;
  code: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrderInr: number;
  active: boolean;
  description: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  productIds: string[];
  itemTitles: string[];
  itemCount: number;
  subtotalInr: number;
  discountInr: number;
  couponCode: string;
  totalInr: number;
  currency: CurrencyCode;
  chargedAmountMinor?: number;
  status: 'paid' | 'pending' | 'refunded';
  paymentProvider: 'razorpay' | 'razorpay_test';
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignatureVerified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DownloadLogRecord {
  id: string;
  orderId: string;
  productId: string;
  userId: string;
  fileName: string;
  createdAt?: unknown;
}

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  role?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GuestReceiptRecord {
  orderId: string;
  orderNumber: string;
  receiptToken: string;
  customerName: string;
  customerEmail: string;
  productIds: string[];
  deliverableProductIds?: string[];
  itemTitles: string[];
  totalInr: number;
  currency?: CurrencyCode;
  chargedAmountMinor?: number;
  couponCode: string;
  discountInr: number;
  paymentProvider: 'razorpay' | 'razorpay_test';
  razorpayPaymentId: string;
  createdAtIso: string;
}

export interface StoreSettingsRecord {
  announcementEnabled: boolean;
  announcementText: string;
  supportEmail: string;
  updatedAt?: unknown;
}

