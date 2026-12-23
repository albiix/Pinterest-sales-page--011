import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  ArrowRight,
  Home,
  Layers,
  Search,
  ShoppingBag,
  ShoppingCart,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer.tsx';
import { ProductCard } from './components/ProductCard.tsx';
import { ProductDetailPage } from './components/ProductDetailPage.tsx';
import { ShopCatalogPage } from './components/ShopCatalogPage.tsx';
import { Button, Input } from './components/ui/primitives.tsx';
import { DEFAULT_STORE_SETTINGS, HERO_IMAGE_PATH } from './data/seedCatalog.ts';
import { auth, googleProvider } from './lib/firebase.ts';
import type {
  CategoryRecord,
  GuestReceiptRecord,
  ProductRecord,
  StoreSettingsRecord,
} from './lib/schemas.ts';
import {
  fetchPublicCatalog,
  fetchStoreSettings,
  getMillis,
  isUserAdmin,
  requestSignedDownload,
} from './lib/store.ts';
import { cn, formatInr } from './lib/utils.ts';

const CART_STORAGE_KEY = 'food_nest_cart_ids_v2';
const RECEIPTS_STORAGE_KEY = 'food_nest_guest_receipts_v1';

export default function App() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [storeSettings, setStoreSettings] = useState<StoreSettingsRecord>(DEFAULT_STORE_SETTINGS);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);

  const [guestReceipts, setGuestReceipts] = useState<GuestReceiptRecord[]>(() => {
    try {
      const raw = localStorage.getItem(RECEIPTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [shopCategorySlug, setShopCategorySlug] = useState<string>('all');
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false);
  const [headerSearchText, setHeaderSearchText] = useState('');
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const [cartIds, setCartIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });
  const [cartOpen, setCartOpen] = useState(false);

  const navigate = useCallback((nextPath: string) => {
    const normalized = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    if (window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setPathname(normalized);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [cartIds]);

  useEffect(() => {
    try {
      localStorage.setItem(RECEIPTS_STORAGE_KEY, JSON.stringify(guestReceipts));
    } catch {
      // Ignore storage quota errors
    }
  }, [guestReceipts]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const [catalogData, settingsData] = await Promise.all([
        fetchPublicCatalog(),
        fetchStoreSettings(),
      ]);
      setCategories(catalogData.categories);
      setProducts(catalogData.products);
      setStoreSettings(settingsData);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Auth listener used solely for private /studio/* admin routes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAdminUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const handleAdminSignIn = async (): Promise<string | null> => {
    try {
      await signInWithPopup(auth, googleProvider);
      return null;
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return 'Sign-in window was closed before completing login. Please try again.';
      }
      if (code === 'auth/popup-blocked') {
        return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
      }
      return error instanceof Error ? error.message : 'Unable to sign in right now.';
    }
  };

  const handleAdminSignOut = async () => {
    await signOut(auth).catch(() => undefined);
  };

  const cartItems = useMemo(
    () =>
      cartIds
        .map((id) => products.find((p) => p.id === id))
        .filter((p): p is ProductRecord => Boolean(p)),
    [cartIds, products]
  );

  // Owned products from local verified checkout receipts on this device
  const ownedReceiptMap = useMemo(() => {
    const map = new Map<string, GuestReceiptRecord>();
    for (const receipt of guestReceipts) {
      for (const pid of receipt.productIds) {
        if (!map.has(pid)) map.set(pid, receipt);
        const prod = products.find((p) => p.id === pid);
        if (prod?.productType === 'bundle') {
          for (const childId of prod.bundleProductIds) {
            if (!map.has(childId)) map.set(childId, receipt);
          }
        }
      }
    }
    return map;
  }, [guestReceipts, products]);

  const ownedIds = useMemo(
    () => new Set(ownedReceiptMap.keys()),
    [ownedReceiptMap]
  );

  const handleAddToCart = (product: ProductRecord, openAfter = true) => {
    setCartNotice(null);

    if (cartIds.includes(product.id)) {
      if (openAfter) setCartOpen(true);
      return;
    }

    if (product.productType === 'ebook') {
      const parentBundle = cartItems.find(
        (c) => c.productType === 'bundle' && c.bundleProductIds.includes(product.id)
      );
      if (parentBundle) {
        setCartNotice(`"${product.title}" is already included in "${parentBundle.title}" in your cart.`);
        if (openAfter) setCartOpen(true);
        return;
      }
      setCartIds((prev) => [...prev, product.id]);
    } else {
      const redundantIds = new Set(product.bundleProductIds);
      setCartIds((prev) => [
        ...prev.filter((id) => !redundantIds.has(id)),
        product.id,
      ]);
    }

    if (openAfter) setCartOpen(true);
  };

  const handleBuyNow = (product: ProductRecord) => {
    handleAddToCart(product, true);
  };

  const handleRemoveFromCart = (productId: string) => {
    setCartIds((prev) => prev.filter((id) => id !== productId));
    setCartNotice(null);
  };

  const handleDownloadProduct = async (product: ProductRecord) => {
    const receipt = ownedReceiptMap.get(product.id);
    if (!receipt) {
      setCartOpen(true);
      return;
    }
    await requestSignedDownload(receipt.receiptToken, receipt.orderId, product);
  };

  const publishedProducts = useMemo(
    () => products.filter((p) => p.published),
    [products]
  );

  const popularBooks = useMemo(
    () =>
      publishedProducts
        .filter((p) => p.productType === 'ebook' && p.featured)
        .slice(0, 3),
    [publishedProducts]
  );

  const bundleOffers = useMemo(
    () => publishedProducts.filter((p) => p.productType === 'bundle').slice(0, 2),
    [publishedProducts]
  );

  const recentlyAdded = useMemo(
    () =>
      [...publishedProducts]
        .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt))
        .slice(0, 3),
    [publishedProducts]
  );

  // Route matching
  const isStudioRoute = pathname.startsWith('/studio');
  const productMatch = pathname.match(/^\/products\/([^/]+)$/);
  const matchedProduct = productMatch
    ? products.find((p) => p.slug === productMatch[1] || p.id === productMatch[1]) || null
    : null;
  const isProductDetailRoute = Boolean(productMatch);

  if (isStudioRoute) {
    return (
      <div className="min-h-screen bg-white text-[#1C1B19]">
        <header className="border-b border-[#E4E1DA] bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="text-lg font-bold tracking-tight text-[#1C1B19] cursor-pointer"
            >
              food nest.
            </button>
            <span className="text-xs font-medium text-[#7A7770]">Store management</span>
          </div>
        </header>
        <AdminDashboard
          currentPath={pathname}
          user={authReady ? adminUser : null}
          onNavigate={navigate}
          onSignIn={handleAdminSignIn}
          onSignOut={handleAdminSignOut}
          onCatalogMutated={loadCatalog}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-[#1C1B19]">
      {/* 1. Minimal Announcement Bar */}
      {storeSettings.announcementEnabled &&
      storeSettings.announcementText &&
      !announcementDismissed ? (
        <div className="border-b border-[#E4E1DA] bg-[#F3F0EA] px-4 py-1.5 text-center text-xs text-[#1C1B19]">
          <div className="mx-auto flex max-w-6xl items-center justify-center gap-3">
            <span className="truncate">{storeSettings.announcementText}</span>
            <button
              type="button"
              onClick={() => setAnnouncementDismissed(true)}
              aria-label="Dismiss announcement"
              className="shrink-0 p-1 text-[#575550] hover:text-[#1C1B19] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* 2. Compact Responsive Header */}
      <header className="sticky top-0 z-40 border-b border-[#E4E1DA] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:h-16 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-xl font-bold tracking-tight text-[#1C1B19] whitespace-nowrap shrink-0 cursor-pointer"
          >
            food nest.
          </button>

          {/* Desktop Navigation (No user account or sign-in options) */}
          <nav className="hidden items-center gap-7 text-sm font-medium text-[#575550] md:flex">
            <button
              type="button"
              onClick={() => navigate('/')}
              className={cn(
                'transition-colors hover:text-[#1C1B19] whitespace-nowrap shrink-0 cursor-pointer',
                pathname === '/' && 'text-[#1C1B19] font-semibold'
              )}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => {
                setShopCategorySlug('all');
                navigate('/shop');
              }}
              className={cn(
                'transition-colors hover:text-[#1C1B19] whitespace-nowrap shrink-0 cursor-pointer',
                pathname === '/shop' && 'text-[#1C1B19] font-semibold'
              )}
            >
              Shop
            </button>
            <button
              type="button"
              onClick={() => navigate('/bundles')}
              className={cn(
                'transition-colors hover:text-[#1C1B19] whitespace-nowrap shrink-0 cursor-pointer',
                pathname === '/bundles' && 'text-[#1C1B19] font-semibold'
              )}
            >
              Bundles
            </button>
          </nav>

          {/* Header Actions: Search & Cart */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setHeaderSearchOpen((v) => !v)}
              aria-label="Search books"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#1C1B19] hover:bg-[#F3F0EA] cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>

            <Button
              onClick={() => setCartOpen(true)}
              variant="default"
              size="sm"
              className="min-h-[40px] px-3.5"
            >
              <ShoppingCart className="h-4 w-4" />
              <span>Cart ({cartItems.length})</span>
            </Button>
          </div>
        </div>

        {/* Expandable Search Bar */}
        {headerSearchOpen ? (
          <div className="border-t border-[#E4E1DA] bg-[#F8F6F1] px-4 py-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setShopCategorySlug('all');
                navigate('/shop');
                setHeaderSearchOpen(false);
              }}
              className="mx-auto flex max-w-2xl items-center gap-2"
            >
              <Input
                value={headerSearchText}
                onChange={(e) => setHeaderSearchText(e.target.value)}
                placeholder="Search recipe books, authors, or ingredients..."
                autoFocus
              />
              <Button type="submit" variant="accent" size="sm">
                Search
              </Button>
            </form>
          </div>
        ) : null}
      </header>

      {cartNotice ? (
        <div className="border-b border-[#E4E1DA] bg-[#F8F6F1] px-4 py-2 text-center text-xs text-[#1C1B19]">
          <span>{cartNotice}</span>
          <button
            type="button"
            onClick={() => setCartNotice(null)}
            className="ml-3 underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Main Page View */}
      <main className={cn(!isProductDetailRoute && 'pb-20 md:pb-0')}>
        {isProductDetailRoute ? (
          <ProductDetailPage
            product={matchedProduct}
            allProducts={products}
            cartIds={cartIds}
            ownedIds={ownedIds}
            onNavigateHome={() => navigate('/')}
            onNavigateShop={() => navigate('/shop')}
            onOpenProduct={(slug) => navigate(`/products/${slug}`)}
            onAddToCart={(p) => handleAddToCart(p, true)}
            onBuyNow={handleBuyNow}
            onOpenCart={() => setCartOpen(true)}
            onDownload={handleDownloadProduct}
          />
        ) : pathname === '/shop' ? (
          <ShopCatalogPage
            mode="shop"
            products={products}
            categories={categories}
            initialCategorySlug={shopCategorySlug}
            initialSearchQuery={headerSearchText}
            cartIds={cartIds}
            ownedIds={ownedIds}
            onOpenProduct={(slug) => navigate(`/products/${slug}`)}
            onAddToCart={(p) => handleAddToCart(p, true)}
            onOpenCart={() => setCartOpen(true)}
            onDownload={handleDownloadProduct}
          />
        ) : pathname === '/bundles' ? (
          <ShopCatalogPage
            mode="bundles"
            products={products}
            categories={categories}
            cartIds={cartIds}
            ownedIds={ownedIds}
            onOpenProduct={(slug) => navigate(`/products/${slug}`)}
            onAddToCart={(p) => handleAddToCart(p, true)}
            onOpenCart={() => setCartOpen(true)}
            onDownload={handleDownloadProduct}
          />
        ) : (
          /* HOMEPAGE */
          <div>
            {/* 3. Simple Hero Section */}
            <section className="border-b border-[#E4E1DA] bg-[#F8F6F1]">
              <div className="mx-auto grid max-w-6xl grid-cols-1 items-stretch gap-6 px-4 py-8 sm:px-6 md:grid-cols-12 md:gap-10 md:py-12 lg:px-8">
                <div className="flex flex-col justify-center space-y-4 md:col-span-6">
                  <p className="text-xs font-medium text-[#575550]">
                    Recipes, guides &amp; collections.
                  </p>
                  <h1 className="text-3xl font-semibold tracking-tight text-[#1C1B19] sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
                    Find your next favourite recipe.
                  </h1>
                  <p className="max-w-md text-sm leading-relaxed text-[#575550] sm:text-base">
                    Explore digital recipe books and curated collections.
                  </p>
                  <div className="pt-1">
                    <Button
                      variant="accent"
                      size="lg"
                      onClick={() => {
                        setShopCategorySlug('all');
                        navigate('/shop');
                      }}
                    >
                      Explore books
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="md:col-span-6">
                  <div className="h-full overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
                    <img
                      src={HERO_IMAGE_PATH}
                      alt="Open recipe book with fresh tomatoes and sourdough bread"
                      className="aspect-[16/10] w-full object-cover md:aspect-auto md:h-full"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* 4. Shop by Category */}
            <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
              <div className="mb-5 flex items-center justify-between">
                <h2 className="text-xl font-semibold text-[#1C1B19]">Shop by category</h2>
                <button
                  type="button"
                  onClick={() => {
                    setShopCategorySlug('all');
                    navigate('/shop');
                  }}
                  className="text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
                >
                  Browse all books
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setShopCategorySlug(cat.id);
                      navigate('/shop');
                    }}
                    className="flex min-h-[76px] flex-col justify-between rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-4 text-left transition-colors hover:border-[#C86432] hover:bg-white cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-[#1C1B19]">{cat.name}</span>
                    <span className="mt-1 line-clamp-1 text-xs text-[#575550]">
                      {products.filter((p) => p.categoryId === cat.id && p.published).length} titles
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* 5. Popular Books */}
            <section className="mx-auto max-w-6xl border-t border-[#E4E1DA] px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-semibold text-[#1C1B19]">Popular books</h2>
                  <p className="text-sm text-[#575550]">Individual books ready for digital download.</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/shop')}
                  className="text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
                >
                  View all
                </button>
              </div>

              {catalogLoading ? (
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-80 animate-pulse rounded-xl bg-[#F3F0EA]" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {popularBooks.map((book) => (
                    <ProductCard
                      key={book.id}
                      product={book}
                      inCart={cartIds.includes(book.id)}
                      isOwned={ownedIds.has(book.id)}
                      onOpenProduct={(slug) => navigate(`/products/${slug}`)}
                      onAddToCart={(p) => handleAddToCart(p, true)}
                      onOpenCart={() => setCartOpen(true)}
                      onDownload={handleDownloadProduct}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 6. Bundle Offers */}
            {bundleOffers.length > 0 ? (
              <section className="border-t border-[#E4E1DA] bg-[#F8F6F1]">
                <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h2 className="text-xl font-semibold text-[#1C1B19]">Bundle offers</h2>
                      <p className="text-sm text-[#575550]">
                        Multi-book recipe collections at a reduced bundle price.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/bundles')}
                      className="text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
                    >
                      All bundles
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    {bundleOffers.map((bundle) => {
                      const inCart = cartIds.includes(bundle.id);
                      const isOwned = ownedIds.has(bundle.id);
                      return (
                        <article
                          key={bundle.id}
                          className="flex flex-col gap-4 rounded-xl border border-[#E4E1DA] bg-white p-4 sm:flex-row"
                        >
                          <button
                            type="button"
                            onClick={() => navigate(`/products/${bundle.slug}`)}
                            className="w-full shrink-0 sm:w-40 cursor-pointer"
                          >
                            <img
                              src={bundle.coverImage}
                              alt={bundle.title}
                              className="aspect-[3/4] w-full rounded-lg object-cover"
                            />
                          </button>

                          <div className="flex flex-1 flex-col justify-between space-y-3">
                            <div className="space-y-1.5">
                              <p className="text-xs font-medium text-[#C86432]">
                                Bundle · {bundle.bundleProductIds.length} books included
                              </p>
                              <button
                                type="button"
                                onClick={() => navigate(`/products/${bundle.slug}`)}
                                className="text-left cursor-pointer"
                              >
                                <h3 className="text-lg font-semibold text-[#1C1B19] hover:underline">
                                  {bundle.title}
                                </h3>
                              </button>
                              <p className="text-sm leading-relaxed text-[#575550]">
                                {bundle.subtitle}
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-3 border-t border-[#ECE9E2] pt-3">
                              <div className="flex items-baseline gap-2">
                                <span className="font-mono text-base font-semibold tabular-nums">
                                  {formatInr(bundle.priceInr)}
                                </span>
                                {bundle.compareAtInr > bundle.priceInr ? (
                                  <span className="font-mono text-xs tabular-nums text-[#8A8780] line-through">
                                    {formatInr(bundle.compareAtInr)}
                                  </span>
                                ) : null}
                              </div>

                              {isOwned ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => navigate(`/products/${bundle.slug}`)}
                                >
                                  Purchased
                                </Button>
                              ) : inCart ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setCartOpen(true)}
                                >
                                  In cart
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="accent"
                                  onClick={() => handleAddToCart(bundle, true)}
                                >
                                  Add to cart
                                </Button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              </section>
            ) : null}

            {/* 7. Recently Added Products */}
            <section className="mx-auto max-w-6xl border-t border-[#E4E1DA] px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
              <div className="mb-6 flex items-center justify-between">
                <h2 className="text-xl font-semibold text-[#1C1B19]">Recently added</h2>
                <button
                  type="button"
                  onClick={() => navigate('/shop')}
                  className="text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
                >
                  Browse all books
                </button>
              </div>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {recentlyAdded.map((item) => (
                  <ProductCard
                    key={item.id}
                    product={item}
                    inCart={cartIds.includes(item.id)}
                    isOwned={ownedIds.has(item.id)}
                    onOpenProduct={(slug) => navigate(`/products/${slug}`)}
                    onAddToCart={(p) => handleAddToCart(p, true)}
                    onOpenCart={() => setCartOpen(true)}
                    onDownload={handleDownloadProduct}
                  />
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* 8. Simple Footer with Discreet Store Management Link */}
      <footer className="border-t border-[#E4E1DA] bg-[#F8F6F1] pb-20 md:pb-0">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div>
              <p className="text-base font-bold text-[#1C1B19]">food nest.</p>
              <p className="text-xs text-[#575550]">Recipes, guides &amp; collections.</p>
            </div>
            <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-[#575550]">
              <button
                type="button"
                onClick={() => navigate('/shop')}
                className="hover:text-[#1C1B19] cursor-pointer"
              >
                Shop
              </button>
              <button
                type="button"
                onClick={() => navigate('/bundles')}
                className="hover:text-[#1C1B19] cursor-pointer"
              >
                Bundle offers
              </button>
              <a href={`mailto:${storeSettings.supportEmail}`} className="hover:text-[#1C1B19]">
                Support
              </a>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#E4E1DA] pt-4 text-[11px] text-[#7A7770]">
            <span>© {new Date().getFullYear()} food nest.</span>
            <button
              type="button"
              onClick={() =>
                navigate(isUserAdmin(adminUser) ? '/studio/dashboard' : '/studio/login')
              }
              className="text-[#9E9B94] hover:text-[#575550] cursor-pointer"
            >
              Store management
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar (Home, Shop, Bundles) */}
      {!isProductDetailRoute ? (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-3 border-t border-[#E4E1DA] bg-white/95 backdrop-blur-md md:hidden"
        >
          {(
            [
              { path: '/', label: 'Home', icon: Home },
              { path: '/shop', label: 'Shop', icon: ShoppingBag },
              { path: '/bundles', label: 'Bundles', icon: Layers },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.path;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  if (item.path === '/shop') setShopCategorySlug('all');
                  navigate(item.path);
                }}
                className={cn(
                  'flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer',
                  active ? 'text-[#C86432]' : 'text-[#575550]'
                )}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      <CartCheckoutDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        items={cartItems}
        allProducts={products}
        onRemoveItem={handleRemoveFromCart}
        onClearBag={() => setCartIds([])}
        onOrderComplete={(receipt) => {
          setGuestReceipts((prev) => [receipt, ...prev]);
        }}
      />
    </div>
  );
}
