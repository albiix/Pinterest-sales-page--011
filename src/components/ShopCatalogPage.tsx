import { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import type { CategoryRecord, ProductRecord } from '../lib/schemas.ts';
import { getMillis } from '../lib/store.ts';
import { cn } from '../lib/utils.ts';
import { useCurrency } from './CurrencyProvider.tsx';
import { ProductCard } from './ProductCard.tsx';
import { Button, Input } from './ui/primitives.tsx';

type ProductTypeFilter = 'all' | 'ebook' | 'bundle';
type PriceFilter = 'all' | 'under-500' | '500-700' | 'over-700';
type SortOption = 'popular' | 'newest' | 'price-asc' | 'price-desc';

interface ShopCatalogPageProps {
  mode: 'shop' | 'bundles';
  products: ProductRecord[];
  categories: CategoryRecord[];
  initialCategorySlug?: string;
  initialSearchQuery?: string;
  cartIds: string[];
  ownedIds: string[];
  downloadingId: string | null;
  onOpenProduct: (slug: string) => void;
  onAddToCart: (product: ProductRecord) => void;
  onOpenCart: () => void;
  onDownload: (product: ProductRecord) => void;
}

const PAGE_SIZE = 6;

export function ShopCatalogPage({
  mode,
  products,
  categories,
  initialCategorySlug = 'all',
  initialSearchQuery = '',
  cartIds,
  ownedIds,
  downloadingId,
  onOpenProduct,
  onAddToCart,
  onOpenCart,
  onDownload,
}: ShopCatalogPageProps) {
  const { formatFromInr } = useCurrency();
  const [typeFilter, setTypeFilter] = useState<ProductTypeFilter>(
    mode === 'bundles' ? 'bundle' : 'all'
  );
  const [categoryFilter, setCategoryFilter] = useState<string>(initialCategorySlug);
  const [priceFilter, setPriceFilter] = useState<PriceFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('popular');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  useEffect(() => {
    setTypeFilter(mode === 'bundles' ? 'bundle' : 'all');
    setVisibleCount(PAGE_SIZE);
  }, [mode]);

  useEffect(() => {
    if (initialCategorySlug) setCategoryFilter(initialCategorySlug);
  }, [initialCategorySlug]);

  useEffect(() => {
    setSearchQuery(initialSearchQuery);
  }, [initialSearchQuery]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = products.filter((p) => {
      if (!p.published) return false;
      if (typeFilter !== 'all' && p.productType !== typeFilter) return false;
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (priceFilter === 'under-500' && p.priceInr >= 500) return false;
      if (priceFilter === '500-700' && (p.priceInr < 500 || p.priceInr > 700)) return false;
      if (priceFilter === 'over-700' && p.priceInr <= 700) return false;

      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.author.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'price-asc') return a.priceInr - b.priceInr;
      if (sortBy === 'price-desc') return b.priceInr - a.priceInr;
      if (sortBy === 'newest') return getMillis(b.createdAt) - getMillis(a.createdAt);
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }, [products, typeFilter, categoryFilter, priceFilter, sortBy, searchQuery]);

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const hasMore = visibleCount < filteredProducts.length;

  const resetFilters = () => {
    setTypeFilter(mode === 'bundles' ? 'bundle' : 'all');
    setCategoryFilter('all');
    setPriceFilter('all');
    setSearchQuery('');
    setSortBy('popular');
    setVisibleCount(PAGE_SIZE);
  };

  return (
    <section className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
      <div className="mb-6 flex flex-col justify-between gap-4 border-b border-[#E4E1DA] pb-6 md:flex-row md:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1C1B19] sm:text-3xl">
            {mode === 'bundles' ? 'Bundle offers' : 'Browse all books'}
          </h1>
          <p className="mt-1 text-sm text-[#575550]">
            {mode === 'bundles'
              ? 'Save on multi-book collections with instant PDF download for every included edition.'
              : 'Individual digital cookbooks and curated recipe collections.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
            <Input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder="Search recipes or books..."
              aria-label="Search catalog"
              className="pl-9"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="md:hidden"
            onClick={() => setMobileFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
          </Button>
        </div>
      </div>

      {/* Filters & Sorting Bar */}
      <div
        className={cn(
          'mb-8 space-y-4 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-4',
          mobileFiltersOpen ? 'block' : 'hidden md:block'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          {mode !== 'bundles' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All products' },
                  { id: 'ebook', label: 'Individual books' },
                  { id: 'bundle', label: 'Bundles' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setTypeFilter(tab.id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={cn(
                    'min-h-[40px] rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                    typeFilter === tab.id
                      ? 'bg-[#1C1B19] text-white'
                      : 'bg-white text-[#575550] border border-[#E4E1DA] hover:text-[#1C1B19]'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-xs font-medium text-[#575550]">
              Showing bundle packs ({filteredProducts.length})
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Filter by category"
              className="min-h-[40px] rounded-lg border border-[#DDD9D0] bg-white px-3 text-xs font-medium text-[#1C1B19]"
            >
              <option value="all">All categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <select
              value={priceFilter}
              onChange={(e) => {
                setPriceFilter(e.target.value as PriceFilter);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Filter by price"
              className="min-h-[40px] rounded-lg border border-[#DDD9D0] bg-white px-3 text-xs font-medium text-[#1C1B19]"
            >
              <option value="all">All prices</option>
              <option value="under-500">Under {formatFromInr(500)}</option>
              <option value="500-700">{formatFromInr(500)} – {formatFromInr(700)}</option>
              <option value="over-700">Over {formatFromInr(700)}</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Sort products"
              className="min-h-[40px] rounded-lg border border-[#DDD9D0] bg-white px-3 text-xs font-medium text-[#1C1B19]"
            >
              <option value="popular">Popular</option>
              <option value="newest">Recently added</option>
              <option value="price-asc">Price: Low to high</option>
              <option value="price-desc">Price: High to low</option>
            </select>

            {(categoryFilter !== 'all' ||
              priceFilter !== 'all' ||
              searchQuery ||
              (mode !== 'bundles' && typeFilter !== 'all')) ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-[40px] items-center gap-1 px-2 text-xs font-medium text-[#C86432] hover:underline cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Reset
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {visibleProducts.length === 0 ? (
        <div className="rounded-xl border border-[#E4E1DA] bg-white p-12 text-center">
          <p className="text-lg font-semibold text-[#1C1B19]">No matching products</p>
          <p className="mt-1.5 text-sm text-[#575550]">
            Try clearing your search or selecting another category.
          </p>
          <Button variant="outline" className="mt-5" onClick={resetFilters}>
            Clear filters
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {visibleProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                inCart={cartIds.includes(product.id)}
                isOwned={ownedIds.includes(product.id)}
                downloadingId={downloadingId}
                onOpenProduct={onOpenProduct}
                onAddToCart={onAddToCart}
                onOpenCart={onOpenCart}
                onDownload={onDownload}
              />
            ))}
          </div>

          {hasMore ? (
            <div className="mt-10 text-center">
              <Button
                variant="outline"
                size="lg"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                Load more ({filteredProducts.length - visibleProducts.length} remaining)
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
