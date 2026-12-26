import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase.ts';
import type {
  CategoryFormValues,
  CategoryRecord,
  CouponFormValues,
  CouponRecord,
  DownloadLogRecord,
  OrderRecord,
  ProductFormValues,
  ProductRecord,
  StoreSettingsFormValues,
  StoreSettingsRecord,
  UserProfileRecord,
} from './schemas.ts';
import type { CurrencyCode } from './currency.ts';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_COUPONS,
  DEFAULT_PRODUCTS,
  DEFAULT_STORE_SETTINGS,
} from '../data/seedCatalog.ts';

function normalizeProduct(id: string, raw: Record<string, unknown>): ProductRecord {
  return {
    id,
    title: String(raw.title || ''),
    slug: String(raw.slug || id),
    subtitle: String(raw.subtitle || ''),
    description: String(raw.description || ''),
    author: String(raw.author || ''),
    productType: raw.productType === 'bundle' ? 'bundle' : 'ebook',
    categoryId: String(raw.categoryId || ''),
    categoryName: String(raw.categoryName || ''),
    priceInr: Number(raw.priceInr ?? 0),
    compareAtInr: Number(raw.compareAtInr ?? 0),
    coverImage: String(raw.coverImage || ''),
    previewImages: Array.isArray(raw.previewImages) ? raw.previewImages.map(String) : [],
    accentHex: String(raw.accentHex || '#C86432'),
    pages: Number(raw.pages ?? 120),
    recipeCount: Number(raw.recipeCount ?? 30),
    edition: String(raw.edition || 'Digital PDF'),
    fileName: String(raw.fileName || `${id}.pdf`),
    fileSizeLabel: String(raw.fileSizeLabel || '18.0 MB'),
    storagePdfKey: String(raw.storagePdfKey || ''),
    bundleProductIds: Array.isArray(raw.bundleProductIds)
      ? raw.bundleProductIds.map(String)
      : [],
    published: Boolean(raw.published),
    featured: Boolean(raw.featured),
    tableOfContents: Array.isArray(raw.tableOfContents)
      ? raw.tableOfContents.map(String)
      : [],
    sampleRecipes: Array.isArray(raw.sampleRecipes)
      ? raw.sampleRecipes.map(String)
      : [],
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export async function fetchStoreSettings(): Promise<StoreSettingsRecord> {
  try {
    const snap = await getDoc(doc(db, 'store_settings', 'general'));
    if (!snap.exists()) return DEFAULT_STORE_SETTINGS;
    return snap.data() as StoreSettingsRecord;
  } catch {
    return DEFAULT_STORE_SETTINGS;
  }
}

export async function saveStoreSettings(values: StoreSettingsFormValues): Promise<void> {
  const path = 'store_settings/general';
  try {
    await setDoc(doc(db, 'store_settings', 'general'), {
      ...values,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchPublicCatalog(): Promise<{
  categories: CategoryRecord[];
  products: ProductRecord[];
  fromFirestore: boolean;
}> {
  try {
    const [catSnap, prodSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'categories'),
          where('sortOrder', '>=', 0),
          orderBy('sortOrder', 'asc'),
          limit(40)
        )
      ),
      getDocs(query(collection(db, 'products'), where('published', '==', true), limit(100))),
    ]);

    if (catSnap.empty && prodSnap.empty) {
      return {
        categories: DEFAULT_CATEGORIES,
        products: DEFAULT_PRODUCTS,
        fromFirestore: false,
      };
    }

    const categories: CategoryRecord[] = catSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CategoryRecord, 'id'>),
    }));

    const products: ProductRecord[] = prodSnap.docs.map((d) =>
      normalizeProduct(d.id, d.data() as Record<string, unknown>)
    );

    return {
      categories: categories.length > 0 ? categories : DEFAULT_CATEGORIES,
      products: products.length > 0 ? products : DEFAULT_PRODUCTS,
      fromFirestore: products.length > 0,
    };
  } catch (error) {
    console.warn('Using bundled catalog fallback:', error);
    return {
      categories: DEFAULT_CATEGORIES,
      products: DEFAULT_PRODUCTS,
      fromFirestore: false,
    };
  }
}

export async function fetchAdminCatalog(): Promise<{
  categories: CategoryRecord[];
  products: ProductRecord[];
  coupons: CouponRecord[];
}> {
  const listWithPath = async <T>(q: Promise<T>, path: string): Promise<T> => {
    try {
      return await q;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  };

  const [catSnap, prodSnap, couponSnap] = await Promise.all([
    listWithPath(
      getDocs(
        query(
          collection(db, 'categories'),
          where('sortOrder', '>=', 0),
          orderBy('sortOrder', 'asc'),
          limit(50)
        )
      ),
      'categories'
    ),
    listWithPath(getDocs(query(collection(db, 'products'), limit(150))), 'products'),
    listWithPath(getDocs(query(collection(db, 'coupons'), limit(50))), 'coupons'),
  ]);

  return {
    categories: catSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CategoryRecord, 'id'>),
    })),
    products: prodSnap.docs.map((d) =>
      normalizeProduct(d.id, d.data() as Record<string, unknown>)
    ),
    coupons: couponSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CouponRecord, 'id'>),
    })),
  };
}

export async function seedStarterCatalogToFirestore(): Promise<void> {
  try {
    // Commit categories first so product create rules verifying category existence succeed
    const categoryBatch = writeBatch(db);
    for (const cat of DEFAULT_CATEGORIES) {
      categoryBatch.set(doc(db, 'categories', cat.id), {
        name: cat.name,
        slug: cat.slug,
        description: cat.description,
        accentColor: cat.accentColor,
        sortOrder: cat.sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await categoryBatch.commit();

    const batch = writeBatch(db);
    for (const prod of DEFAULT_PRODUCTS) {
      batch.set(doc(db, 'products', prod.id), {
        title: prod.title,
        slug: prod.slug,
        subtitle: prod.subtitle,
        description: prod.description,
        author: prod.author,
        productType: prod.productType,
        categoryId: prod.categoryId,
        categoryName: prod.categoryName,
        priceInr: prod.priceInr,
        compareAtInr: prod.compareAtInr,
        coverImage: prod.coverImage,
        previewImages: prod.previewImages,
        accentHex: prod.accentHex,
        pages: prod.pages,
        recipeCount: prod.recipeCount,
        edition: prod.edition,
        fileName: prod.fileName,
        fileSizeLabel: prod.fileSizeLabel,
        storagePdfKey: prod.storagePdfKey,
        bundleProductIds: prod.bundleProductIds,
        published: prod.published,
        featured: prod.featured,
        tableOfContents: prod.tableOfContents,
        sampleRecipes: prod.sampleRecipes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (prod.productType === 'bundle') {
        prod.bundleProductIds.forEach((childId, idx) => {
          const linkId = `${prod.id}__${childId}`;
          batch.set(doc(db, 'bundle_items', linkId), {
            bundleId: prod.id,
            productId: childId,
            sortOrder: idx,
            createdAt: serverTimestamp(),
          });
        });
      }
    }
    for (const c of DEFAULT_COUPONS) {
      batch.set(doc(db, 'coupons', c.code), {
        code: c.code,
        discountType: c.discountType,
        discountValue: c.discountValue,
        minOrderInr: c.minOrderInr,
        active: c.active,
        description: c.description,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'store_settings', 'general'), {
      ...DEFAULT_STORE_SETTINGS,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

export async function saveCategory(
  id: string,
  values: CategoryFormValues,
  isNew: boolean
): Promise<void> {
  const path = `categories/${id}`;
  try {
    const ref = doc(db, 'categories', id);
    if (isNew) {
      await setDoc(ref, {
        ...values,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...values,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeCategory(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${id}`);
  }
}

export async function saveProduct(
  id: string,
  values: ProductFormValues,
  categoryName: string,
  isNew: boolean
): Promise<void> {
  const path = `products/${id}`;
  const tableOfContents = values.tableOfContentsText
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 15);
  const sampleRecipes = values.sampleRecipesText
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
  const previewImages = (values.previewImagesText || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);

  const bundleIds = values.productType === 'bundle' ? values.bundleProductIds || [] : [];

  const payload = {
    title: values.title,
    slug: values.slug,
    subtitle: values.subtitle,
    description: values.description,
    author: values.author,
    productType: values.productType,
    categoryId: values.categoryId,
    categoryName,
    priceInr: Math.round(Number(values.priceInr)),
    compareAtInr: Math.round(Number(values.compareAtInr)),
    coverImage: values.coverImage,
    previewImages: previewImages.length > 0 ? previewImages : [values.coverImage],
    accentHex: values.accentHex,
    pages: Math.round(Number(values.pages)),
    recipeCount: Math.round(Number(values.recipeCount)),
    edition: values.edition,
    fileName: values.fileName,
    fileSizeLabel: values.fileSizeLabel,
    storagePdfKey: values.storagePdfKey || '',
    bundleProductIds: bundleIds,
    published: values.published,
    featured: values.featured,
    tableOfContents: tableOfContents.length > 0 ? tableOfContents : ['01. Introduction'],
    sampleRecipes: sampleRecipes.length > 0 ? sampleRecipes : [values.title],
  };

  try {
    const ref = doc(db, 'products', id);
    if (isNew) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingSnap = await getDoc(ref);
      const createdAt = existingSnap.exists()
        ? existingSnap.data().createdAt ?? serverTimestamp()
        : serverTimestamp();
      await setDoc(ref, {
        ...payload,
        createdAt,
        updatedAt: serverTimestamp(),
      });
    }

    if (values.productType === 'bundle') {
      const existingLinks = await getDocs(
        query(collection(db, 'bundle_items'), where('bundleId', '==', id), limit(30))
      );
      const batch = writeBatch(db);
      existingLinks.docs.forEach((d) => batch.delete(d.ref));
      bundleIds.forEach((childId, idx) => {
        batch.set(doc(db, 'bundle_items', `${id}__${childId}`), {
          bundleId: id,
          productId: childId,
          sortOrder: idx,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeProduct(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${id}`);
  }
}

export async function saveCoupon(values: CouponFormValues, isNew: boolean): Promise<void> {
  const code = values.code.toUpperCase();
  const path = `coupons/${code}`;
  try {
    const ref = doc(db, 'coupons', code);
    if (isNew) {
      await setDoc(ref, {
        ...values,
        code,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...values,
        code,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function removeCoupon(code: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'coupons', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `coupons/${code}`);
  }
}

export async function createPaidOrder(params: {
  orderNumber?: string;
  customerName: string;
  customerEmail: string;
  productIds: string[];
  itemTitles: string[];
  subtotalInr: number;
  discountInr: number;
  couponCode: string;
  totalInr: number;
  currency?: CurrencyCode;
  chargedAmountMinor?: number;
  paymentProvider: 'razorpay' | 'razorpay_test';
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignatureVerified: boolean;
}): Promise<OrderRecord> {
  const orderId = `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const orderNumber =
    params.orderNumber || `FN-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const path = `orders/${orderId}`;
  const currency: CurrencyCode = params.currency || 'INR';

  const docData: Record<string, unknown> = {
    orderNumber,
    userId: 'guest',
    customerName: params.customerName.slice(0, 100),
    customerEmail: params.customerEmail.slice(0, 160),
    productIds: params.productIds.slice(0, 20),
    itemTitles: params.itemTitles.slice(0, 20),
    itemCount: params.productIds.length,
    subtotalInr: Math.round(params.subtotalInr),
    discountInr: Math.round(params.discountInr),
    couponCode: params.couponCode.slice(0, 32),
    totalInr: Math.round(params.totalInr),
    currency,
    status: 'paid' as const,
    paymentProvider: params.paymentProvider,
    razorpayOrderId: params.razorpayOrderId,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignatureVerified: params.razorpaySignatureVerified,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof params.chargedAmountMinor === 'number' && Number.isFinite(params.chargedAmountMinor)) {
    docData.chargedAmountMinor = Math.round(params.chargedAmountMinor);
  }

  try {
    await setDoc(doc(db, 'orders', orderId), docData);
    return {
      id: orderId,
      ...(docData as Omit<OrderRecord, 'id'>),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAdminOrdersAndCustomers(): Promise<{
  orders: OrderRecord[];
  customers: UserProfileRecord[];
  downloads: DownloadLogRecord[];
}> {
  const listWithPath = async <T>(q: Promise<T>, path: string): Promise<T> => {
    try {
      return await q;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  };

  const [orderSnap, userSnap, dlSnap] = await Promise.all([
    listWithPath(getDocs(query(collection(db, 'orders'), limit(150))), 'orders'),
    listWithPath(getDocs(query(collection(db, 'users'), limit(150))), 'users'),
    listWithPath(getDocs(query(collection(db, 'downloads'), limit(150))), 'downloads'),
  ]);

  const orders = orderSnap.docs
    .map((d) => ({
      id: d.id,
      ...(d.data() as Omit<OrderRecord, 'id'>),
    }))
    .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));

  const customers = userSnap.docs.map((d) => ({
    ...(d.data() as UserProfileRecord),
    uid: d.id,
  }));

  const downloads = dlSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DownloadLogRecord, 'id'>),
  }));

  return { orders, customers, downloads };
}

export async function updateOrderStatus(
  orderId: string,
  status: 'paid' | 'pending' | 'refunded'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export function isUserAdmin(user: User | null): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

export function getMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Date) return ts.getTime();
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function requestSignedDownload(
  receiptToken: string,
  orderId: string,
  product: ProductRecord
): Promise<void> {
  const res = await fetch('/api/ebooks/request-download', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      receiptToken,
      productId: product.id,
    }),
  });

  const payload = (await res.json()) as {
    signedUrl?: string;
    fileName?: string;
    error?: string;
  };
  if (!res.ok || !payload.signedUrl) {
    throw new Error(payload.error || 'Could not authorize PDF download.');
  }

  if (orderId) {
    const dlId = `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(doc(db, 'downloads', dlId), {
      orderId,
      productId: product.id,
      userId: 'guest',
      fileName: payload.fileName || product.fileName,
      createdAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  const fileRes = await fetch(payload.signedUrl);
  if (!fileRes.ok) {
    throw new Error('Signed PDF link failed or expired.');
  }

  const blob = await fileRes.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = payload.fileName || product.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
