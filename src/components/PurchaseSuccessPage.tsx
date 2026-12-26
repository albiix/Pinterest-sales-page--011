import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import { formatMinorPrice } from '../lib/currency.ts';
import type { GuestReceiptRecord, ProductRecord } from '../lib/schemas.ts';
import { requestSignedDownload } from '../lib/store.ts';
import { formatInr } from '../lib/utils.ts';
import { Button } from './ui/primitives.tsx';

interface PurchaseSuccessPageProps {
  receipt: GuestReceiptRecord | null;
  allProducts: ProductRecord[];
  autoDownloadOrderNumber: string | null;
  onAutoDownloadConsumed: () => void;
  onNavigateShop: () => void;
  onNavigateHome: () => void;
}

export function PurchaseSuccessPage({
  receipt,
  allProducts,
  autoDownloadOrderNumber,
  onAutoDownloadConsumed,
  onNavigateShop,
  onNavigateHome,
}: PurchaseSuccessPageProps) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [autoStatus, setAutoStatus] = useState<'idle' | 'starting' | 'started' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const startedOrderRef = useRef<string | null>(null);

  const deliverables = useMemo(() => {
    if (!receipt) return [];
    const map = new Map<string, ProductRecord>();

    if (receipt.deliverableProductIds && receipt.deliverableProductIds.length > 0) {
      for (const id of receipt.deliverableProductIds) {
        const match = allProducts.find((p) => p.id === id);
        if (match) map.set(match.id, match);
      }
    }

    if (map.size === 0) {
      for (const pid of receipt.productIds) {
        const prod = allProducts.find((p) => p.id === pid);
        if (!prod) continue;
        if (prod.productType === 'bundle') {
          for (const cid of prod.bundleProductIds) {
            const child = allProducts.find((p) => p.id === cid);
            if (child) map.set(child.id, child);
          }
        } else {
          map.set(prod.id, prod);
        }
      }
    }

    return Array.from(map.values());
  }, [receipt, allProducts]);

  const handleDownloadBook = async (book: ProductRecord) => {
    if (!receipt?.receiptToken) {
      setErrorMsg('Verified payment receipt missing. Downloads require a verified order.');
      return;
    }
    setDownloadingId(book.id);
    setErrorMsg(null);
    try {
      await requestSignedDownload(receipt.receiptToken, receipt.orderId, book);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start ebook download.');
      throw err;
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    if (!receipt?.receiptToken || deliverables.length === 0) return;
    setErrorMsg(null);
    for (const book of deliverables) {
      try {
        await handleDownloadBook(book);
      } catch {
        return;
      }
    }
  };

  // Automatically trigger download once after verified payment redirect
  useEffect(() => {
    if (
      !receipt ||
      !receipt.receiptToken ||
      !autoDownloadOrderNumber ||
      receipt.orderNumber !== autoDownloadOrderNumber ||
      deliverables.length === 0 ||
      startedOrderRef.current === receipt.orderNumber
    ) {
      return;
    }

    startedOrderRef.current = receipt.orderNumber;
    onAutoDownloadConsumed();

    let cancelled = false;
    const run = async () => {
      setAutoStatus('starting');
      setErrorMsg(null);
      try {
        for (const book of deliverables) {
          if (cancelled) return;
          setDownloadingId(book.id);
          await requestSignedDownload(receipt.receiptToken, receipt.orderId, book);
        }
        if (!cancelled) setAutoStatus('started');
      } catch (err) {
        if (!cancelled) {
          setAutoStatus('error');
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Automatic download was blocked. Use the Download Your Ebook button below.'
          );
        }
      } finally {
        if (!cancelled) setDownloadingId(null);
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [receipt, autoDownloadOrderNumber, deliverables, onAutoDownloadConsumed]);

  if (!receipt || !receipt.receiptToken) {
    return (
      <section className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
        <div className="space-y-4 rounded-xl border border-[#E4E1DA] bg-white p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F0EA] text-[#575550]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold text-[#1C1B19]">No verified purchase found</h1>
          <p className="text-sm leading-relaxed text-[#575550]">
            Downloads are available only after a verified Razorpay payment. Open your cart to view any saved orders in this browser, or browse the catalog.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button variant="accent" onClick={onNavigateShop}>
              Browse books
            </Button>
            <Button variant="outline" onClick={onNavigateHome}>
              Back to home
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-2xl px-4 py-12 sm:px-6 lg:py-16">
      <div className="space-y-6 rounded-xl border border-[#E4E1DA] bg-white p-6 sm:p-8">
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#F0FDF4] text-[#166534]">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <p className="text-xs font-medium uppercase tracking-wide text-[#166534]">
            Payment verified
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1C1B19] sm:text-3xl">
            Thank you for your order
          </h1>
          <p className="text-sm leading-relaxed text-[#575550]">
            Hi {receipt.customerName}, your order{' '}
            <span className="font-mono font-semibold text-[#1C1B19]">{receipt.orderNumber}</span>{' '}
            (
            {receipt.currency && typeof receipt.chargedAmountMinor === 'number'
              ? formatMinorPrice(receipt.chargedAmountMinor, receipt.currency)
              : formatInr(receipt.totalInr)}
            ) is confirmed.
          </p>
          {receipt.paymentProvider === 'razorpay_test' ? (
            <p className="text-xs font-medium text-[#7A7770]">
              Completed in Razorpay test sandbox mode.
            </p>
          ) : null}
        </div>

        {/* Auto-download status & primary button */}
        <div className="space-y-4 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-5 text-center">
          {autoStatus === 'starting' ? (
            <p className="text-sm font-medium text-[#1C1B19]">
              Starting your ebook download automatically...
            </p>
          ) : autoStatus === 'started' ? (
            <p className="text-sm font-medium text-[#166534]">
              Your download has started. Use the button below if it didn&apos;t save automatically.
            </p>
          ) : (
            <p className="text-sm text-[#575550]">
              Your verified digital edition is ready to download.
            </p>
          )}

          <Button
            size="lg"
            variant="accent"
            disabled={Boolean(downloadingId) || deliverables.length === 0}
            onClick={handleDownloadAll}
            className="w-full sm:w-auto"
          >
            <Download className="h-4 w-4" />
            {downloadingId
              ? 'Preparing download...'
              : deliverables.length > 1
                ? 'Download Your Ebooks'
                : 'Download Your Ebook'}
          </Button>

          {errorMsg ? (
            <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {errorMsg}
            </p>
          ) : null}
        </div>

        {/* Purchased book list */}
        {deliverables.length > 0 ? (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#575550]">
              {deliverables.length === 1 ? 'Your ebook' : `Your ebooks (${deliverables.length})`}
            </p>
            {deliverables.map((book) => (
              <div
                key={book.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E4E1DA] bg-white p-3.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <img
                    src={book.coverImage}
                    alt={book.title}
                    className="h-16 w-12 shrink-0 rounded object-cover"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#1C1B19]">{book.title}</p>
                    <p className="text-xs text-[#7A7770]">
                      {book.pages} pages · {book.fileSizeLabel}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={downloadingId === book.id}
                  onClick={() => handleDownloadBook(book).catch(() => undefined)}
                >
                  <Download className="h-3.5 w-3.5" />
                  {downloadingId === book.id ? '...' : 'Download'}
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        <p className="border-t border-[#ECE9E2] pt-4 text-center text-xs leading-relaxed text-[#7A7770]">
          We saved <span className="font-medium text-[#1C1B19]">{receipt.customerEmail}</span> with
          your order for future updates. No email has been sent—you can re-download your ebook
          anytime from your cart in this browser.
        </p>

        <div className="flex flex-wrap justify-center gap-3">
          <Button variant="outline" onClick={onNavigateShop}>
            Continue browsing
          </Button>
          <Button variant="ghost" onClick={onNavigateHome}>
            Back to home
          </Button>
        </div>
      </div>
    </section>
  );
}
