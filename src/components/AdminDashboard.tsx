import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  FolderKanban,
  Layers,
  LayoutDashboard,
  Lock,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { STUDIO_COVER_GALLERY } from '../data/seedCatalog.ts';
import { auth } from '../lib/firebase.ts';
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
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [editingCategory, setEditingCategory] = useState<CategoryRecord | 'new' | null>(null);
  const [editingCoupon, setEditingCoupon] = useState<CouponRecord | 'new' | null>(null);
  const [bundleModalProduct, setBundleModalProduct] = useState<ProductRecord | 'new' | null>(null);

  const adminAuthorized = isUserAdmin(user);

  const loadAdminData = useCallback(async () => {
    if (!adminAuthorized) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [catalogData, salesData] = await Promise.all([
        fetchAdminCatalog(),
        fetchAdminOrdersAndCustomers(),
      ]);
      setCategories(catalogData.categories);
      setProducts(catalogData.products);
      setCoupons(catalogData.coupons);
      setOrders(salesData.orders);
      setCustomers(salesData.customers);
      setDownloads(salesData.downloads);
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

  // Redirect /studio/login to /studio/dashboard automatically once authenticated as admin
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

  const customerSummaries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const byEmail = new Map<
      string,
      { uid: string; displayName: string; email: string; orderCount: number; totalSpentInr: number }
    >();

    for (const c of customers) {
      const key = c.email.trim().toLowerCase();
      if (!key) continue;
      byEmail.set(key, {
        uid: c.uid,
        displayName: c.displayName,
        email: c.email,
        orderCount: 0,
        totalSpentInr: 0,
      });
    }

    for (const o of orders) {
      if (o.status !== 'paid') continue;
      const key = o.customerEmail.trim().toLowerCase();
      if (!key) continue;
      const existing = byEmail.get(key);
      if (existing) {
        existing.orderCount += 1;
        existing.totalSpentInr += o.totalInr;
      } else {
        byEmail.set(key, {
          uid: `email:${key}`,
          displayName: o.customerName,
          email: o.customerEmail,
          orderCount: 1,
          totalSpentInr: o.totalInr,
        });
      }
    }

    return Array.from(byEmail.values()).filter((c) => {
      if (!q) return true;
      return c.displayName.toLowerCase().includes(q) || c.email.toLowerCase().includes(q);
    });
  }, [customers, orders, searchTerm]);

  const metrics = useMemo(() => {
    const paidOrders = orders.filter((o) => o.status === 'paid');
    const revenueInr = paidOrders.reduce((sum, o) => sum + o.totalInr, 0);
    const publishedCount = products.filter((p) => p.published).length;
    return {
      revenueInr,
      paidOrdersCount: paidOrders.length,
      publishedCount,
      totalProducts: products.length,
      customerCount: customerSummaries.length,
      downloadCount: downloads.length,
    };
  }, [orders, products, customerSummaries.length, downloads]);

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

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerEmail.toLowerCase().includes(q)
    );
  }, [orders, searchTerm]);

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
      setErrorBanner(err instanceof Error ? err.message : 'Failed to publish starter catalog.');
    } finally {
      setSeeding(false);
    }
  };

  const handleTogglePublish = async (product: ProductRecord) => {
    try {
      await saveProduct(
        product.id,
        {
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
          storagePdfKey: product.storagePdfKey,
          bundleProductIds: product.bundleProductIds,
          published: !product.published,
          featured: product.featured,
          tableOfContentsText: product.tableOfContents.join('\n'),
          sampleRecipesText: product.sampleRecipes.join('\n'),
        },
        product.categoryName,
        false
      );
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update product status.');
    }
  };

  const handleDeleteProduct = async (product: ProductRecord) => {
    try {
      await removeProduct(product.id);
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete product.');
    }
  };

  const handleDeleteCategory = async (category: CategoryRecord) => {
    try {
      await removeCategory(category.id);
      await loadAdminData();
      await onCatalogMutated();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete category.');
    }
  };

  const handleStatusChange = async (
    orderId: string,
    status: 'paid' | 'pending' | 'refunded'
  ) => {
    try {
      await updateOrderStatus(orderId, status);
      await loadAdminData();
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
            Sign in with the verified store administrator Google account to access Food Nest management tools.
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
    { path: '/studio/orders', label: 'Orders', icon: ReceiptText },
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
        <div className="mt-6 hidden border-t border-[#E4E1DA] pt-4 lg:block">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-[#575550] hover:bg-[#EFEBE2] hover:text-[#1C1B19] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to storefront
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
          <div className="flex items-center gap-2">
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

        {!loading && products.length === 0 && categories.length === 0 ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-5">
            <div>
              <p className="text-base font-semibold text-[#1C1B19]">
                Initialize store catalog in Firestore
              </p>
              <p className="text-sm text-[#575550]">
                Load the sample categories, individual eBooks, bundles, and starter coupon codes.
              </p>
            </div>
            <Button onClick={handleSeedStarter} disabled={seeding} variant="accent">
              <Sparkles className="h-4 w-4" />
              {seeding ? 'Publishing...' : 'Load sample catalog'}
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
          <div className="space-y-8">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Revenue</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {formatInr(metrics.revenueInr)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Paid orders</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.paidOrdersCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Published items</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.publishedCount} / {metrics.totalProducts}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Customers</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                  {metrics.customerCount}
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
                  No orders yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                      <tr>
                        <th className="px-4 py-3">Order</th>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Items</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE9E2]">
                      {orders.slice(0, 6).map((order) => (
                        <tr key={order.id}>
                          <td className="px-4 py-3 font-mono text-xs">{order.orderNumber}</td>
                          <td className="px-4 py-3 text-xs">
                            <p className="font-medium text-[#1C1B19]">{order.customerName}</p>
                            <p className="text-[#7A7770]">{order.customerEmail}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-[#575550]">
                            {order.itemTitles.join(', ')}
                          </td>
                          <td className="px-4 py-3 capitalize text-xs font-medium text-[#2D6A4F]">
                            {order.status}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-medium tabular-nums">
                            {formatInr(order.totalInr)}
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
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search eBooks..."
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
                          {product.author} · {product.fileName}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#575550]">{product.categoryName}</td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums">
                        {formatInr(product.priceInr)}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => handleTogglePublish(product)}
                          className={`text-xs font-medium cursor-pointer ${
                            product.published ? 'text-[#2D6A4F]' : 'text-[#7A7770]'
                          }`}
                        >
                          {product.published ? 'Published' : 'Archived'}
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
            product={editingProductRecord}
            categories={categories}
            onCancel={() => onNavigate('/studio/products')}
            onSaved={async () => {
              await loadAdminData();
              await onCatalogMutated();
              onNavigate('/studio/products');
            }}
          />
        ) : null}

        {/* Bundles Management */}
        {!loading && currentPath === '/studio/bundles' ? (
          <div className="space-y-4">
            {bundlesOnly.length === 0 ? (
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-10 text-center text-sm text-[#575550]">
                No bundles created yet. Combine existing individual eBooks into a bundle without uploading duplicate PDFs.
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
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-xs font-medium text-[#C86432]">
                          {bundle.bundleProductIds.length} included eBooks ·{' '}
                          {bundle.published ? 'Published' : 'Unpublished'}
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
          <div className="space-y-4">
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search orders..."
                className="pl-9"
              />
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Coupon</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2]">
                  {filteredOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-[#F8F6F1]">
                      <td className="px-4 py-3 font-mono text-xs">{order.orderNumber}</td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-medium text-[#1C1B19]">{order.customerName}</p>
                        <p className="text-[#7A7770]">{order.customerEmail}</p>
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-xs text-[#575550]">
                        {order.itemTitles.join(', ')}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#575550]">
                        {order.couponCode || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums">
                        {formatInr(order.totalInr)}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={order.status}
                          onChange={(e) =>
                            handleStatusChange(
                              order.id,
                              e.target.value as 'paid' | 'pending' | 'refunded'
                            )
                          }
                          className="rounded-md border border-[#DDD9D0] bg-white px-2.5 py-1.5 text-xs font-medium"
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
          </div>
        ) : null}

        {/* Customers */}
        {!loading && currentPath === '/studio/customers' ? (
          <div className="space-y-4">
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search customers..."
                className="pl-9"
              />
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E4E1DA] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E4E1DA] bg-[#F8F6F1] text-xs font-semibold text-[#575550]">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3 text-right">Orders</th>
                    <th className="px-4 py-3 text-right">Total spent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2]">
                  {customerSummaries.map((cust) => (
                    <tr key={cust.uid} className="hover:bg-[#F8F6F1]">
                      <td className="px-4 py-3 font-medium text-[#1C1B19]">{cust.displayName}</td>
                      <td className="px-4 py-3 text-xs text-[#575550]">{cust.email}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {cust.orderCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-medium tabular-nums">
                        {formatInr(cust.totalSpentInr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* Analytics */}
        {!loading && currentPath === '/studio/analytics' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Average order value</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {metrics.paidOrdersCount > 0
                    ? formatInr(Math.round(metrics.revenueInr / metrics.paidOrdersCount))
                    : formatInr(0)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Bundle offerings</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {bundlesOnly.length}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
                <p className="text-xs font-medium text-[#575550]">Verified PDF downloads</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {metrics.downloadCount}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E1DA] bg-white p-5">
              <h2 className="mb-4 text-base font-semibold text-[#1C1B19]">
                Recent download audit log
              </h2>
              {downloads.length === 0 ? (
                <p className="text-sm text-[#575550]">No PDF downloads recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E4E1DA] text-xs text-[#575550]">
                      <tr>
                        <th className="py-2 pr-4">File</th>
                        <th className="py-2 pr-4">Order ID</th>
                        <th className="py-2">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE9E2]">
                      {downloads.slice(0, 12).map((dl) => (
                        <tr key={dl.id}>
                          <td className="py-2.5 pr-4 font-mono text-xs">{dl.fileName}</td>
                          <td className="py-2.5 pr-4 font-mono text-xs text-[#575550]">
                            {dl.orderId}
                          </td>
                          <td className="py-2.5 font-mono text-xs text-[#575550]">
                            {getMillis(dl.createdAt)
                              ? new Date(getMillis(dl.createdAt)).toLocaleDateString('en-IN')
                              : 'Recent'}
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

        {/* Settings & Coupons */}
        {!loading && currentPath === '/studio/settings' ? (
          <StudioSettingsView
            coupons={coupons}
            onAddCoupon={() => setEditingCoupon('new')}
            onEditCoupon={(c) => setEditingCoupon(c)}
            onDeleteCoupon={async (code) => {
              await removeCoupon(code);
              await loadAdminData();
            }}
            onSavedSettings={onCatalogMutated}
          />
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
        onSaved={async () => {
          setBundleModalProduct(null);
          await loadAdminData();
          await onCatalogMutated();
        }}
      />
    </div>
  );
}

interface ProductEditorViewProps {
  product: ProductRecord | null;
  categories: CategoryRecord[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}

function ProductEditorView({
  product,
  categories,
  onCancel,
  onSaved,
}: ProductEditorViewProps) {
  const [saving, setSaving] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const defaultValues: ProductFormValues = useMemo(
    () => ({
      title: product?.title || '',
      slug: product?.slug || '',
      subtitle: product?.subtitle || '',
      description: product?.description || '',
      author: product?.author || '',
      productType: product?.productType || 'ebook',
      categoryId: product?.categoryId || categories[0]?.id || '',
      priceInr: product?.priceInr ?? 499,
      compareAtInr: product?.compareAtInr ?? 0,
      coverImage: product?.coverImage || STUDIO_COVER_GALLERY[0].path,
      previewImagesText: product?.previewImages.join('\n') || '',
      accentHex: product?.accentHex || '#C86432',
      pages: product?.pages ?? 140,
      recipeCount: product?.recipeCount ?? 40,
      edition: product?.edition || 'Digital PDF',
      fileName: product?.fileName || 'food-nest-book.pdf',
      fileSizeLabel: product?.fileSizeLabel || '18.0 MB',
      storagePdfKey: product?.storagePdfKey || '',
      bundleProductIds: product?.bundleProductIds || [],
      published: product?.published ?? true,
      featured: product?.featured ?? false,
      tableOfContentsText:
        product?.tableOfContents.join('\n') || '01. Pantry Basics\n02. Main Recipes',
      sampleRecipesText:
        product?.sampleRecipes.join('\n') || 'Roasted Seasonal Vegetables\nLemon Herb Pasta',
    }),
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
  const storageKey = watch('storagePdfKey');

  const handlePdfUpload = async (file: File) => {
    const user = auth.currentUser;
    if (!user) return;
    setUploadingPdf(true);
    setFormError(null);
    try {
      const idToken = await user.getIdToken();
      const base64Data = await readFileAsDataUrl(file);
      const res = await fetch('/api/studio/upload-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ fileName: file.name, base64Data }),
      });
      const data = (await res.json()) as {
        storagePdfKey?: string;
        fileSizeLabel?: string;
        error?: string;
      };
      if (!res.ok || !data.storagePdfKey) {
        throw new Error(data.error || 'PDF upload failed.');
      }
      setValue('storagePdfKey', data.storagePdfKey);
      setValue('fileName', file.name);
      if (data.fileSizeLabel) setValue('fileSizeLabel', data.fileSizeLabel);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setUploadingPdf(false);
    }
  };

  const handleImageUpload = async (file: File, target: 'cover' | 'preview') => {
    const user = auth.currentUser;
    if (!user) return;
    setUploadingImage(true);
    setFormError(null);
    try {
      const idToken = await user.getIdToken();
      const base64Data = await readFileAsDataUrl(file);
      const res = await fetch('/api/studio/upload-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          base64Data,
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Image upload failed.');
      }
      if (target === 'cover') {
        setValue('coverImage', data.url);
      } else {
        const current = watch('previewImagesText') || '';
        setValue('previewImagesText', current ? `${current}\n${data.url}` : data.url);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingImage(false);
    }
  };

  const onSubmit = async (values: ProductFormValues) => {
    setSaving(true);
    setFormError(null);
    try {
      const cat = categories.find((c) => c.id === values.categoryId);
      const id = product?.id || values.slug;
      await saveProduct(id, values, cat?.name || 'Recipes', !product);
      await onSaved();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="max-w-3xl space-y-5 rounded-xl border border-[#E4E1DA] bg-white p-6"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prod-title">Title</Label>
          <Input
            id="prod-title"
            {...register('title')}
            onChange={(e) => {
              register('title').onChange(e);
              if (!product) {
                const s = slugify(e.target.value);
                setValue('slug', s);
                setValue('fileName', `food-nest-${s || 'book'}.pdf`);
              }
            }}
          />
          {errors.title ? <p className="text-xs text-[#DC2626]">{errors.title.message}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-slug">URL slug</Label>
          <Input id="prod-slug" {...register('slug')} disabled={Boolean(product)} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prod-subtitle">Short description</Label>
        <Input id="prod-subtitle" {...register('subtitle')} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prod-desc">Full description</Label>
        <Textarea id="prod-desc" rows={3} {...register('description')} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="prod-author">Author</Label>
          <Input id="prod-author" {...register('author')} />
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
          <Label htmlFor="prod-accent">Accent color</Label>
          <Input id="prod-accent" {...register('accentHex')} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="prod-price">Price (INR)</Label>
          <Input id="prod-price" type="number" {...register('priceInr')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-compare">Original price (INR)</Label>
          <Input id="prod-compare" type="number" {...register('compareAtInr')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-pages">Pages</Label>
          <Input id="prod-pages" type="number" {...register('pages')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-recipes">Recipes</Label>
          <Input id="prod-recipes" type="number" {...register('recipeCount')} />
        </div>
      </div>

      {/* Private PDF File Upload */}
      <div className="space-y-2 rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] p-4">
        <Label>Private PDF eBook file</Label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#DDD9D0] bg-white px-3.5 text-xs font-medium text-[#1C1B19] hover:bg-[#F3F0EA]">
            <Upload className="h-3.5 w-3.5" />
            {uploadingPdf ? 'Uploading PDF...' : 'Upload PDF file'}
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handlePdfUpload(f);
              }}
            />
          </label>
          <span className="font-mono text-xs text-[#575550]">
            {storageKey ? `Stored: ${storageKey}` : 'Uses dynamic PDF renderer when unset'}
          </span>
        </div>
      </div>

      {/* Cover & Preview Images */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Cover image</Label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#C86432] hover:underline">
            <Upload className="h-3.5 w-3.5" />
            {uploadingImage ? 'Uploading...' : 'Upload cover image'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImageUpload(f, 'cover');
              }}
            />
          </label>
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
                'overflow-hidden rounded-md border p-1 cursor-pointer',
                selectedCover === item.path
                  ? 'border-[#C86432] ring-1 ring-[#C86432]'
                  : 'border-[#E4E1DA] opacity-80 hover:opacity-100'
              )}
            >
              <img src={item.path} alt={item.label} className="aspect-[3/4] w-full object-cover" />
            </button>
          ))}
        </div>
        <Input {...register('coverImage')} />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="prod-previews">Preview image URLs (one per line)</Label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#C86432] hover:underline">
            <Upload className="h-3.5 w-3.5" />
            Add preview image
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImageUpload(f, 'preview');
              }}
            />
          </label>
        </div>
        <Textarea id="prod-previews" rows={2} {...register('previewImagesText')} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prod-toc">Chapters (one per line)</Label>
          <Textarea id="prod-toc" rows={4} {...register('tableOfContentsText')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prod-samples">Sample recipes (one per line)</Label>
          <Textarea id="prod-samples" rows={4} {...register('sampleRecipesText')} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-6">
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" {...register('published')} className="h-4 w-4" />
          Published in store
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" {...register('featured')} className="h-4 w-4" />
          Popular / featured book
        </label>
      </div>

      {formError ? (
        <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
          {formError}
        </p>
      ) : null}

      <div className="flex justify-end gap-3 border-t border-[#E4E1DA] pt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="accent" disabled={saving}>
          {saving ? 'Saving...' : product ? 'Save changes' : 'Create product'}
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
  onSaved: () => Promise<void>;
}

function BundleFormModal({
  open,
  bundle,
  ebooks,
  categories,
  onClose,
  onSaved,
}: BundleFormModalProps) {
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceInr, setPriceInr] = useState(999);
  const [compareAtInr, setCompareAtInr] = useState(1499);
  const [coverImage, setCoverImage] = useState(STUDIO_COVER_GALLERY[0].path);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [published, setPublished] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(bundle?.title || '');
    setSlug(bundle?.slug || '');
    setSubtitle(bundle?.subtitle || '');
    setDescription(bundle?.description || '');
    setCategoryId(bundle?.categoryId || categories[0]?.id || '');
    setPriceInr(bundle?.priceInr ?? 999);
    setCompareAtInr(bundle?.compareAtInr ?? 1399);
    setCoverImage(bundle?.coverImage || STUDIO_COVER_GALLERY[0].path);
    setSelectedIds(bundle?.bundleProductIds || []);
    setPublished(bundle?.published ?? true);
    setError(null);
  }, [open, bundle, categories]);

  const toggleBook = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length < 2) {
      setError('Select at least 2 individual eBooks for a bundle.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const includedBooks = ebooks.filter((b) => selectedIds.includes(b.id));
      const totalPages = includedBooks.reduce((s, b) => s + b.pages, 0);
      const totalRecipes = includedBooks.reduce((s, b) => s + b.recipeCount, 0);
      const cat = categories.find((c) => c.id === categoryId);
      const bundleSlug = slug || slugify(title);

      await saveProduct(
        bundle?.id || bundleSlug,
        {
          title,
          slug: bundleSlug,
          subtitle,
          description: description || subtitle,
          author: 'Food Nest Collection',
          productType: 'bundle',
          categoryId,
          priceInr,
          compareAtInr,
          coverImage,
          previewImagesText: includedBooks.map((b) => b.coverImage).join('\n'),
          accentHex: '#C86432',
          pages: totalPages || 250,
          recipeCount: totalRecipes || 60,
          edition: `${includedBooks.length}-Book Bundle`,
          fileName: `food-nest-${bundleSlug}.pdf`,
          fileSizeLabel: `${includedBooks.length} PDF files`,
          storagePdfKey: '',
          bundleProductIds: selectedIds,
          published,
          featured: true,
          tableOfContentsText: includedBooks
            .map((b, i) => `Book ${i + 1}: ${b.title} (${b.recipeCount} recipes)`)
            .join('\n'),
          sampleRecipesText: includedBooks.map((b) => b.sampleRecipes[0] || b.title).join('\n'),
        },
        cat?.name || 'Collections',
        !bundle
      );
      await onSaved();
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
      title={bundle ? `Edit ${bundle.title}` : 'Create bundle offer'}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="bun-title">Bundle title</Label>
            <Input
              id="bun-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!bundle) setSlug(slugify(e.target.value));
              }}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bun-slug">Slug</Label>
            <Input
              id="bun-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              disabled={Boolean(bundle)}
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bun-sub">Short description</Label>
          <Input
            id="bun-sub"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bun-desc">Description</Label>
          <Textarea
            id="bun-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="bun-cat">Category</Label>
            <select
              id="bun-cat"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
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
            <Label htmlFor="bun-price">Bundle price (INR)</Label>
            <Input
              id="bun-price"
              type="number"
              value={priceInr}
              onChange={(e) => setPriceInr(Number(e.target.value))}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bun-ref">Reference price (INR)</Label>
            <Input
              id="bun-ref"
              type="number"
              value={compareAtInr}
              onChange={(e) => setCompareAtInr(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Select included individual eBooks (no duplicate PDF upload needed)</Label>
          <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] p-3">
            {ebooks.map((book) => (
              <label
                key={book.id}
                className="flex items-center justify-between rounded-md bg-white px-3 py-2 text-sm cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(book.id)}
                    onChange={() => toggleBook(book.id)}
                    className="h-4 w-4"
                  />
                  <span className="font-medium text-[#1C1B19]">{book.title}</span>
                </span>
                <span className="font-mono text-xs text-[#575550]">
                  {formatInr(book.priceInr)}
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Bundle cover</Label>
          <Input value={coverImage} onChange={(e) => setCoverImage(e.target.value)} />
        </div>

        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={published}
            onChange={(e) => setPublished(e.target.checked)}
            className="h-4 w-4"
          />
          Publish bundle in store
        </label>

        {error ? (
          <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-3 border-t border-[#E4E1DA] pt-4">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={saving}>
            {saving ? 'Saving...' : 'Save bundle'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function StudioSettingsView({
  coupons,
  onAddCoupon,
  onEditCoupon,
  onDeleteCoupon,
  onSavedSettings,
}: {
  coupons: CouponRecord[];
  onAddCoupon: () => void;
  onEditCoupon: (c: CouponRecord) => void;
  onDeleteCoupon: (code: string) => Promise<void>;
  onSavedSettings: () => Promise<void>;
}) {
  const [savedNotice, setSavedNotice] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<StoreSettingsFormValues>({
    resolver: zodResolver(storeSettingsSchema),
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

  const onSave = async (values: StoreSettingsFormValues) => {
    await saveStoreSettings(values);
    await onSavedSettings();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <div className="max-w-3xl space-y-8">
      <form
        onSubmit={handleSubmit(onSave)}
        className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-6"
      >
        <h2 className="text-base font-semibold text-[#1C1B19]">Storefront settings</h2>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" {...register('announcementEnabled')} className="h-4 w-4" />
          Show top announcement bar
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="set-ann">Announcement text</Label>
          <Input id="set-ann" {...register('announcementText')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="set-email">Support email</Label>
          <Input id="set-email" type="email" {...register('supportEmail')} />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" variant="accent" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Save settings'}
          </Button>
          {savedNotice ? (
            <span className="text-xs font-medium text-[#2D6A4F]">Saved</span>
          ) : null}
        </div>
      </form>

      <div className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#1C1B19]">Discount coupons</h2>
          <Button size="sm" variant="outline" onClick={onAddCoupon}>
            <Plus className="h-3.5 w-3.5" />
            New coupon
          </Button>
        </div>

        {coupons.length === 0 ? (
          <p className="text-sm text-[#575550]">No custom coupons in Firestore yet.</p>
        ) : (
          <div className="divide-y divide-[#ECE9E2]">
            {coupons.map((c) => (
              <div key={c.code} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <p className="font-mono font-semibold text-[#1C1B19]">
                    {c.code}{' '}
                    <span className="font-sans text-xs font-normal text-[#575550]">
                      ({c.active ? 'Active' : 'Inactive'})
                    </span>
                  </p>
                  <p className="text-xs text-[#575550]">{c.description}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onEditCoupon(c)}
                    className="rounded-md p-2 text-[#575550] hover:bg-[#F3F0EA] cursor-pointer"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCoupon(c.code)}
                    className="rounded-md p-2 text-[#575550] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CategoryFormModal({
  open,
  category,
  onClose,
  onSaved,
}: {
  open: boolean;
  category: CategoryRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(categorySchema) as never,
    defaultValues: {
      name: '',
      slug: '',
      description: '',
      accentColor: '#C86432',
      sortOrder: 1,
    },
  });

  useEffect(() => {
    if (open) {
      reset({
        name: category?.name || '',
        slug: category?.slug || '',
        description: category?.description || '',
        accentColor: category?.accentColor || '#C86432',
        sortOrder: category?.sortOrder ?? 1,
      });
      setFormError(null);
    }
  }, [open, category, reset]);

  const onSubmit = async (values: CategoryFormValues) => {
    setSaving(true);
    setFormError(null);
    try {
      await saveCategory(category?.id || values.slug, values, !category);
      await onSaved();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={category ? `Edit ${category.name}` : 'New category'}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 p-6">
        <div className="space-y-1.5">
          <Label htmlFor="cat-name">Category name</Label>
          <Input
            id="cat-name"
            {...register('name')}
            onChange={(e) => {
              register('name').onChange(e);
              if (!category) setValue('slug', slugify(e.target.value));
            }}
          />
          {errors.name ? <p className="text-xs text-[#DC2626]">{errors.name.message}</p> : null}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="cat-slug">Slug</Label>
            <Input id="cat-slug" {...register('slug')} disabled={Boolean(category)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-order">Sort order</Label>
            <Input id="cat-order" type="number" {...register('sortOrder')} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cat-color">Accent color (hex)</Label>
          <Input id="cat-color" {...register('accentColor')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cat-desc">Description</Label>
          <Textarea id="cat-desc" rows={3} {...register('description')} />
        </div>
        {formError ? <p className="text-xs text-[#DC2626]">{formError}</p> : null}
        <div className="flex justify-end gap-3 border-t border-[#E4E1DA] pt-4">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={saving}>
            {saving ? 'Saving...' : 'Save category'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function CouponFormModal({
  open,
  coupon,
  onClose,
  onSaved,
}: {
  open: boolean;
  coupon: CouponRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, reset } = useForm<CouponFormValues>({
    resolver: zodResolver(couponSchema) as never,
    defaultValues: {
      code: '',
      discountType: 'percent',
      discountValue: 10,
      minOrderInr: 400,
      active: true,
      description: '',
    },
  });

  useEffect(() => {
    if (open) {
      reset({
        code: coupon?.code || '',
        discountType: coupon?.discountType || 'percent',
        discountValue: coupon?.discountValue ?? 10,
        minOrderInr: coupon?.minOrderInr ?? 400,
        active: coupon?.active ?? true,
        description: coupon?.description || '',
      });
      setError(null);
    }
  }, [open, coupon, reset]);

  const onSubmit = async (values: CouponFormValues) => {
    setSaving(true);
    setError(null);
    try {
      await saveCoupon(values, !coupon);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save coupon.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={coupon ? `Edit ${coupon.code}` : 'New coupon'}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 p-6">
        <div className="space-y-1.5">
          <Label htmlFor="cp-code">Code</Label>
          <Input id="cp-code" {...register('code')} disabled={Boolean(coupon)} className="uppercase" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="cp-type">Discount type</Label>
            <select
              id="cp-type"
              {...register('discountType')}
              className="flex min-h-[44px] w-full rounded-lg border border-[#DDD9D0] bg-white px-3 text-sm"
            >
              <option value="percent">Percentage (%)</option>
              <option value="fixed">Fixed (INR)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cp-val">Value</Label>
            <Input id="cp-val" type="number" {...register('discountValue')} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cp-min">Minimum order (INR)</Label>
          <Input id="cp-min" type="number" {...register('minOrderInr')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cp-desc">Description</Label>
          <Input id="cp-desc" {...register('description')} />
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" {...register('active')} className="h-4 w-4" />
          Active
        </label>
        {error ? <p className="text-xs text-[#DC2626]">{error}</p> : null}
        <div className="flex justify-end gap-3 border-t border-[#E4E1DA] pt-4">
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}
