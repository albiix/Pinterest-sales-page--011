import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  FileText,
  Layers,
  Share2,
  ShoppingBag,
} from 'lucide-react';
import type { ProductRecord } from '../lib/schemas.ts';
import { CoverArtwork } from './CoverArtwork.tsx';
import { useCurrency } from './CurrencyProvider.tsx';
import { ProductCard } from './ProductCard.tsx';
import { Button } from './ui/primitives.tsx';

interface ProductDetailPageProps {
  product: ProductRecord | null;
  allProducts: ProductRecord[];
  cartIds: string[];
  ownedIds: string[];
  downloadingId: string | null;
  onNavigateHome: () => void;
  onNavigateShop: () => void;
  onOpenProduct: (slug: string) => void;
  onAddToCart: (product: ProductRecord) => void;
  onBuyNow: (product: ProductRecord) => void;
  onOpenCart: () => void;
  onDownload: (product: ProductRecord) => void;
}

export function ProductDetailPage({
  product,
  allProducts,
  cartIds,
  ownedIds,
  downloadingId,
  onNavigateShop,
  onOpenProduct,
  onAddToCart,
  onBuyNow,
  onOpenCart,
  onDownload,
}: ProductDetailPageProps) {
  const { currency, convertInr, formatFromInr } = useCurrency();
  const [selectedPreview, setSelectedPreview] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (product) {
      setSelectedPreview(product.coverImage);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [product]);

  // Dynamic Product SEO, canonical link, OpenGraph & Schema.org JSON-LD
  useEffect(() => {
    if (!product) return;
    const prevTitle = document.title;
    document.title = `${product.title} — food nest.`;

    const setMeta = (selector: string, attr: string, content: string) => {
      let el = document.querySelector(selector);
      if (!el) {
        el = document.createElement('meta');
        const propMatch = selector.match(/\[property="([^"]+)"\]/);
        const nameMatch = selector.match(/\[name="([^"]+)"\]/);
        if (propMatch) el.setAttribute('property', propMatch[1]);
        if (nameMatch) el.setAttribute('name', nameMatch[1]);
        document.head.appendChild(el);
      }
      el.setAttribute(attr, content);
    };

    const pageUrl = `${window.location.origin}/products/${product.slug}`;
    const absoluteImage = product.coverImage.startsWith('http')
      ? product.coverImage
      : `${window.location.origin}${product.coverImage}`;

    setMeta('meta[name="description"]', 'content', product.subtitle);
    setMeta('meta[property="og:title"]', 'content', `${product.title} — food nest.`);
    setMeta('meta[property="og:description"]', 'content', product.subtitle);
    setMeta('meta[property="og:type"]', 'content', 'product');
    setMeta('meta[property="og:image"]', 'content', absoluteImage);
    setMeta('meta[property="og:url"]', 'content', pageUrl);
    setMeta('meta[name="twitter:title"]', 'content', `${product.title} — food nest.`);
    setMeta('meta[name="twitter:description"]', 'content', product.subtitle);
    setMeta('meta[name="twitter:image"]', 'content', absoluteImage);

    let canonical = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = pageUrl;

    const ldScript = document.createElement('script');
    ldScript.type = 'application/ld+json';
    ldScript.id = 'product-jsonld';
    ldScript.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.title,
      description: product.description,
      image: absoluteImage,
      brand: { '@type': 'Brand', name: 'food nest.' },
      offers: {
        '@type': 'Offer',
        priceCurrency: currency,
        price: String(convertInr(product.priceInr)),
        availability: 'https://schema.org/InStock',
        url: pageUrl,
      },
    });
    document.getElementById('product-jsonld')?.remove();
    document.head.appendChild(ldScript);

    return () => {
      document.title = prevTitle;
      document.getElementById('product-jsonld')?.remove();
    };
  }, [product, currency, convertInr]);

  const includedBooks = useMemo(() => {
    if (!product || product.productType !== 'bundle') return [];
    return product.bundleProductIds
      .map((id) => allProducts.find((p) => p.id === id))
      .filter((p): p is ProductRecord => Boolean(p));
  }, [product, allProducts]);

  const relatedProducts = useMemo(() => {
    if (!product) return [];
    return allProducts
      .filter((p) => p.id !== product.id && p.published)
      .sort((a, b) =>
        a.categoryId === product.categoryId && b.categoryId !== product.categoryId ? -1 : 1
      )
      .slice(0, 3);
  }, [product, allProducts]);

  if (!product) {
    return (
      <section className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-[#1C1B19]">Product not found</h1>
        <p className="mt-2 text-sm text-[#575550]">
          This digital book or bundle may have been archived.
        </p>
        <Button className="mt-6" onClick={onNavigateShop}>
          Browse all books
        </Button>
      </section>
    );
  }

  const gallery = Array.from(
    new Set([product.coverImage, ...(product.previewImages || [])].filter(Boolean))
  );
  const inCart = cartIds.includes(product.id);
  const isOwned = ownedIds.includes(product.id);
  const isDownloading = downloadingId === product.id;
  const displayPrice = convertInr(product.priceInr);
  const displayCompareAt = convertInr(product.compareAtInr);
  const hasDiscount = product.compareAtInr > product.priceInr && displayCompareAt > displayPrice;
  const discountPct = hasDiscount
    ? Math.round(((displayCompareAt - displayPrice) / displayCompareAt) * 100)
    : 0;

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/products/${product.slug}`;
    if (navigator.share) {
      await navigator
        .share({
          title: `${product.title} — food nest.`,
          text: product.subtitle,
          url: shareUrl,
        })
        .catch(() => undefined);
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="pb-24 md:pb-16">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
        <div className="mb-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onNavigateShop}
            className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#575550] hover:text-[#1C1B19] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Browse all books
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DDD9D0] bg-white px-3.5 text-xs font-medium text-[#1C1B19] hover:bg-[#F3F0EA] cursor-pointer"
          >
            <Share2 className="h-3.5 w-3.5" />
            {copied ? 'Link copied' : 'Share'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-12">
          {/* Left: Cover & Preview Gallery */}
          <div className="space-y-4 lg:col-span-5">
            <div className="lg:sticky lg:top-20">
              <CoverArtwork
                src={selectedPreview || product.coverImage}
                title={product.title}
                author={product.author}
                accentHex={product.accentHex}
                className="rounded-xl border border-[#E4E1DA] bg-[#F3F0EA]"
              />

              {gallery.length > 1 ? (
                <div className="mt-3 grid grid-cols-4 gap-2.5">
                  {gallery.map((imgUrl, idx) => (
                    <button
                      key={imgUrl + idx}
                      type="button"
                      onClick={() => setSelectedPreview(imgUrl)}
                      className={`overflow-hidden rounded-lg border p-0.5 transition-colors cursor-pointer ${
                        selectedPreview === imgUrl
                          ? 'border-[#C86432] ring-1 ring-[#C86432]'
                          : 'border-[#E4E1DA] opacity-80 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={imgUrl}
                        alt={`${product.title} preview ${idx + 1}`}
                        className="aspect-[3/4] w-full rounded-md object-cover"
                      />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {/* Right: Cart & Purchase Module + Details */}
          <div className="space-y-6 lg:col-span-7">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#575550]">
                <span className="text-[#C86432]">
                  {product.productType === 'bundle' ? 'Bundle offer' : 'Individual book'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{product.categoryName}</span>
                <span aria-hidden="true">·</span>
                <span>By {product.author}</span>
              </div>

              <h1 className="text-3xl font-semibold tracking-tight text-[#1C1B19] sm:text-4xl">
                {product.title}
              </h1>

              <p className="text-base leading-relaxed text-[#575550]">
                {product.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-baseline gap-3 border-y border-[#E4E1DA] py-4">
              <span className="font-mono text-2xl font-semibold tabular-nums text-[#1C1B19]">
                {formatFromInr(product.priceInr)}
              </span>
              {hasDiscount ? (
                <>
                  <span className="font-mono text-sm tabular-nums text-[#8A8780] line-through">
                    {formatFromInr(product.compareAtInr)}
                  </span>
                  <span className="rounded-md bg-[#F3F0EA] px-2 py-0.5 text-xs font-semibold text-[#C86432]">
                    Save {discountPct}%
                  </span>
                </>
              ) : null}
            </div>

            {/* Desktop Actions */}
            <div className="hidden flex-wrap items-center gap-3 md:flex">
              {isOwned ? (
                <Button
                  size="lg"
                  variant="accent"
                  disabled={isDownloading}
                  onClick={() => onDownload(product)}
                >
                  <Download className="h-4 w-4" />
                  {isDownloading ? 'Preparing PDF...' : 'Download PDF'}
                </Button>
              ) : inCart ? (
                <Button size="lg" variant="outline" onClick={onOpenCart}>
                  <Check className="h-4 w-4 text-[#2D6A4F]" />
                  In cart — View cart
                </Button>
              ) : (
                <>
                  <Button
                    size="lg"
                    variant="accent"
                    onClick={() => onBuyNow(product)}
                  >
                    Buy now
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    onClick={() => onAddToCart(product)}
                  >
                    <ShoppingBag className="h-4 w-4" />
                    Add to cart
                  </Button>
                </>
              )}
            </div>

            <p className="text-sm leading-relaxed text-[#3C3A36]">
              {product.description}
            </p>

            {/* What's Included & Instant PDF Delivery */}
            <div className="rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-5">
              <h2 className="text-sm font-semibold text-[#1C1B19]">What&apos;s included</h2>
              <div className="mt-3 grid grid-cols-1 gap-3 text-sm text-[#575550] sm:grid-cols-3">
                <div className="flex items-start gap-2.5">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#C86432]" />
                  <div>
                    <p className="font-medium text-[#1C1B19]">
                      {product.productType === 'bundle'
                        ? `${includedBooks.length} PDF eBooks`
                        : `${product.pages} Pages (PDF)`}
                    </p>
                    <p className="text-xs">{product.fileSizeLabel}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#C86432]" />
                  <div>
                    <p className="font-medium text-[#1C1B19]">
                      {product.recipeCount} Recipes
                    </p>
                    <p className="text-xs">Metric &amp; cup measurements</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Download className="mt-0.5 h-4 w-4 shrink-0 text-[#C86432]" />
                  <div>
                    <p className="font-medium text-[#1C1B19]">Instant PDF download</p>
                    <p className="text-xs">Starts immediately after payment</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Bundle Included eBooks */}
            {product.productType === 'bundle' && includedBooks.length > 0 ? (
              <div className="space-y-3">
                <h2 className="text-base font-semibold text-[#1C1B19]">
                  Included books ({includedBooks.length})
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {includedBooks.map((book) => (
                    <button
                      key={book.id}
                      type="button"
                      onClick={() => onOpenProduct(book.slug)}
                      className="flex items-center gap-3.5 rounded-xl border border-[#E4E1DA] bg-white p-3 text-left transition-colors hover:bg-[#F8F6F1] cursor-pointer"
                    >
                      <img
                        src={book.coverImage}
                        alt={book.title}
                        className="h-20 w-14 shrink-0 rounded-md object-cover"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#1C1B19]">
                          {book.title}
                        </p>
                        <p className="text-xs text-[#575550]">
                          {book.author} · {book.recipeCount} recipes
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#8A8780]">
                          Value {formatFromInr(book.priceInr)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Table of Contents & Sample Recipes */}
            <div className="grid grid-cols-1 gap-6 border-t border-[#E4E1DA] pt-6 sm:grid-cols-2">
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-[#1C1B19]">Chapters</h2>
                <ul className="space-y-1.5 text-sm text-[#575550]">
                  {product.tableOfContents.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-[#1C1B19]">Sample recipes</h2>
                <ul className="space-y-1.5 text-sm text-[#575550]">
                  {product.sampleRecipes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Related Products */}
        {relatedProducts.length > 0 ? (
          <section className="mt-16 border-t border-[#E4E1DA] pt-10">
            <h2 className="mb-6 text-xl font-semibold text-[#1C1B19]">
              Related products
            </h2>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {relatedProducts.map((rel) => (
                <ProductCard
                  key={rel.id}
                  product={rel}
                  inCart={cartIds.includes(rel.id)}
                  isOwned={ownedIds.includes(rel.id)}
                  downloadingId={downloadingId}
                  onOpenProduct={onOpenProduct}
                  onAddToCart={onAddToCart}
                  onOpenCart={onOpenCart}
                  onDownload={onDownload}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {/* Mobile Sticky Bottom Purchase Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E4E1DA] bg-white/95 px-4 py-3 backdrop-blur-md md:hidden">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-mono text-base font-semibold tabular-nums text-[#1C1B19]">
              {formatFromInr(product.priceInr)}
            </p>
            {hasDiscount ? (
              <p className="font-mono text-xs tabular-nums text-[#8A8780] line-through">
                {formatFromInr(product.compareAtInr)}
              </p>
            ) : (
              <p className="text-[11px] text-[#575550]">Instant PDF</p>
            )}
          </div>

          <div className="flex flex-1 items-center gap-2">
            {isOwned ? (
              <Button
                variant="accent"
                disabled={isDownloading}
                onClick={() => onDownload(product)}
                className="flex-1"
              >
                <Download className="h-4 w-4" />
                {isDownloading ? 'Preparing...' : 'Download PDF'}
              </Button>
            ) : inCart ? (
              <Button variant="outline" onClick={onOpenCart} className="flex-1">
                <Check className="h-4 w-4 text-[#2D6A4F]" />
                In cart — View cart
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  onClick={() => onAddToCart(product)}
                  aria-label="Add to cart"
                  className="px-3.5"
                >
                  <ShoppingBag className="h-4 w-4" />
                </Button>
                <Button
                  variant="accent"
                  onClick={() => onBuyNow(product)}
                  className="flex-1"
                >
                  Buy now
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
