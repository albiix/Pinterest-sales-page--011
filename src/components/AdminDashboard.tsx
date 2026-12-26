import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CheckCircle2,
  FileText,
  FolderKanban,
  Layers,
  LayoutDashboard,
  Lock,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { STUDIO_COVER_GALLERY } from '../data/seedCatalog.ts';
import {
  categorySchema,
  couponSchema,
  productSchema,
  storeSettingsSchema,
  type CategoryFormValues,
  type CategoryRecord,
  type CouponFormValues,
  type CouponRecord,
  type DownloadLogRecord,
  type OrderRecord,
  type ProductFormValues,
  type ProductRecord,
  type StoreSettingsFormValues,
  type UserProfileRecord,
} from '../lib/schemas.ts';
import {
  fetchAdminCatalog,
  fetchAdminOrdersAndCustomers,
  fetchStoreSettings,
  getMillis,
  isUserAdmin,
  removeCategory,
  removeCoupon,
  removeProduct,
  saveCategory,
  saveCoupon,
  saveProduct,
  saveStoreSettings,
  seedStarterCatalogToFirestore,
  updateOrderStatus,
} from '../lib/store.ts';
import { formatMinorPrice } from '../lib/currency.ts';
import { cn, formatInr, slugify } from '../lib/utils.ts';
import { Button, Dialog, Input, Label, Textarea } from './ui/primitives.tsx';

export type StudioRoute =
  | '/studio/login'
  | '/studio/dashboard'
  | '/studio/products'
  | '/studio/products/new'
  | `/studio/products/${string}/edit`
  | '/studio/bundles'
  | '/studio/categories'
  | '/studio/orders'
  | '/studio/customers'
  | '/studio/analytics'
  | '/studio/settings';

interface AdminDashboardProps {
  currentPath: string;
  user: User | null;
  onNavigate: (path: string) => void;
  onSignIn: () => Promise<string | null>;
  onSignOut: () => Promise<void>;
  onCatalogMutated: () => Promise<void>;
}

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

async function uploadImageToServer(user: User, file: File): Promise<string> {
  const token = await user.getIdToken();
  const base64Data = await readFileAsBase64(file);
  const res = await fetch('/api/studio/upload-image', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      base64Data,
    }),
  });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Image upload failed.');
  }
  return data.url;
}

async function uploadPdfToServer(
  user: User,
  file: File
): Promise<{ storagePdfKey: string; fileSizeLabel: string }> {
  const token = await user.getIdToken();
  const base64Data = await readFileAsBase64(file);
  const res = await fetch('/api/studio/upload-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fileName: file.name,
      base64Data,
    }),
  });
  const data = (await res.json()) as {
    storagePdfKey?: string;
    fileSizeLabel?: string;
    error?: string;
  };
  if (!res.ok || !data.storagePdfKey || !data.fileSizeLabel) {
    throw new Error(data.error || 'PDF upload failed.');
  }
  return {
    storagePdfKey: data.storagePdfKey,
    fileSizeLabel: data.fileSizeLabel,
  };
}

function productToFormValues(product: ProductRecord): ProductFormValues {
  return {
    title: product.title,
    slug: product.slug,
    subtitle: product.subtitle,
    description: product.description,
    author: product.author,
    productType: product.productType,
    categoryId: product.categoryId,
    priceInr: product.priceInr,
    compareAtInr: product.compareAtInr,
    coverImage: product.coverImage,
    previewImagesText: product.previewImages.join('\n'),
    accentHex: product.accentHex,
    pages: product.pages,
    recipeCount: product.recipeCount,
    edition: product.edition,
    fileName: product.fileName,
    fileSizeLabel: product.fileSizeLabel,
    storagePdfKey: product.storagePdfKey || '',
    bundleProductIds: product.bundleProductIds || [],
    published: product.published,
    featured: product.featured,
    tableOfContentsText: product.tableOfContents.join('\n'),
    sampleRecipesText: product.sampleRecipes.join('\n'),
  };
}

export function AdminDashboard({
  currentPath,
  user,
  onNavigate,
  onSignIn,
  onSignOut,
  onCatalogMutated,
}: AdminDashboardProps) {
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [customers, setCustomers] = useState<UserProfileRecord[]>([]);
  const [downloads, setDownloads] = useState<DownloadLogRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [publishingAll, setPublishingAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  const [editingCategory, setEditingCategory] = useState<CategoryRecord | 'new' | null>(null);
  const [editingCoupon, setEditingCoupon] = useState<CouponRecord | 'new' | null>(null);
  const [bundleModalProduct, setBundleModalProduct] = useState<ProductRecord | 'new' | null>(null);

  const adminAuthorized = isUserAdmin(user);

  const loadAdminData = useCallback(async () => {
    if (!adminAuthorized) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [catalogData, orderData] = await Promise.all([
        fetchAdminCatalog(),
        fetchAdminOrdersAndCustomers().catch(() => ({
          orders: [] as OrderRecord[],
          customers: [] as UserProfileRecord[],
          downloads: [] as DownloadLogRecord[],
        })),
      ]);
      setCategories(catalogData.categories);
      setProducts(catalogData.products);
      setCoupons(catalogData.coupons);
      setOrders(orderData.orders);
      setCustomers(orderData.customers);
      setDownloads(orderData.downloads);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load store records.');
    } finally {
      setLoading(false);
    }
  }, [adminAuthorized]);

  useEffect(() => {
    if (adminAuthorized) {
      loadAdminData();
    }
  }, [adminAuthorized, loadAdminData]);

  useEffect(() => {
    if (adminAuthorized && currentPath === '/studio/login') {
      onNavigate('/studio/dashboard');
    }
  }, [adminAuthorized, currentPath, onNavigate]);

  const ebooksOnly = useMemo(
    () => products.filter((p) => p.productType !== 'bundle'),
    [products]
  );
  const bundlesOnly = useMemo(
    () => products.filter((p) => p.productType === 'bundle'),
    [products]
  );

  const metrics = useMemo(() => {
    const paidOrders = orders.filter((o) => o.status === 'paid');
    const totalRevenue = paidOrders.reduce((sum, o) => sum + Number(o.totalInr || 0), 0);
    const totalDiscounts = paidOrders.reduce((sum, o) => sum + Number(o.discountInr || 0), 0);
    const aov = paidOrders.length > 0 ? Math.round(totalRevenue / paidOrders.length) : 0;
    const bundleIds = new Set(bundlesOnly.map((b) => b.id));
    const bundleSales = paidOrders.filter((o) =>
      o.productIds.some((pid) => bundleIds.has(pid))
    ).length;
    const publishedCount = products.filter((p) => p.published).length;

    return {
      totalRevenue,
      totalDiscounts,
      paidOrderCount: paidOrders.length,
      aov,
      bundleSales,
      publishedCount,
      totalProducts: products.length,
      totalDownloads: downloads.length,
    };
  }, [orders, products, bundlesOnly, downloads]);

  const combinedCustomers = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; email: string; orderCount: number; totalSpent: number; lastOrderMs: number }
    >();

    for (const c of customers) {
      const emailKey = (c.email || '').toLowerCase();
      if (!emailKey) continue;
      map.set(emailKey, {
        key: c.uid,
        name: c.displayName || c.email.split('@')[0] || 'Customer',
        email: c.email,
        orderCount: 0,
        totalSpent: 0,
        lastOrderMs: getMillis(c.createdAt),
      });
    }

    for (const order of orders) {
      if (order.status !== 'paid') continue;
      const emailKey = (order.customerEmail || '').toLowerCase();
      if (!emailKey) continue;
      const existing = map.get(emailKey);
      const ms = getMillis(order.createdAt);
      if (existing) {
        existing.orderCount += 1;
        existing.totalSpent += Number(order.totalInr || 0);
        if (ms > existing.lastOrderMs) existing.lastOrderMs = ms;
        if (!existing.name && order.customerName) existing.name = order.customerName;
      } else {
        map.set(emailKey, {
          key: emailKey,
          name: order.customerName || order.customerEmail.split('@')[0] || 'Customer',
          email: order.customerEmail,
          orderCount: 1,
          totalSpent: Number(order.totalInr || 0),
          lastOrderMs: ms,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.totalSpent - a.totalSpent);
  }, [customers, orders]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return ebooksOnly.filter((p) => {
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [ebooksOnly, searchTerm]);

  const editMatch = currentPath.match(/^\/studio\/products\/([^/]+)\/edit$/);
  const editingProductId = editMatch ? editMatch[1] : null;
  const editingProductRecord = editingProductId
    ? products.find((p) => p.id === editingProductId) || null
    : null;

  const handleSeedStarter = async () => {
    setSeeding(true);
    setErrorBanner(null);
    try {
      await seedStarterCatalogToFirestore();
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load sample catalog.');
    } finally {
      setSeeding(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadAdminData();
      setNoticeBanner('Store records refreshed.');
      setTimeout(() => setNoticeBanner(null), 2500);
    } finally {
      setRefreshing(false);
    }
  };

  const handleTogglePublish = async (product: ProductRecord) => {
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const nextPublished = !product.published;
      const formValues = {
        ...productToFormValues(product),
        published: nextPublished,
      };
      await saveProduct(product.id, formValues, product.categoryName, false);
      await loadAdminData();
      await onCatalogMutated();
      setNoticeBanner(
        nextPublished
          ? `Published "${product.title}" at ${formatInr(product.priceInr)}.`
          : `Moved "${product.title}" to drafts.`
      );
      setTimeout(() => setNoticeBanner(null), 4000);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update product status.');
    }
  };

  const draftProducts = useMemo(() => products.filter((p) => !p.published), [products]);

  const handlePublishAllDrafts = async () => {
    if (draftProducts.length === 0) return;
    setPublishingAll(true);
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      for (const product of draftProducts) {
        const formValues = {
          ...productToFormValues(product),
          published: true,
        };
        await saveProduct(product.id, formValues, product.categoryName, false);
      }
      const count = draftProducts.length;
      await loadAdminData();
      await onCatalogMutated();
      setNoticeBanner(
        `Published ${count} product${count === 1 ? '' : 's'}. Storefront and checkout now use your Firestore prices.`
      );
      setTimeout(() => setNoticeBanner(null), 5000);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to publish draft products.');
    } finally {
      setPublishingAll(false);
    }
  };

  const handleDeleteProduct = async (product: ProductRecord) => {
    setErrorBanner(null);
    try {
      await removeProduct(product.id);
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete product.');
    }
  };

  const handleDeleteCategory = async (category: CategoryRecord) => {
    setErrorBanner(null);
    try {
      await removeCategory(category.id);
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete category.');
    }
  };

  const handleDeleteCoupon = async (coupon: CouponRecord) => {
    setErrorBanner(null);
    try {
      await removeCoupon(coupon.code);
      await loadAdminData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete coupon.');
    }
  };

  const handleStatusChange = async (
    orderId: string,
    status: 'paid' | 'pending' | 'refunded'
  ) => {
    setErrorBanner(null);
    try {
      await updateOrderStatus(orderId, status);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update order status.');
    }
  };

  const handleSignInClick = async () => {
    setSigningIn(true);
    setSignInError(null);
    try {
      const err = await onSignIn();
      if (err) setSignInError(err);
    } finally {
      setSigningIn(false);
    }
  };

  if (!user) {
    return (
      <section className="mx-auto max-w-md px-4 py-20 text-center">
        <div className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F0EA] text-[#1C1B19]">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold text-[#1C1B19]">Store management</h1>
          <p className="text-sm leading-relaxed text-[#575550]">
            Sign in with the verified store administrator Google account to manage books, PDF files, orders, coupons, and settings.
          </p>
          {signInError ? (
            <p className="rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] px-3 py-2 text-xs text-[#575550]">
              {signInError}
            </p>
          ) : null}
          <Button onClick={handleSignInClick} disabled={signingIn} size="lg" className="w-full">
            {signingIn ? 'Opening Google sign-in...' : 'Sign in with Google'}
          </Button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-xs text-[#575550] hover:text-[#1C1B19] cursor-pointer"
          >
            Return to store
          </button>
        </div>
      </section>
    );
  }

  if (!adminAuthorized) {
    return (
      <section className="mx-auto max-w-md px-4 py-20 text-center">
        <div className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-8">
          <h1 className="text-xl font-semibold text-[#1C1B19]">Access denied</h1>
          <p className="text-sm leading-relaxed text-[#575550]">
            Signed in as <span className="font-medium text-[#1C1B19]">{user.email}</span>. Administrator authorization is required.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button variant="outline" onClick={onSignOut}>
              Switch account
            </Button>
            <Button variant="ghost" onClick={() => onNavigate('/')}>
              Back to storefront
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const navItems = [
    { path: '/studio/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { path: '/studio/products', label: 'Products', icon: BookOpen },
    { path: '/studio/bundles', label: 'Bundles', icon: Layers },
    { path: '/studio/categories', label: 'Categories', icon: FolderKanban },
    { path: '/studio/orders', label: 'Orders', icon: Receipt },
    { path: '/studio/customers', label: 'Customers', icon: Users },
    { path: '/studio/analytics', label: 'Analytics', icon: BarChart3 },
    { path: '/studio/settings', label: 'Settings', icon: Settings },
  ];

  const activeHeading =
    currentPath === '/studio/products/new'
      ? 'New eBook'
      : editingProductId
        ? 'Edit Product'
        : navItems.find((n) => n.path === currentPath)?.label || 'Dashboard';

  return (
    <div className="mx-auto flex min-h-[calc(100vh-65px)] max-w-7xl flex-col lg:flex-row">
      <aside className="w-full shrink-0 border-b border-[#E4E1DA] bg-[#F8F6F1] p-4 lg:w-60 lg:border-b-0 lg:border-r lg:p-5">
        <div className="mb-4 flex items-center justify-between px-2">
          <div>
            <p className="text-xs font-semibold text-[#1C1B19]">Store management</p>
            <p className="truncate text-[11px] text-[#7A7770]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="text-xs font-medium text-[#C86432] hover:underline lg:hidden cursor-pointer"
          >
            View store
          </button>
        </div>
        <nav className="flex flex-wrap gap-1 lg:flex-col">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              currentPath === item.path ||
              (item.path === '/studio/products' &&
                (currentPath === '/studio/products/new' || Boolean(editingProductId)));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  onNavigate(item.path);
                }}
                className={cn(
                  'flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                  active
                    ? 'border border-[#E4E1DA] bg-white text-[#1C1B19]'
                    : 'text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19]'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="mt-6 hidden space-y-1 border-t border-[#E4E1DA] pt-4 lg:block">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to storefront
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="flex min-h-[36px] w-full items-center gap-2 rounded-lg px-3 text-xs text-[#7A7770] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-6 lg:p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E1DA] pb-4">
          <div>
            <p className="text-xs text-[#7A7770]">Studio / {activeHeading}</p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#1C1B19]">
              {activeHeading}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(currentPath === '/studio/dashboard' ||
              currentPath === '/studio/orders' ||
              currentPath === '/studio/analytics') ? (
              <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
                Refresh
              </Button>
            ) : null}
            {currentPath === '/studio/products' ? (
              <Button
                variant="accent"
                onClick={() => onNavigate('/studio/products/new')}
                disabled={categories.length === 0}
              >
                <Plus className="h-4 w-4" />
                Add book
              </Button>
            ) : null}
            {currentPath === '/studio/bundles' ? (
              <Button
                variant="accent"
                onClick={() => setBundleModalProduct('new')}
                disabled={categories.length === 0 || ebooksOnly.length === 0}
              >
                <Plus className="h-4 w-4" />
                New bundle
              </Button>
            ) : null}
            {currentPath === '/studio/categories' ? (
              <Button variant="accent" onClick={() => setEditingCategory('new')}>
                <Plus className="h-4 w-4" />
                Add category
              </Button>
            ) : null}
          </div>
        </div>

        {errorBanner ? (
          <div className="mb-6 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
            {errorBanner}
          </div>
        ) : null}

        {noticeBanner ? (
          <div className="mb-6 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-sm text-[#166534]">
            {noticeBanner}
          </div>
        ) : null}

        {!loading && products.length === 0 && categories.length === 0 ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-5">
            <div>
              <p className="text-base font-semibold text-[#1C1B19]">
                Initialize sample catalog in Firestore
              </p>
              <p className="text-sm text-[#575550]">
                Loads starter categories, digital cookbooks, bundles, discount coupons, and announcement settings.
              </p>
            </div>
            <Button onClick={handleSeedStarter} disabled={seeding} variant="accent">
              <Sparkles className="h-4 w-4" />
              {seeding ? 'Loading...' : 'Load sample catalog'}
            </Button>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl bg-[#F3F0EA]" />
              ))}
            </div>
            <div className="h-64 animate-pulse rounded-xl bg-[#F3F0EA]" />
          </div>
        ) : null}

        {/* Dashboard Overview */}
        {!loading && (currentPath === '/studio/dashboard' || currentPath === '/studio/login') ? (
          <div className="space-y-6">
            {draftProducts.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
                <span>
                  {metrics.publishedCount === 0
                    ? `All ${metrics.totalProducts} products in Firestore are saved as drafts, so the website and checkout still use the default sample prices until you publish them.`
                    : `${draftProducts.length} product${draftProducts.length === 1 ? ' is' : 's are'} still saved as draft${draftProducts.length === 1 ? '' : 's'}. Draft changes do not appear on the storefront or at checkout.`}
                </span>
                <Button
                  size="sm"
                  variant="accent"
                  disabled={publishingAll}
                  onClick={handlePublishAllDrafts}
                >
                  {publishingAll ? 'Publishing...' : `Publish all (${draftProducts.length})`}
                </Button>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Paid revenue</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {formatInr(metrics.totalRevenue)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Paid orders</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.paidOrderCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Published products</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.publishedCount} / {metrics.totalProducts}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Verified downloads</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.totalDownloads}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#1C1B19]">Recent orders</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/studio/orders')}
                  className="text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
                >
                  View all orders
                </button>
              </div>
              {orders.length === 0 ? (
                <div className="rounded-xl border border-[#E4E1DA] bg-white p-8 text-center text-sm text-[#575550]">
                  No orders yet. Completed Razorpay checkouts will appear here automatically.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                      <tr>
                        <th className="px-4 py-3">Order</th>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Items</th>
                        <th className="px-4 py-3 text-right">Total</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE9E2]">
                      {orders.slice(0, 8).map((order) => (
                        <tr key={order.id} className="hover:bg-[#F8F6F1]">
                          <td className="px-4 py-3 font-mono text-xs font-medium text-[#1C1B19]">
                            {order.orderNumber}
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-xs font-medium text-[#1C1B19]">{order.customerName}</p>
                            <p className="text-[11px] text-[#7A7770]">{order.customerEmail}</p>
                          </td>
                          <td className="max-w-xs truncate px-4 py-3 text-xs text-[#575550]">
                            {order.itemTitles.join(', ')}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatInr(order.totalInr)}
                          </td>
                          <td className="px-4 py-3 text-xs capitalize text-[#575550]">
                            {order.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* Products List */}
        {!loading && currentPath === '/studio/products' ? (
          <div className="space-y-4">
            {draftProducts.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
                <span>
                  {metrics.publishedCount === 0
                    ? `All ${metrics.totalProducts} products are currently drafts, so price edits will not update the website or Razorpay checkout until published.`
                    : `${draftProducts.length} draft product${draftProducts.length === 1 ? '' : 's'} hidden from storefront and checkout.`}
                </span>
                <Button
                  size="sm"
                  variant="accent"
                  disabled={publishingAll}
                  onClick={handlePublishAllDrafts}
                >
                  {publishingAll ? 'Publishing...' : `Publish all (${draftProducts.length})`}
                </Button>
              </div>
            ) : null}

            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search books..."
                className="pl-9"
              />
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                  <tr>
                    <th className="px-4 py-3">Book</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Price</th>
                    <th className="px-4 py-3">PDF asset</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2]">
                  {filteredProducts.map((product) => (
                    <tr key={product.id} className="hover:bg-[#F8F6F1]">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1C1B19]">{product.title}</p>
                        <p className="text-xs text-[#7A7770]">
                          {product.author} · /products/{product.slug}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#575550]">{product.categoryName}</td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums">
                        {formatInr(product.priceInr)}
                      </td>
                      <td className="px-4 py-3">
                        {product.storagePdfKey ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#F0FDF4] px-2 py-0.5 text-xs font-medium text-[#166534]">
                            <CheckCircle2 className="h-3 w-3" />
                            Uploaded PDF
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#F3F0EA] px-2 py-0.5 text-xs font-medium text-[#575550]">
                            <FileText className="h-3 w-3" />
                            Auto-generated
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleTogglePublish(product)}
                          className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                            product.published
                              ? 'bg-[#F0FDF4] text-[#166534] hover:bg-[#DCFCE7]'
                              : 'bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
                          }`}
                        >
                          {product.published ? 'Published' : 'Draft · Publish'}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onNavigate(`/studio/products/${product.id}/edit`)}
                            aria-label={`Edit ${product.title}`}
                            className="rounded-md p-2 text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteProduct(product)}
                            aria-label={`Delete ${product.title}`}
                            className="rounded-md p-2 text-[#575550] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* Dedicated /studio/products/new or /studio/products/:id/edit */}
        {!loading && (currentPath === '/studio/products/new' || Boolean(editingProductId)) ? (
          <ProductEditorView
            key={editingProductId || 'new'}
            user={user}
            product={editingProductRecord}
            categories={categories}
            onCancel={() => onNavigate('/studio/products')}
            onSaved={async (msg) => {
              await loadAdminData();
              await onCatalogMutated();
              setNoticeBanner(msg);
              setTimeout(() => setNoticeBanner(null), 5000);
              onNavigate('/studio/products');
            }}
          />
        ) : null}

        {/* Bundles Management */}
        {!loading && currentPath === '/studio/bundles' ? (
          <div className="space-y-4">
            {bundlesOnly.some((b) => !b.published) ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
                <span>
                  Draft bundles are hidden from the website and checkout until published.
                </span>
                <Button
                  size="sm"
                  variant="accent"
                  disabled={publishingAll}
                  onClick={handlePublishAllDrafts}
                >
                  {publishingAll ? 'Publishing...' : `Publish all (${draftProducts.length})`}
                </Button>
              </div>
            ) : null}
            {bundlesOnly.length === 0 ? (
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-10 text-center text-sm text-[#575550]">
                No bundles created yet. Combine existing individual books into a discounted bundle pack.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {bundlesOnly.map((bundle) => (
                  <div
                    key={bundle.id}
                    className="flex flex-col justify-between rounded-xl border border-[#E4E1DA] bg-white p-5"
                  >
                    <div className="flex gap-4">
                      <img
                        src={bundle.coverImage}
                        alt={bundle.title}
                        className="h-24 w-18 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-xs font-medium text-[#C86432]">
                          {bundle.bundleProductIds.length} included books ·{' '}
                          {bundle.published ? 'Published' : 'Draft'}
                        </p>
                        <h2 className="truncate text-base font-semibold text-[#1C1B19]">
                          {bundle.title}
                        </h2>
                        <p className="font-mono text-sm font-semibold tabular-nums">
                          {formatInr(bundle.priceInr)}
                          {bundle.compareAtInr > bundle.priceInr ? (
                            <span className="ml-2 text-xs font-normal text-[#8A8780] line-through">
                              {formatInr(bundle.compareAtInr)}
                            </span>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-[#ECE9E2] pt-3">
                      <button
                        type="button"
                        onClick={() => handleTogglePublish(bundle)}
                        className="text-xs font-medium text-[#575550] hover:text-[#1C1B19] cursor-pointer"
                      >
                        {bundle.published ? 'Unpublish' : 'Publish'}
                      </button>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setBundleModalProduct(bundle)}
                        >
                          Edit bundle
                        </Button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(bundle)}
                          aria-label={`Delete ${bundle.title}`}
                          className="rounded-md p-2 text-[#575550] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Categories */}
        {!loading && currentPath === '/studio/categories' ? (
          <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                <tr>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Slug</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE9E2]">
                {categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-[#F8F6F1]">
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{cat.sortOrder}</td>
                    <td className="px-4 py-3 font-medium text-[#1C1B19]">{cat.name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-[#575550]">{cat.slug}</td>
                    <td className="max-w-md truncate px-4 py-3 text-xs text-[#575550]">
                      {cat.description}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditingCategory(cat)}
                          className="rounded-md p-2 text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat)}
                          className="rounded-md p-2 text-[#575550] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* Orders */}
        {!loading && currentPath === '/studio/orders' ? (
          orders.length === 0 ? (
            <div className="rounded-xl border border-[#E4E1DA] bg-white p-10 text-center text-sm text-[#575550]">
              No orders recorded yet. Verified Razorpay guest orders appear here immediately.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                  <tr>
                    <th className="px-4 py-3">Order #</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2]">
                  {orders.map((order) => (
                    <tr key={order.id} className="hover:bg-[#F8F6F1]">
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs font-semibold text-[#1C1B19]">
                          {order.orderNumber}
                        </p>
                        <p className="font-mono text-[10px] text-[#7A7770]">
                          {order.razorpayPaymentId}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs font-medium text-[#1C1B19]">{order.customerName}</p>
                        <p className="text-[11px] text-[#7A7770]">{order.customerEmail}</p>
                      </td>
                      <td className="max-w-xs px-4 py-3 text-xs text-[#575550]">
                        {order.itemTitles.join(', ')}
                        {order.couponCode ? (
                          <span className="ml-2 font-mono text-[10px] text-[#166534]">
                            [{order.couponCode}]
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#575550]">
                        {order.paymentProvider}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        <p>{formatInr(order.totalInr)}</p>
                        {order.currency &&
                        order.currency !== 'INR' &&
                        typeof order.chargedAmountMinor === 'number' ? (
                          <p className="text-[10px] font-normal text-[#7A7770]">
                            Charged {formatMinorPrice(order.chargedAmountMinor, order.currency)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={order.status}
                          aria-label={`Order status for ${order.orderNumber}`}
                          onChange={(e) =>
                            handleStatusChange(
                              order.id,
                              e.target.value as 'paid' | 'pending' | 'refunded'
                            )
                          }
                          className="rounded-lg border border-[#DDD9D0] bg-white px-2 py-1 text-xs font-medium text-[#1C1B19]"
                        >
                          <option value="paid">Paid</option>
                          <option value="pending">Pending</option>
                          <option value="refunded">Refunded</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {/* Customers */}
        {!loading && currentPath === '/studio/customers' ? (
          combinedCustomers.length === 0 ? (
            <div className="rounded-xl border border-[#E4E1DA] bg-white p-10 text-center text-sm text-[#575550]">
              No customers yet. Customer names and emails appear here after completed orders.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3 text-right">Orders</th>
                    <th className="px-4 py-3 text-right">Total spent</th>
                    <th className="px-4 py-3">Last activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2]">
                  {combinedCustomers.map((c) => (
                    <tr key={c.key} className="hover:bg-[#F8F6F1]">
                      <td className="px-4 py-3 font-medium text-[#1C1B19]">{c.name}</td>
                      <td className="px-4 py-3 text-xs text-[#575550]">{c.email}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {c.orderCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatInr(c.totalSpent)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#7A7770]">
                        {c.lastOrderMs ? new Date(c.lastOrderMs).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {/* Analytics & Verified PDF Download Audit Log */}
        {!loading && currentPath === '/studio/analytics' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Average order value</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {formatInr(metrics.aov)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Orders with bundles</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {metrics.bundleSales}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Coupon discounts</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#2D6A4F]">
                  {formatInr(metrics.totalDiscounts)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Verified PDF downloads</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#C86432]">
                  {metrics.totalDownloads}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
              <h2 className="mb-4 text-base font-semibold text-[#1C1B19]">
                Verified PDF download log
              </h2>
              {downloads.length === 0 ? (
                <p className="text-sm text-[#575550]">
                  No PDF downloads recorded yet. Entries appear when verified buyers download their cookbooks.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E4E1DA] text-xs text-[#575550]">
                      <tr>
                        <th className="py-2 pr-4">File</th>
                        <th className="py-2 pr-4">Product ID</th>
                        <th className="py-2 pr-4">Order ID</th>
                        <th className="py-2">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE9E2]">
                      {downloads.slice(0, 30).map((dl) => {
                        const ms = getMillis(dl.createdAt);
                        return (
                          <tr key={dl.id}>
                            <td className="py-2 pr-4 font-mono text-xs text-[#1C1B19]">
                              {dl.fileName}
                            </td>
                            <td className="py-2 pr-4 font-mono text-xs text-[#575550]">
                              {dl.productId}
                            </td>
                            <td className="py-2 pr-4 font-mono text-xs text-[#7A7770]">
                              {dl.orderId}
                            </td>
                            <td className="py-2 font-mono text-xs text-[#7A7770]">
                              {ms ? new Date(ms).toLocaleString() : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* Settings + Discount Coupons CRUD */}
        {!loading && currentPath === '/studio/settings' ? (
          <div className="space-y-8">
            <StudioSettingsView onSavedSettings={onCatalogMutated} />

            <section className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-semibold text-[#1C1B19]">
                    <Tag className="h-4 w-4 text-[#C86432]" />
                    Discount coupons
                  </h2>
                  <p className="text-xs text-[#575550]">
                    Validated server-side during Razorpay checkout.
                  </p>
                </div>
                <Button size="sm" variant="accent" onClick={() => setEditingCoupon('new')}>
                  <Plus className="h-4 w-4" />
                  Add coupon
                </Button>
              </div>

              {coupons.length === 0 ? (
                <p className="rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] p-4 text-xs text-[#575550]">
                  No coupons stored in Firestore yet. Add a coupon or load the sample catalog to create WELCOME10 and BUNDLE100.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E4E1DA] text-xs text-[#575550]">
                      <tr>
                        <th className="py-2 pr-4">Code</th>
                        <th className="py-2 pr-4">Discount</th>
                        <th className="py-2 pr-4">Min order</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE9E2]">
                      {coupons.map((coupon) => (
                        <tr key={coupon.code}>
                          <td className="py-2.5 pr-4">
                            <p className="font-mono text-xs font-semibold text-[#1C1B19]">
                              {coupon.code}
                            </p>
                            <p className="text-[11px] text-[#7A7770]">{coupon.description}</p>
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-xs">
                            {coupon.discountType === 'percent'
                              ? `${coupon.discountValue}% off`
                              : `${formatInr(coupon.discountValue)} off`}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-xs tabular-nums">
                            {formatInr(coupon.minOrderInr)}
                          </td>
                          <td className="py-2.5 pr-4 text-xs">
                            <span className={coupon.active ? 'text-[#166534]' : 'text-[#7A7770]'}>
                              {coupon.active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setEditingCoupon(coupon)}
                                className="rounded-md p-1.5 text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCoupon(coupon)}
                                className="rounded-md p-1.5 text-[#575550] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}
      </main>

      <CategoryFormModal
        open={editingCategory !== null}
        category={editingCategory === 'new' ? null : editingCategory}
        onClose={() => setEditingCategory(null)}
        onSaved={async () => {
          setEditingCategory(null);
          await loadAdminData();
          await onCatalogMutated();
        }}
      />

      <CouponFormModal
        open={editingCoupon !== null}
        coupon={editingCoupon === 'new' ? null : editingCoupon}
        onClose={() => setEditingCoupon(null)}
        onSaved={async () => {
          setEditingCoupon(null);
          await loadAdminData();
        }}
      />

      <BundleFormModal
        open={bundleModalProduct !== null}
        bundle={bundleModalProduct === 'new' ? null : bundleModalProduct}
        ebooks={ebooksOnly}
        categories={categories}
        onClose={() => setBundleModalProduct(null)}
        onSaved={async (msg) => {
          setBundleModalProduct(null);
          await loadAdminData();
          await onCatalogMutated();
          setNoticeBanner(msg);
          setTimeout(() => setNoticeBanner(null), 5000);
        }}
      />
    </div>
  );
}

interface ProductEditorViewProps {
  user: User;
  product: ProductRecord | null;
  categories: CategoryRecord[];
  onCancel: () => void;
  onSaved: (message: string) => Promise<void>;
}

function ProductEditorView({
  user,
  product,
  categories,
  onCancel,
  onSaved,
}: ProductEditorViewProps) {
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const defaultValues: ProductFormValues = useMemo(
    () =>
      product
        ? productToFormValues(product)
        : {
            title: '',
            slug: '',
            subtitle: '',
            description: '',
            author: '',
            productType: 'ebook',
            categoryId: categories[0]?.id || '',
            priceInr: 499,
            compareAtInr: 0,
            coverImage: STUDIO_COVER_GALLERY[0].path,
            previewImagesText: '',
            accentHex: '#C86432',
            pages: 140,
            recipeCount: 40,
            edition: 'Digital PDF',
            fileName: 'food-nest-book.pdf',
            fileSizeLabel: '18.0 MB',
            storagePdfKey: '',
            bundleProductIds: [],
            published: true,
            featured: false,
            tableOfContentsText: '01. Pantry Basics\n02. Main Recipes',
            sampleRecipesText: 'Roasted Seasonal Vegetables\nLemon Herb Pasta',
          },
    [product, categories]
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<ProductFormValues>({
    resolver: zodResolver(productSchema) as never,
    defaultValues,
  });

  const selectedCover = watch('coverImage');
  const storagePdfKey = watch('storagePdfKey');
  const isPublished = watch('published');

  const handleImageUpload = async (file: File, target: 'cover' | 'preview') => {
    setUploadingImage(true);
    setFormError(null);
    try {
      const url = await uploadImageToServer(user, file);
      if (target === 'cover') {
        setValue('coverImage', url);
      } else {
        const current = watch('previewImagesText') || '';
        setValue('previewImagesText', current ? `${current}\n${url}` : url);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handlePdfUpload = async (file: File) => {
    setUploadingPdf(true);
    setFormError(null);
    try {
      const uploaded = await uploadPdfToServer(user, file);
      setValue('storagePdfKey', uploaded.storagePdfKey);
      setValue('fileSizeLabel', uploaded.fileSizeLabel);
      setValue('fileName', file.name);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setUploadingPdf(false);
    }
  };

  const onSubmit = async (values: ProductFormValues) => {
    setSaving(true);
    setFormError(null);
    try {
      const cat = categories.find((c) => c.id === values.categoryId);
      const id = product ? product.id : values.slug || slugify(values.title);
      await saveProduct(id, values, cat?.name || 'Cookbook', !product);
      await onSaved(
        values.published
          ? `Saved "${values.title}" at ${formatInr(Number(values.priceInr))} (Published — live on website & checkout).`
          : `Saved "${values.title}" as a Draft — publish it to apply ${formatInr(Number(values.priceInr))} on the website & checkout.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save product.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="max-w-4xl space-y-6 rounded-xl border border-[#E4E1DA] bg-white p-6"
    >
      {formError ? (
        <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          {formError}
        </p>
      ) : null}

      {!isPublished ? (
        <p className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
          This book is currently a <strong>Draft</strong>. Price and content edits will not appear on the storefront or at Razorpay checkout until you check &ldquo;Published on storefront&rdquo; below and save.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prod-title">Title</Label>
          <Input
            id="prod-title"
            {...register('title')}
            onChange={(e) => {
              register('title').onChange(e);
              if (!product) {
                setValue('slug', slugify(e.target.value));
              }
            }}
          />
          {errors.title ? <p className="text-xs text-[#DC2626]">{errors.title.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-slug">URL slug</Label>
          <Input id="prod-slug" {...register('slug')} className="font-mono text-xs" />
          {errors.slug ? <p className="text-xs text-[#DC2626]">{errors.slug.message}</p> : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prod-subtitle">Short description</Label>
        <Input id="prod-subtitle" {...register('subtitle')} />
        {errors.subtitle ? <p className="text-xs text-[#DC2626]">{errors.subtitle.message}</p> : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prod-desc">Full description</Label>
        <Textarea id="prod-desc" {...register('description')} rows={4} />
        {errors.description ? (
          <p className="text-xs text-[#DC2626]">{errors.description.message}</p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="prod-author">Author</Label>
          <Input id="prod-author" {...register('author')} />
          {errors.author ? <p className="text-xs text-[#DC2626]">{errors.author.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-cat">Category</Label>
          <select
            id="prod-cat"
            {...register('categoryId')}
            className="flex min-h-[44px] w-full rounded-lg border border-[#DDD9D0] bg-white px-3 text-sm"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-price">Price (INR)</Label>
          <Input id="prod-price" type="number" min="0" step="1" {...register('priceInr')} />
          {errors.priceInr ? <p className="text-xs text-[#DC2626]">{errors.priceInr.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-compare">Original price</Label>
          <Input id="prod-compare" type="number" min="0" step="1" {...register('compareAtInr')} />
          {errors.compareAtInr ? <p className="text-xs text-[#DC2626]">{errors.compareAtInr.message}</p> : null}
        </div>
      </div>

      {/* Private PDF Upload */}
      <div className="space-y-3 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Label>Private PDF eBook file</Label>
            <p className="text-xs text-[#7A7770]">
              Stored privately in <span className="font-mono">storage/private-pdfs/</span> and delivered via expiring signed URLs.
            </p>
          </div>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#DDD9D0] bg-white px-3.5 text-xs font-medium text-[#1C1B19] hover:bg-[#EFEBE2]">
            <Upload className="h-3.5 w-3.5" />
            {uploadingPdf ? 'Uploading PDF...' : 'Upload PDF'}
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePdfUpload(file);
              }}
            />
          </label>
        </div>
        {storagePdfKey ? (
          <p className="flex items-center gap-1.5 font-mono text-xs text-[#166534]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Attached: {storagePdfKey}
          </p>
        ) : (
          <p className="text-xs text-[#7A7770]">
            No custom PDF uploaded — customers receive a formatted digital edition generated automatically from the book details and sample recipes.
          </p>
        )}
      </div>

      {/* Cover Image Upload & Gallery */}
      <div className="space-y-3 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>Cover image</Label>
          <div className="flex gap-2">
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD9D0] bg-white px-3 text-xs font-medium hover:bg-[#EFEBE2]">
              <Upload className="h-3.5 w-3.5" />
              {uploadingImage ? 'Uploading...' : 'Upload cover'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImageUpload(file, 'cover');
                }}
              />
            </label>
            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD9D0] bg-white px-3 text-xs font-medium hover:bg-[#EFEBE2]">
              <Plus className="h-3.5 w-3.5" />
              Add preview image
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImageUpload(file, 'preview');
                }}
              />
            </label>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {STUDIO_COVER_GALLERY.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                setValue('coverImage', item.path);
                setValue('accentHex', item.accent);
              }}
              className={cn(
                'overflow-hidden rounded-lg border p-0.5 cursor-pointer',
                selectedCover === item.path
                  ? 'border-[#C86432] ring-1 ring-[#C86432]'
                  : 'border-[#E4E1DA]'
              )}
            >
              <img src={item.path} alt={item.label} className="aspect-[3/4] w-full rounded object-cover" />
            </button>
          ))}
        </div>
        <Input {...register('coverImage')} placeholder="/uploads/..." className="font-mono text-xs" />
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="prod-pages">Pages</Label>
          <Input id="prod-pages" type="number" {...register('pages')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-recipes">Recipes</Label>
          <Input id="prod-recipes" type="number" {...register('recipeCount')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-edition">Edition</Label>
          <Input id="prod-edition" {...register('edition')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-accent">Accent color</Label>
          <Input id="prod-accent" {...register('accentHex')} className="font-mono text-xs" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prod-file">Download file name</Label>
          <Input id="prod-file" {...register('fileName')} className="font-mono text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-size">File size label</Label>
          <Input id="prod-size" {...register('fileSizeLabel')} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prod-toc">Table of contents (one line each)</Label>
          <Textarea id="prod-toc" {...register('tableOfContentsText')} rows={4} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-sample">Sample recipes (one line each)</Label>
          <Textarea id="prod-sample" {...register('sampleRecipesText')} rows={4} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prod-previews">Additional preview image URLs (one line each)</Label>
        <Textarea id="prod-previews" {...register('previewImagesText')} rows={2} className="font-mono text-xs" />
      </div>

      <div className="flex flex-wrap items-center gap-6">
        <label className="flex items-center gap-2 text-sm text-[#1C1B19] cursor-pointer">
          <input type="checkbox" {...register('published')} className="h-4 w-4 accent-[#C86432]" />
          Published on storefront
        </label>
        <label className="flex items-center gap-2 text-sm text-[#1C1B19] cursor-pointer">
          <input type="checkbox" {...register('featured')} className="h-4 w-4 accent-[#C86432]" />
          Featured in popular books
        </label>
      </div>

      <div className="flex justify-end gap-2 border-t border-[#E4E1DA] pt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="accent" disabled={saving || uploadingImage || uploadingPdf}>
          {saving ? 'Saving...' : product ? 'Save changes' : 'Create book'}
        </Button>
      </div>
    </form>
  );
}

interface BundleFormModalProps {
  open: boolean;
  bundle: ProductRecord | null;
  ebooks: ProductRecord[];
  categories: CategoryRecord[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

function BundleFormModal({
  open,
  bundle,
  ebooks,
  categories,
  onClose,
  onSaved,
}: BundleFormModalProps) {
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [priceInr, setPriceInr] = useState(999);
  const [compareAtInr, setCompareAtInr] = useState(1497);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [published, setPublished] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (bundle) {
      setTitle(bundle.title);
      setSubtitle(bundle.subtitle);
      setPriceInr(bundle.priceInr);
      setCompareAtInr(bundle.compareAtInr);
      setSelectedIds(bundle.bundleProductIds || []);
      setPublished(bundle.published);
    } else {
      setTitle('');
      setSubtitle('');
      setPriceInr(999);
      setCompareAtInr(1497);
      setSelectedIds(ebooks.slice(0, 2).map((b) => b.id));
      setPublished(true);
    }
    setError(null);
  }, [open, bundle, ebooks]);

  const toggleBook = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (!title.trim() || selectedIds.length < 2) {
      setError('Enter a bundle title and select at least 2 books.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const included = ebooks.filter((b) => selectedIds.includes(b.id));
      const slug = bundle ? bundle.slug : slugify(title);
      const id = bundle ? bundle.id : slug;
      const catId = bundle?.categoryId || categories[0]?.id || 'baking';
      const catName = categories.find((c) => c.id === catId)?.name || 'Bundle';
      await saveProduct(
        id,
        {
          title: title.trim(),
          slug,
          subtitle: subtitle.trim() || `${included.length} digital cookbooks together.`,
          description:
            bundle?.description ||
            `Includes ${included.map((b) => b.title).join(', ')} for instant PDF download.`,
          author: bundle?.author || 'Food Nest Collective',
          productType: 'bundle',
          categoryId: catId,
          priceInr: Number(priceInr),
          compareAtInr: Number(compareAtInr),
          coverImage: bundle?.coverImage || included[0]?.coverImage || STUDIO_COVER_GALLERY[0].path,
          previewImagesText: included.map((b) => b.coverImage).join('\n'),
          accentHex: bundle?.accentHex || '#C86432',
          pages: included.reduce((sum, b) => sum + b.pages, 0),
          recipeCount: included.reduce((sum, b) => sum + b.recipeCount, 0),
          edition: `${included.length}-Book Bundle`,
          fileName: `${slug}.pdf`,
          fileSizeLabel: `${included.length} PDFs`,
          storagePdfKey: bundle?.storagePdfKey || '',
          bundleProductIds: selectedIds,
          published,
          featured: true,
          tableOfContentsText: included.map((b, i) => `0${i + 1}. ${b.title}`).join('\n'),
          sampleRecipesText: included.flatMap((b) => b.sampleRecipes.slice(0, 2)).join('\n'),
        },
        catName,
        !bundle
      );
      await onSaved(
        published
          ? `Saved bundle "${title.trim()}" at ${formatInr(Number(priceInr))} (Published — live on website & checkout).`
          : `Saved bundle "${title.trim()}" as a Draft — publish it to apply ${formatInr(Number(priceInr))} on the website & checkout.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save bundle.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={bundle ? 'Edit bundle' : 'New bundle'}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 p-6">
        {error ? (
          <p className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">{error}</p>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="bundle-title">Bundle title</Label>
          <Input id="bundle-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bundle-subtitle">Short description</Label>
          <Input
            id="bundle-subtitle"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="bundle-price">Bundle price (INR)</Label>
            <Input
              id="bundle-price"
              type="number"
              value={priceInr}
              onChange={(e) => setPriceInr(Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bundle-compare">Combined value (INR)</Label>
            <Input
              id="bundle-compare"
              type="number"
              value={compareAtInr}
              onChange={(e) => setCompareAtInr(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Included books ({selectedIds.length})</Label>
          <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] p-2.5">
            {ebooks.map((book) => (
              <label
                key={book.id}
                className="flex items-center justify-between gap-2 rounded-md bg-white px-3 py-2 text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(book.id)}
                    onChange={() => toggleBook(book.id)}
                    className="h-4 w-4 accent-[#C86432]"
                  />
                  <span className="font-medium text-[#1C1B19]">{book.title}</span>
                </span>
                <span className="font-mono text-[#7A7770]">{formatInr(book.priceInr)}</span>
              </label>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm text-[#1C1B19] cursor-pointer">
          <input
            type="checkbox"
            checked={published}
            onChange={(e) => setPublished(e.target.checked)}
            className="h-4 w-4 accent-[#C86432]"
          />
          Published on storefront
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="accent" disabled={saving} onClick={handleSave}>
            {saving ? 'Saving...' : 'Save bundle'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface CategoryFormModalProps {
  open: boolean;
  category: CategoryRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function CategoryFormModal({ open, category, onClose, onSaved }: CategoryFormModalProps) {
  const [saving, setSaving] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(categorySchema) as never,
  });

  useEffect(() => {
    if (!open) return;
    if (category) {
      reset({
        name: category.name,
        slug: category.slug,
        description: category.description,
        accentColor: category.accentColor,
        sortOrder: category.sortOrder,
      });
    } else {
      reset({
        name: '',
        slug: '',
        description: '',
        accentColor: '#C86432',
        sortOrder: 1,
      });
    }
  }, [open, category, reset]);

  const onSubmit = async (values: CategoryFormValues) => {
    setSaving(true);
    try {
      const id = category ? category.id : values.slug || slugify(values.name);
      await saveCategory(id, values, !category);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={category ? 'Edit category' : 'New category'}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 p-6">
        <div className="space-y-1.5">
          <Label htmlFor="cat-name">Name</Label>
          <Input id="cat-name" {...register('name')} />
          {errors.name ? <p className="text-xs text-[#DC2626]">{errors.name.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cat-slug">Slug</Label>
          <Input id="cat-slug" {...register('slug')} className="font-mono text-xs" />
          {errors.slug ? <p className="text-xs text-[#DC2626]">{errors.slug.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cat-desc">Description</Label>
          <Textarea id="cat-desc" {...register('description')} rows={3} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="cat-color">Accent color</Label>
            <Input id="cat-color" {...register('accentColor')} className="font-mono text-xs" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-order">Sort order</Label>
            <Input id="cat-order" type="number" {...register('sortOrder')} />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={saving}>
            {saving ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

interface CouponFormModalProps {
  open: boolean;
  coupon: CouponRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function CouponFormModal({ open, coupon, onClose, onSaved }: CouponFormModalProps) {
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CouponFormValues>({
    resolver: zodResolver(couponSchema) as never,
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (coupon) {
      reset({
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        minOrderInr: coupon.minOrderInr,
        active: coupon.active,
        description: coupon.description,
      });
    } else {
      reset({
        code: '',
        discountType: 'percent',
        discountValue: 10,
        minOrderInr: 400,
        active: true,
        description: '',
      });
    }
  }, [open, coupon, reset]);

  const onSubmit = async (values: CouponFormValues) => {
    setSaving(true);
    setFormError(null);
    try {
      await saveCoupon(values, !coupon);
      await onSaved();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save coupon.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={coupon ? `Edit coupon ${coupon.code}` : 'New coupon'}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 p-6">
        {formError ? (
          <p className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">{formError}</p>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="cpn-code">Code</Label>
          <Input
            id="cpn-code"
            {...register('code')}
            disabled={Boolean(coupon)}
            className="font-mono uppercase"
            placeholder="WELCOME10"
          />
          {errors.code ? <p className="text-xs text-[#DC2626]">{errors.code.message}</p> : null}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="cpn-type">Type</Label>
            <select
              id="cpn-type"
              {...register('discountType')}
              className="flex min-h-[44px] w-full rounded-lg border border-[#DDD9D0] bg-white px-3 text-sm"
            >
              <option value="percent">Percent (%)</option>
              <option value="fixed">Fixed (₹)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cpn-val">Value</Label>
            <Input id="cpn-val" type="number" {...register('discountValue')} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cpn-min">Minimum order (INR)</Label>
          <Input id="cpn-min" type="number" {...register('minOrderInr')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cpn-desc">Description</Label>
          <Input id="cpn-desc" {...register('description')} placeholder="10% off orders ₹400+" />
          {errors.description ? (
            <p className="text-xs text-[#DC2626]">{errors.description.message}</p>
          ) : null}
        </div>
        <label className="flex items-center gap-2 text-sm text-[#1C1B19] cursor-pointer">
          <input type="checkbox" {...register('active')} className="h-4 w-4 accent-[#C86432]" />
          Active
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={saving}>
            {saving ? 'Saving...' : 'Save coupon'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function StudioSettingsView({
  onSavedSettings,
}: {
  onSavedSettings: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const { register, handleSubmit, reset } = useForm<StoreSettingsFormValues>({
    resolver: zodResolver(storeSettingsSchema) as never,
    defaultValues: {
      announcementEnabled: true,
      announcementText: '',
      supportEmail: 'hello@foodnest.store',
    },
  });

  useEffect(() => {
    fetchStoreSettings().then((s) =>
      reset({
        announcementEnabled: s.announcementEnabled,
        announcementText: s.announcementText,
        supportEmail: s.supportEmail,
      })
    );
  }, [reset]);

  const onSubmit = async (values: StoreSettingsFormValues) => {
    setSaving(true);
    setSavedNotice(false);
    try {
      await saveStoreSettings(values);
      await onSavedSettings();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="max-w-2xl space-y-5 rounded-xl border border-[#E4E1DA] bg-white p-6"
    >
      <div>
        <h2 className="text-base font-semibold text-[#1C1B19]">Announcement bar &amp; support</h2>
        <p className="text-xs text-[#575550]">
          Controls the slim top promo banner and customer support email on Food Nest.
        </p>
      </div>

      <label className="flex items-center gap-2 text-sm text-[#1C1B19] cursor-pointer">
        <input
          type="checkbox"
          {...register('announcementEnabled')}
          className="h-4 w-4 accent-[#C86432]"
        />
        Show top announcement bar
      </label>

      <div className="space-y-1.5">
        <Label htmlFor="set-text">Announcement text</Label>
        <Input
          id="set-text"
          {...register('announcementText')}
          placeholder="Use code WELCOME10 for 10% off your first digital book or bundle."
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="set-email">Support email</Label>
        <Input id="set-email" type="email" {...register('supportEmail')} />
      </div>

      <div className="flex items-center justify-between pt-2">
        {savedNotice ? (
          <span className="text-xs font-medium text-[#166534]">Settings saved.</span>
        ) : (
          <span />
        )}
        <Button type="submit" variant="accent" disabled={saving}>
          {saving ? 'Saving...' : 'Save settings'}
        </Button>
      </div>
    </form>
  );
}
