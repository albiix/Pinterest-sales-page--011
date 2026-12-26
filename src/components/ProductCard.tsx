import { Check, Download, ShoppingBag } from 'lucide-react';
import type { ProductRecord } from '../lib/schemas.ts';
import { CoverArtwork } from './CoverArtwork.tsx';
import { useCurrency } from './CurrencyProvider.tsx';
import { Button } from './ui/primitives.tsx';

interface ProductCardProps {
  product: ProductRecord;
  inCart: boolean;
  isOwned: boolean;
  downloadingId?: string | null;
  onOpenProduct: (slug: string) => void;
  onAddToCart: (product: ProductRecord) => void;
  onOpenCart: () => void;
  onDownload: (product: ProductRecord) => void;
}

export function ProductCard({
  product,
  inCart,
  isOwned,
  downloadingId = null,
  onOpenProduct,
  onAddToCart,
  onOpenCart,
  onDownload,
}: ProductCardProps) {
  const { convertInr, formatFromInr } = useCurrency();
  const displayPrice = convertInr(product.priceInr);
  const displayCompareAt = convertInr(product.compareAtInr);
  const hasDiscount = product.compareAtInr > product.priceInr && displayCompareAt > displayPrice;
  const discountPct = hasDiscount
    ? Math.round(((displayCompareAt - displayPrice) / displayCompareAt) * 100)
    : 0;
  const isDownloading = downloadingId === product.id;

  return (
    <article className="group flex flex-col justify-between rounded-xl border border-[#E4E1DA] bg-white p-3.5 transition-shadow duration-150 hover:shadow-md">
      <div>
        <div className="relative">
          <button
            type="button"
            onClick={() => onOpenProduct(product.slug)}
            className="block w-full text-left cursor-pointer"
          >
            <CoverArtwork
              src={product.coverImage}
              title={product.title}
              author={product.author}
              accentHex={product.accentHex}
              className="rounded-lg bg-[#F3F0EA]"
            />
          </button>

          {hasDiscount ? (
            <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-[#C86432] px-2 py-1 text-[11px] font-semibold text-white">
              Save {discountPct}%
            </span>
          ) : null}

          {isOwned ? (
            <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-md bg-[#1C1B19]/90 px-2 py-1 text-[11px] font-medium text-white">
              Purchased
            </span>
          ) : null}
        </div>

        <div className="mt-3.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs text-[#575550]">
            <span className="font-medium text-[#C86432]">
              {product.productType === 'bundle' ? 'Bundle' : 'Individual book'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{product.categoryName}</span>
          </div>

          <button
            type="button"
            onClick={() => onOpenProduct(product.slug)}
            className="block w-full text-left cursor-pointer"
          >
            <h3 className="text-base font-semibold leading-snug text-[#1C1B19] group-hover:underline underline-offset-4">
              {product.title}
            </h3>
          </button>

          <p className="line-clamp-2 text-sm leading-relaxed text-[#575550]">
            {product.subtitle}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#ECE9E2] pt-3">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-base font-semibold tabular-nums text-[#1C1B19]">
            {formatFromInr(product.priceInr)}
          </span>
          {hasDiscount ? (
            <span className="font-mono text-xs tabular-nums text-[#8A8780] line-through">
              {formatFromInr(product.compareAtInr)}
            </span>
          ) : null}
        </div>

        {isOwned ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isDownloading}
            onClick={() => onDownload(product)}
          >
            <Download className="h-3.5 w-3.5" />
            {isDownloading ? 'Preparing...' : 'Download'}
          </Button>
        ) : inCart ? (
          <Button size="sm" variant="outline" onClick={onOpenCart}>
            <Check className="h-3.5 w-3.5 text-[#2D6A4F]" />
            In cart
          </Button>
        ) : (
          <Button
            size="sm"
            variant={product.productType === 'bundle' ? 'accent' : 'default'}
            onClick={() => onAddToCart(product)}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Add to cart
          </Button>
        )}
      </div>
    </article>
  );
}
