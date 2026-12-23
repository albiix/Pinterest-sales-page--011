import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import { DEFAULT_COUPONS, DEFAULT_PRODUCTS } from './src/data/seedCatalog.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_EMAIL = 'blazespectermsc@gmail.com';
const EPHEMERAL_SERVER_SECRET = crypto.randomBytes(32).toString('hex');

const PRIVATE_PDF_DIR = path.resolve(__dirname, 'storage', 'private-pdfs');
const PUBLIC_UPLOAD_DIR = path.resolve(__dirname, 'storage', 'public-uploads');
fs.mkdirSync(PRIVATE_PDF_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_UPLOAD_DIR, { recursive: true });

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  idToken: string;
}

interface ResolvedProduct {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  categoryName: string;
  priceInr: number;
  productType: 'ebook' | 'bundle';
  bundleProductIds: string[];
  pages: number;
  recipeCount: number;
  edition: string;
  fileName: string;
  accentHex: string;
  storagePdfKey: string;
  published: boolean;
  tableOfContents: string[];
  sampleRecipes: string[];
  description: string;
}

interface ResolvedCoupon {
  code: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrderInr: number;
  active: boolean;
  description: string;
}

function getSigningSecret(): string {
  return process.env.RAZORPAY_KEY_SECRET?.trim() || EPHEMERAL_SERVER_SECRET;
}

function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

function safeCompareHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signPayloadToken(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyPayloadToken<T>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  if (!safeCompareHex(expectedSig, sig)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function sanitizeFileName(raw: string, ext: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-');
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

function decodeFirestoreValue(val: Record<string, unknown>): unknown {
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val && val.arrayValue && typeof val.arrayValue === 'object') {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] }).values || [];
    return arr.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val && val.mapValue && typeof val.mapValue === 'object') {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function decodeFirestoreDoc(docJson: { name?: string; fields?: Record<string, Record<string, unknown>> }): Record<string, unknown> | null {
  if (!docJson.fields) return null;
  const out: Record<string, unknown> = {};
  if (docJson.name) {
    out.id = docJson.name.split('/').pop();
  }
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function fetchFirestoreDoc(docPath: string, idToken?: string): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/${docPath}`;
  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(url, { headers });
  if (!res.ok) return null;
  const json = (await res.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
  return decodeFirestoreDoc(json);
}

async function verifyFirebaseBearer(req: express.Request): Promise<VerifiedUser | null> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const idToken = header.slice(7).trim();
  if (!idToken) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };
    const u = data.users?.[0];
    if (!u || !u.localId || !u.email) return null;
    return {
      uid: u.localId,
      email: u.email,
      emailVerified: Boolean(u.emailVerified),
      displayName: u.displayName || u.email.split('@')[0] || 'Reader',
      idToken,
    };
  } catch {
    return null;
  }
}

async function resolveProductById(productId: string, idToken?: string): Promise<ResolvedProduct | null> {
  const remote = await fetchFirestoreDoc(`products/${encodeURIComponent(productId)}`, idToken);
  if (remote) {
    return {
      id: String(remote.id || productId),
      title: String(remote.title || 'Cookbook'),
      subtitle: String(remote.subtitle || ''),
      author: String(remote.author || 'Food Nest'),
      categoryName: String(remote.categoryName || 'Cookbook'),
      priceInr: Number(remote.priceInr ?? 0),
      productType: remote.productType === 'bundle' ? 'bundle' : 'ebook',
      bundleProductIds: Array.isArray(remote.bundleProductIds)
        ? remote.bundleProductIds.map(String)
        : [],
      pages: Number(remote.pages ?? 120),
      recipeCount: Number(remote.recipeCount ?? 30),
      edition: String(remote.edition || 'Digital PDF'),
      fileName: String(remote.fileName || `${productId}.pdf`),
      accentHex: String(remote.accentHex || '#C86432'),
      storagePdfKey: String(remote.storagePdfKey || ''),
      published: Boolean(remote.published),
      tableOfContents: Array.isArray(remote.tableOfContents)
        ? remote.tableOfContents.map(String)
        : ['01. Introduction'],
      sampleRecipes: Array.isArray(remote.sampleRecipes)
        ? remote.sampleRecipes.map(String)
        : ['Signature Recipe'],
      description: String(remote.description || ''),
    };
  }

  const fallback = DEFAULT_PRODUCTS.find((p) => p.id === productId);
  if (!fallback) return null;
  return {
    ...fallback,
  };
}

async function resolveCouponByCode(codeRaw: string, idToken?: string): Promise<ResolvedCoupon | null> {
  const code = codeRaw.trim().toUpperCase();
  if (!code || !/^[A-Z0-9_-]{2,32}$/.test(code)) return null;
  const remote = await fetchFirestoreDoc(`coupons/${encodeURIComponent(code)}`, idToken);
  if (remote) {
    return {
      code: String(remote.code || code),
      discountType: remote.discountType === 'fixed' ? 'fixed' : 'percent',
      discountValue: Number(remote.discountValue ?? 0),
      minOrderInr: Number(remote.minOrderInr ?? 0),
      active: Boolean(remote.active),
      description: String(remote.description || ''),
    };
  }
  const fallback = DEFAULT_COUPONS.find((c) => c.code === code);
  return fallback || null;
}

function calculateDiscountInr(subtotalInr: number, coupon: ResolvedCoupon | null): number {
  if (!coupon || !coupon.active) return 0;
  if (subtotalInr < coupon.minOrderInr) return 0;
  const rawDiscount =
    coupon.discountType === 'percent'
      ? Math.round((subtotalInr * coupon.discountValue) / 100)
      : coupon.discountValue;
  return Math.max(0, Math.min(subtotalInr, rawDiscount));
}

const couponCheckSchema = z.object({
  productIds: z.array(z.string().trim().min(1).max(128)).min(1).max(20),
  couponCode: z.string().trim().max(32),
});

const createOrderRequestSchema = z.object({
  productIds: z.array(z.string().trim().min(1).max(128)).min(1).max(20),
  couponCode: z.string().trim().max(32).optional().default(''),
  customerName: z.string().trim().min(1).max(100),
  customerEmail: z.string().trim().email().max(160),
});

const verifyPaymentSchema = z.object({
  mode: z.enum(['razorpay', 'razorpay_test']),
  quoteToken: z.string().trim().min(1).max(4000),
  razorpay_order_id: z.string().trim().min(1).max(80),
  razorpay_payment_id: z.string().trim().min(1).max(80),
  razorpay_signature: z.string().trim().min(1).max(200),
});

const requestDownloadSchema = z.object({
  receiptToken: z.string().trim().min(10).max(4000),
  productId: z.string().trim().min(1).max(128),
});

const uploadPdfSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  base64Data: z.string().min(16).max(36_000_000),
});

const uploadImageSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  base64Data: z.string().min(16).max(9_000_000),
});

function streamGeneratedPdf(
  res: express.Response,
  book: ResolvedProduct,
  buyerName: string,
  orderNumber: string
) {
  const safeName = sanitizeFileName(book.fileName, '.pdf');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 56,
    info: {
      Title: book.title,
      Author: book.author,
      Subject: `${book.categoryName} — food nest.`,
      Creator: 'food nest.',
    },
  });

  doc.pipe(res);

  doc.rect(0, 0, doc.page.width, 14).fill(book.accentHex);
  doc.moveDown(3);
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor(book.accentHex)
    .text('FOOD NEST  ·  RECIPES, GUIDES & COLLECTIONS', { characterSpacing: 1.2 });

  doc.moveDown(2.2);
  doc.font('Helvetica-Bold').fontSize(34).fillColor('#1C1B19').text(book.title, { width: 460 });
  doc.moveDown(0.7);
  doc.font('Helvetica').fontSize(14).fillColor('#575550').text(book.subtitle, { width: 440, lineGap: 5 });

  doc.moveDown(2.5);
  doc.moveTo(56, doc.y).lineTo(220, doc.y).lineWidth(2).strokeColor(book.accentHex).stroke();
  doc.moveDown(1.3);
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#1C1B19').text(`By ${book.author}`);
  doc
    .font('Helvetica')
    .fontSize(10.5)
    .fillColor('#575550')
    .text(`${book.categoryName}  ·  ${book.edition}  ·  ${book.recipeCount} Recipes`);

  doc.rect(56, doc.page.height - 140, doc.page.width - 112, 64).fill('#F3F0EA');
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor('#1C1B19')
    .text(`LICENSED TO: ${buyerName.toUpperCase()}`, 74, doc.page.height - 120);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#575550')
    .text(`Order: ${orderNumber}  ·  Personal Digital Copy`, 74, doc.page.height - 102);

  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(10).fillColor(book.accentHex).text('CONTENTS');
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(22).fillColor('#1C1B19').text('What is inside');
  doc.moveDown(0.8);
  if (book.description) {
    doc.font('Helvetica').fontSize(11).fillColor('#3C3A36').text(book.description, { lineGap: 5, width: 480 });
    doc.moveDown(1.4);
  }

  book.tableOfContents.forEach((chapter, idx) => {
    const pageNum = 3 + idx * 16;
    doc
      .font('Helvetica')
      .fontSize(11)
      .fillColor('#1C1B19')
      .text(chapter, { continued: true })
      .fillColor('#7A7770')
      .text(`   p. ${pageNum}`, { align: 'right' });
    doc.moveDown(0.45);
  });

  book.sampleRecipes.forEach((recipeTitle, index) => {
    doc.addPage();
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(book.accentHex)
      .text(`RECIPE 0${index + 1}  ·  ${book.categoryName.toUpperCase()}`);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').fontSize(24).fillColor('#1C1B19').text(recipeTitle, { width: 470 });
    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#575550')
      .text('Serves 4  ·  Prep 20 mins  ·  Cook 30 mins');
    doc.moveDown(1);
    doc.moveTo(56, doc.y).lineTo(doc.page.width - 56, doc.y).lineWidth(0.75).strokeColor('#E4E1DA').stroke();
    doc.moveDown(1.2);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#1C1B19').text('INGREDIENTS');
    doc.moveDown(0.5);
    [
      '450 g seasonal primary produce, trimmed and dried',
      '3 tbsp extra-virgin olive oil',
      '1 tsp flaky sea salt and cracked black pepper',
      '2 cloves garlic, thinly sliced',
      '1 tbsp fresh citrus zest and 2 tbsp lemon juice',
      'Fresh herbs, chopped before serving',
    ].forEach((ing) => {
      doc.font('Helvetica').fontSize(10.5).fillColor('#3C3A36').text(`•  ${ing}`, { lineGap: 3 });
    });
    doc.moveDown(1.2);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#1C1B19').text('STEPS');
    doc.moveDown(0.5);
    [
      '1. Preheat oven or heavy skillet to medium-high heat. Dry ingredients before cooking so edges brown evenly.',
      '2. Toss with olive oil, salt, and garlic. Arrange in an uncrowded single layer.',
      '3. Cook 18 to 24 minutes until tender inside and lightly charred.',
      '4. Transfer to a serving plate and finish with citrus zest, juice, and fresh herbs.',
    ].forEach((step) => {
      doc.font('Helvetica').fontSize(10.5).fillColor('#1C1B19').text(step, { lineGap: 4, width: 475 });
      doc.moveDown(0.45);
    });
  });

  doc.end();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '40mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'food-nest' });
  });

  // Publicly serve uploaded cover & preview images (PDFs stay in PRIVATE_PDF_DIR)
  app.get('/uploads/:fileName', (req, res) => {
    const requested = path.basename(req.params.fileName);
    const resolved = path.resolve(PUBLIC_UPLOAD_DIR, requested);
    if (!resolved.startsWith(PUBLIC_UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }
    res.sendFile(resolved);
  });

  app.get('/api/razorpay/config', (_req, res) => {
    const creds = getRazorpayCredentials();
    res.json({
      mode: creds ? 'razorpay' : 'razorpay_test',
      keyId: creds ? creds.keyId : null,
      currency: 'INR',
    });
  });

  // Server-side coupon validation & subtotal recalculation
  app.post('/api/coupons/validate', async (req, res) => {
    const parsed = couponCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ valid: false, error: 'Enter a valid coupon code.' });
      return;
    }

    const user = await verifyFirebaseBearer(req);
    const products = await Promise.all(
      parsed.data.productIds.map((id) => resolveProductById(id, user?.idToken))
    );
    if (products.some((p) => !p || !p.published)) {
      res.status(400).json({ valid: false, error: 'One or more cart items are unavailable.' });
      return;
    }

    const subtotalInr = products.reduce((sum, p) => sum + (p?.priceInr || 0), 0);
    const coupon = await resolveCouponByCode(parsed.data.couponCode, user?.idToken);
    if (!coupon || !coupon.active) {
      res.status(404).json({ valid: false, error: 'Coupon code not found or inactive.' });
      return;
    }
    if (subtotalInr < coupon.minOrderInr) {
      res.status(400).json({
        valid: false,
        error: `Minimum order of ₹${coupon.minOrderInr} required for ${coupon.code}.`,
      });
      return;
    }

    const discountInr = calculateDiscountInr(subtotalInr, coupon);
    res.json({
      valid: true,
      code: coupon.code,
      description: coupon.description,
      subtotalInr,
      discountInr,
      totalInr: Math.max(0, subtotalInr - discountInr),
    });
  });

  // Server-side price recalculation + Razorpay order creation (Guest checkout with email)
  app.post('/api/razorpay/create-order', async (req, res) => {
    const parsed = createOrderRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid name and email address.' });
      return;
    }

    const user = await verifyFirebaseBearer(req);
    const uniqueIds = Array.from(new Set(parsed.data.productIds));
    const resolvedProducts = await Promise.all(
      uniqueIds.map((id) => resolveProductById(id, user?.idToken))
    );

    const validProducts = resolvedProducts.filter(
      (p): p is ResolvedProduct => Boolean(p && p.published)
    );
    if (validProducts.length !== uniqueIds.length) {
      res.status(400).json({ error: 'One or more items in your cart are no longer available.' });
      return;
    }

    // Prevent invalid overlap of a bundle and an eBook already included inside that bundle
    const bundleIncludedIds = new Set<string>();
    for (const p of validProducts) {
      if (p.productType === 'bundle') {
        p.bundleProductIds.forEach((childId) => bundleIncludedIds.add(childId));
      }
    }
    const overlappingBook = validProducts.find(
      (p) => p.productType === 'ebook' && bundleIncludedIds.has(p.id)
    );
    if (overlappingBook) {
      res.status(400).json({
        error: `"${overlappingBook.title}" is already included in a bundle in your cart. Remove the duplicate item to continue.`,
      });
      return;
    }

    const subtotalInr = validProducts.reduce((sum, p) => sum + p.priceInr, 0);
    let appliedCoupon: ResolvedCoupon | null = null;
    if (parsed.data.couponCode.trim()) {
      const candidate = await resolveCouponByCode(parsed.data.couponCode, user?.idToken);
      if (!candidate || !candidate.active) {
        res.status(400).json({ error: 'Invalid or expired coupon code.' });
        return;
      }
      if (subtotalInr < candidate.minOrderInr) {
        res.status(400).json({
          error: `Coupon ${candidate.code} requires a minimum subtotal of ₹${candidate.minOrderInr}.`,
        });
        return;
      }
      appliedCoupon = candidate;
    }

    const discountInr = calculateDiscountInr(subtotalInr, appliedCoupon);
    const totalInr = Math.max(0, subtotalInr - discountInr);
    const amountPaise = totalInr * 100;
    const receipt = `FN-${Date.now().toString(36).toUpperCase()}`;
    const creds = getRazorpayCredentials();

    if (creds && amountPaise > 0) {
      try {
        const authHeader = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64');
        const rpResponse = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt,
            notes: {
              customerName: parsed.data.customerName,
              customerEmail: parsed.data.customerEmail,
              couponCode: appliedCoupon?.code || '',
            },
          }),
        });

        if (!rpResponse.ok) {
          res.status(502).json({ error: 'Unable to initialize Razorpay order.' });
          return;
        }

        const rpOrder = (await rpResponse.json()) as {
          id: string;
          amount: number;
          currency: string;
        };

        const quoteToken = signPayloadToken({
          customerName: parsed.data.customerName,
          customerEmail: parsed.data.customerEmail,
          orderId: rpOrder.id,
          productIds: validProducts.map((p) => p.id),
          itemTitles: validProducts.map((p) => p.title),
          subtotalInr,
          discountInr,
          couponCode: appliedCoupon?.code || '',
          totalInr,
          exp: Date.now() + 30 * 60 * 1000,
        });

        res.json({
          mode: 'razorpay',
          keyId: creds.keyId,
          orderId: rpOrder.id,
          amount: rpOrder.amount,
          currency: rpOrder.currency,
          subtotalInr,
          discountInr,
          couponCode: appliedCoupon?.code || '',
          totalInr,
          quoteToken,
        });
        return;
      } catch {
        res.status(502).json({ error: 'Payment gateway unavailable.' });
        return;
      }
    }

    const sandboxOrderId = `order_test_${crypto.randomBytes(8).toString('hex')}`;
    const sandboxPaymentId = `pay_test_${crypto.randomBytes(8).toString('hex')}`;
    const sandboxSignature = crypto
      .createHmac('sha256', getSigningSecret())
      .update(`${sandboxOrderId}|${sandboxPaymentId}`)
      .digest('hex');

    const quoteToken = signPayloadToken({
      customerName: parsed.data.customerName,
      customerEmail: parsed.data.customerEmail,
      orderId: sandboxOrderId,
      productIds: validProducts.map((p) => p.id),
      itemTitles: validProducts.map((p) => p.title),
      subtotalInr,
      discountInr,
      couponCode: appliedCoupon?.code || '',
      totalInr,
      exp: Date.now() + 30 * 60 * 1000,
    });

    res.json({
      mode: 'razorpay_test',
      keyId: null,
      orderId: sandboxOrderId,
      amount: amountPaise,
      currency: 'INR',
      subtotalInr,
      discountInr,
      couponCode: appliedCoupon?.code || '',
      totalInr,
      quoteToken,
      sandboxPaymentId,
      sandboxSignature,
    });
  });

  app.post('/api/razorpay/verify', async (req, res) => {
    const parsed = verifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ verified: false, error: 'Invalid payment verification payload.' });
      return;
    }

    const { mode, quoteToken, razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    const quote = verifyPayloadToken<{
      customerName: string;
      customerEmail: string;
      orderId: string;
      productIds: string[];
      itemTitles: string[];
      subtotalInr: number;
      discountInr: number;
      couponCode: string;
      totalInr: number;
      exp: number;
    }>(quoteToken);

    if (!quote || quote.orderId !== razorpay_order_id || quote.exp < Date.now()) {
      res.status(400).json({ verified: false, error: 'Invalid or expired order quote.' });
      return;
    }

    const creds = getRazorpayCredentials();
    if (mode === 'razorpay') {
      if (!creds) {
        res.status(400).json({ verified: false, error: 'Live Razorpay keys are not configured.' });
        return;
      }
      const expected = crypto
        .createHmac('sha256', creds.keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');
      if (!safeCompareHex(expected, razorpay_signature)) {
        res.status(400).json({ verified: false, error: 'Signature verification failed.' });
        return;
      }
    } else {
      const expected = crypto
        .createHmac('sha256', getSigningSecret())
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');
      if (!safeCompareHex(expected, razorpay_signature)) {
        res.status(400).json({ verified: false, error: 'Sandbox payment token mismatch.' });
        return;
      }
    }

    const orderNumber = `FN-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
    const receiptToken = signPayloadToken({
      orderNumber,
      customerName: quote.customerName,
      customerEmail: quote.customerEmail,
      productIds: quote.productIds,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });

    // Expand purchased bundles to individual downloadable PDFs and send email if configured
    const resolvedItems = await Promise.all(quote.productIds.map((pid) => resolveProductById(pid)));
    const deliverableMap = new Map<string, ResolvedProduct>();
    for (const item of resolvedItems) {
      if (!item) continue;
      if (item.productType === 'bundle') {
        const children = await Promise.all(item.bundleProductIds.map((cid) => resolveProductById(cid)));
        for (const child of children) {
          if (child) deliverableMap.set(child.id, child);
        }
      } else {
        deliverableMap.set(item.id, item);
      }
    }

    const appBaseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`).replace(/\/+$/, '');
    const emailLinks = Array.from(deliverableMap.values()).map((book) => {
      const dlToken = signPayloadToken({
        buyerName: quote.customerName,
        orderNumber,
        productId: book.id,
        fileName: book.fileName,
        storagePdfKey: book.storagePdfKey,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      return {
        title: book.title,
        fileName: sanitizeFileName(book.fileName, '.pdf'),
        url: `${appBaseUrl}/api/ebooks/signed-download?token=${encodeURIComponent(dlToken)}`,
      };
    });

    let emailDeliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      const fromAddress = process.env.EMAIL_FROM?.trim() || 'food nest. <onboarding@resend.dev>';
      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const linksHtml = emailLinks
        .map(
          (l) =>
            `<li style="margin-bottom:8px;"><strong>${esc(l.title)}</strong> — <a href="${l.url}">Download PDF (${esc(l.fileName)})</a></li>`
        )
        .join('');
      try {
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [quote.customerEmail],
            subject: `Your food nest. order ${orderNumber} — Digital cookbook downloads`,
            html: `<div style="font-family:sans-serif;color:#1C1B19;max-width:560px;line-height:1.6;">
              <h2 style="margin-bottom:4px;">food nest.</h2>
              <p style="color:#575550;margin-top:0;">Thank you, ${esc(quote.customerName)}. Your order <strong>${esc(orderNumber)}</strong> is confirmed.</p>
              <p>Download your digital cookbook PDFs using the links below (valid for 7 days):</p>
              <ul>${linksHtml}</ul>
              <p style="font-size:12px;color:#7A7770;">Total paid: ₹${quote.totalInr}</p>
            </div>`,
          }),
        });
        emailDeliveryStatus = emailRes.ok ? 'sent' : 'failed';
      } catch {
        emailDeliveryStatus = 'failed';
      }
    }

    res.json({
      verified: true,
      orderNumber,
      receiptToken,
      emailDeliveryStatus,
      customerName: quote.customerName,
      customerEmail: quote.customerEmail,
      paymentProvider: mode,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      productIds: quote.productIds,
      itemTitles: quote.itemTitles,
      subtotalInr: quote.subtotalInr,
      discountInr: quote.discountInr,
      couponCode: quote.couponCode,
      totalInr: quote.totalInr,
    });
  });

  // Private Admin PDF Upload
  app.post('/api/studio/upload-pdf', async (req, res) => {
    const user = await verifyFirebaseBearer(req);
    if (!user || !user.emailVerified || user.email !== ADMIN_EMAIL) {
      res.status(403).json({ error: 'Administrator verification required.' });
      return;
    }

    const parsed = uploadPdfSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid PDF upload payload.' });
      return;
    }

    const rawBase64 = parsed.data.base64Data.replace(/^data:application\/pdf;base64,/, '');
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length < 8 || buffer.subarray(0, 5).toString('utf8') !== '%PDF-') {
      res.status(400).json({ error: 'Uploaded file is not a valid PDF.' });
      return;
    }
    if (buffer.length > 25 * 1024 * 1024) {
      res.status(400).json({ error: 'PDF exceeds 25 MB upload limit.' });
      return;
    }

    const uniqueKey = `${Date.now().toString(36)}-${sanitizeFileName(parsed.data.fileName, '.pdf')}`;
    const targetPath = path.resolve(PRIVATE_PDF_DIR, uniqueKey);
    if (!targetPath.startsWith(PRIVATE_PDF_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }

    fs.writeFileSync(targetPath, buffer);
    const sizeMb = (buffer.length / (1024 * 1024)).toFixed(1);
    res.json({
      storagePdfKey: uniqueKey,
      fileSizeLabel: `${sizeMb} MB`,
    });
  });

  // Admin Cover / Preview Image Upload
  app.post('/api/studio/upload-image', async (req, res) => {
    const user = await verifyFirebaseBearer(req);
    if (!user || !user.emailVerified || user.email !== ADMIN_EMAIL) {
      res.status(403).json({ error: 'Administrator verification required.' });
      return;
    }

    const parsed = uploadImageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid image upload payload.' });
      return;
    }

    const extMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
    };
    const ext = extMap[parsed.data.mimeType] || '.jpg';
    const rawBase64 = parsed.data.base64Data.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length > 6 * 1024 * 1024) {
      res.status(400).json({ error: 'Image exceeds 6 MB limit.' });
      return;
    }

    const uniqueName = `${Date.now().toString(36)}-${sanitizeFileName(parsed.data.fileName, ext)}`;
    const targetPath = path.resolve(PUBLIC_UPLOAD_DIR, uniqueName);
    if (!targetPath.startsWith(PUBLIC_UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }

    fs.writeFileSync(targetPath, buffer);
    res.json({ url: `/uploads/${uniqueName}` });
  });

  // Request an expiring signed download URL after verifying server-issued guest receipt token
  app.post('/api/ebooks/request-download', async (req, res) => {
    const parsed = requestDownloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid order receipt required to download.' });
      return;
    }

    const { receiptToken, productId } = parsed.data;
    const receipt = verifyPayloadToken<{
      orderNumber: string;
      customerName: string;
      customerEmail: string;
      productIds: string[];
      exp: number;
    }>(receiptToken);

    if (!receipt || receipt.exp < Date.now()) {
      res.status(403).json({ error: 'Order receipt is invalid or expired.' });
      return;
    }

    const purchasedIds = Array.isArray(receipt.productIds) ? receipt.productIds : [];
    let ownsTarget = purchasedIds.includes(productId);
    if (!ownsTarget) {
      const purchasedProducts = await Promise.all(
        purchasedIds.map((pid) => resolveProductById(pid))
      );
      for (const p of purchasedProducts) {
        if (p && p.productType === 'bundle' && p.bundleProductIds.includes(productId)) {
          ownsTarget = true;
          break;
        }
      }
    }

    if (!ownsTarget) {
      res.status(403).json({ error: 'This edition is not part of your paid order.' });
      return;
    }

    const targetBook = await resolveProductById(productId);
    if (!targetBook) {
      res.status(404).json({ error: 'Cookbook not found.' });
      return;
    }

    const expiresAt = Date.now() + 5 * 60 * 1000;
    const token = signPayloadToken({
      buyerName: String(receipt.customerName || 'Reader'),
      orderNumber: String(receipt.orderNumber || 'FN-ORDER'),
      productId: targetBook.id,
      fileName: targetBook.fileName,
      storagePdfKey: targetBook.storagePdfKey,
      exp: expiresAt,
    });

    res.json({
      signedUrl: `/api/ebooks/signed-download?token=${encodeURIComponent(token)}`,
      fileName: sanitizeFileName(targetBook.fileName, '.pdf'),
      expiresAt,
    });
  });

  // Stream PDF from expiring signed token
  app.get('/api/ebooks/signed-download', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const payload = verifyPayloadToken<{
      buyerName: string;
      orderNumber: string;
      productId: string;
      fileName: string;
      storagePdfKey: string;
      exp: number;
    }>(token);

    if (!payload || payload.exp < Date.now()) {
      res.status(410).json({ error: 'Download link expired. Check your email or order confirmation.' });
      return;
    }

    if (payload.storagePdfKey) {
      const safeKey = path.basename(payload.storagePdfKey);
      const filePath = path.resolve(PRIVATE_PDF_DIR, safeKey);
      if (filePath.startsWith(PRIVATE_PDF_DIR + path.sep) && fs.existsSync(filePath)) {
        const downloadName = sanitizeFileName(payload.fileName, '.pdf');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    const book = await resolveProductById(payload.productId);
    if (!book) {
      res.status(404).json({ error: 'Cookbook not found.' });
      return;
    }
    streamGeneratedPdf(res, book, payload.buyerName, payload.orderNumber);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`food nest server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
