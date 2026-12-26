import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Lock,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeCartMinorTotals,
  formatMinorPrice,
  normalizeCurrencyCode,
  type CurrencyCode,
} from '../lib/currency.ts';
import {
  checkoutCustomerSchema,
  type GuestReceiptRecord,
  type ProductRecord,
} from '../lib/schemas.ts';
import { createPaidOrder, requestSignedDownload } from '../lib/store.ts';
import { formatInr } from '../lib/utils.ts';
import { useCurrency } from './CurrencyProvider.tsx';
import { Button, Input, Label, Sheet } from './ui/primitives.tsx';

interface RazorpayCheckoutInstance {
  open: () => void;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
}

interface CreateOrderResponse {
  mode: 'razorpay' | 'razorpay_test';
  keyId: string | null;
  orderId: string;
  amount: number;
  currency: CurrencyCode;
  subtotalMinor?: number;
  discountMinor?: number;
  totalMinor?: number;
  subtotalInr: number;
  discountInr: number;
  couponCode: string;
  totalInr: number;
  quoteToken: string;
  sandboxPaymentId?: string;
  sandboxSignature?: string;
  code?: string;
  unsupportedCurrency?: CurrencyCode;
  fallbackCurrency?: 'INR';
  fallbackTotalInr?: number;
  error?: string;
}

interface VerifyOrderResponse {
  verified: boolean;
  orderNumber?: string;
  receiptToken?: string;
  customerName?: string;
  customerEmail?: string;
  paymentProvider?: 'razorpay' | 'razorpay_test';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  productIds?: string[];
  deliverableProductIds?: string[];
  itemTitles?: string[];
  currency?: CurrencyCode;
  subtotalMinor?: number;
  discountMinor?: number;
  totalMinor?: number;
  subtotalInr?: number;
  discountInr?: number;
  couponCode?: string;
  totalInr?: number;
  error?: string;
}

interface CartCheckoutDrawerProps {
  open: boolean;
  cartProducts: ProductRecord[];
  allProducts: ProductRecord[];
  guestReceipts: GuestReceiptRecord[];
  onClose: () => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOrderCompleted: (receipt: GuestReceiptRecord) => void;
  onBrowseShop: () => void;
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if ((window as RazorpayWindow).Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function CartCheckoutDrawer({
  open,
  cartProducts,
  allProducts,
  guestReceipts,
  onClose,
  onRemoveItem,
  onClearCart,
  onOrderCompleted,
  onBrowseShop,
}: CartCheckoutDrawerProps) {
  const {
    currency,
    getRate,
    formatFromInr,
    formatMinor,
    isCheckoutCurrencyAllowed,
    markCheckoutCurrencyUnsupported,
  } = useCurrency();

  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    description: string;
    discountType: 'percent' | 'fixed';
    discountValue: number;
    discountInr: number;
  } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  const [paymentMode, setPaymentMode] = useState<'razorpay' | 'razorpay_test'>('razorpay_test');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [currencyFallbackPrompt, setCurrencyFallbackPrompt] = useState<{
    unsupportedCurrency: CurrencyCode;
    fallbackTotalInr: number;
  } | null>(null);
  const [pendingSandboxOrder, setPendingSandboxOrder] = useState<CreateOrderResponse | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch('/api/razorpay/config')
      .then((res) => res.json())
      .then((data: { mode?: string }) => {
        if (data.mode === 'razorpay') setPaymentMode('razorpay');
        else setPaymentMode('razorpay_test');
      })
      .catch(() => undefined);
  }, [open]);

  // Clear stale coupon if cart items change
  const cartSignature = cartProducts.map((p) => p.id).join(',');
  useEffect(() => {
    setAppliedCoupon(null);
    setCouponError(null);
    setPendingSandboxOrder(null);
    setCurrencyFallbackPrompt(null);
  }, [cartSignature]);

  useEffect(() => {
    setPendingSandboxOrder(null);
    setCurrencyFallbackPrompt(null);
    setCheckoutError(null);
  }, [currency]);

  const itemPricesInr = useMemo(
    () => cartProducts.map((p) => p.priceInr),
    [cartProducts]
  );

  const subtotalInr = useMemo(
    () => itemPricesInr.reduce((sum, p) => sum + p, 0),
    [itemPricesInr]
  );

  const overlapBook = useMemo(() => {
    const includedIds = new Set<string>();
    for (const p of cartProducts) {
      if (p.productType === 'bundle') {
        p.bundleProductIds.forEach((cid) => includedIds.add(cid));
      }
    }
    return cartProducts.find((p) => p.productType === 'ebook' && includedIds.has(p.id)) || null;
  }, [cartProducts]);

  const discountInr = appliedCoupon ? appliedCoupon.discountInr : 0;
  const totalInr = Math.max(0, subtotalInr - discountInr);

  const displayTotals = useMemo(
    () =>
      computeCartMinorTotals({
        itemPricesInr,
        currency,
        rate: getRate(currency),
        coupon: appliedCoupon
          ? {
              discountType: appliedCoupon.discountType,
              discountValue: appliedCoupon.discountValue,
            }
          : null,
      }),
    [itemPricesInr, currency, getRate, appliedCoupon]
  );

  const checkoutCurrency: CurrencyCode =
    currency === 'INR' || isCheckoutCurrencyAllowed(currency) ? currency : 'INR';

  const expandDeliverables = (productIds: string[]): ProductRecord[] => {
    const map = new Map<string, ProductRecord>();
    for (const pid of productIds) {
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
    return Array.from(map.values());
  };

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code || cartProducts.length === 0) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds: cartProducts.map((p) => p.id),
          couponCode: code,
          currency,
        }),
      });
      const data = (await res.json()) as {
        valid?: boolean;
        code?: string;
        description?: string;
        discountType?: 'percent' | 'fixed';
        discountValue?: number;
        discountInr?: number;
        error?: string;
      };
      if (!res.ok || !data.valid || !data.code) {
        setAppliedCoupon(null);
        setCouponError(data.error || 'Coupon code is not valid for this cart.');
        return;
      }
      setAppliedCoupon({
        code: data.code,
        description: data.description || 'Discount applied',
        discountType: data.discountType === 'fixed' ? 'fixed' : 'percent',
        discountValue: Number(data.discountValue || 0),
        discountInr: Number(data.discountInr || 0),
      });
      setCouponInput(data.code);
    } catch {
      setCouponError('Unable to validate coupon right now.');
    } finally {
      setCouponBusy(false);
    }
  };

  const finalizeVerifiedPayment = async (
    orderData: CreateOrderResponse,
    razorpayPaymentId: string,
    razorpaySignature: string
  ) => {
    const verifyRes = await fetch('/api/razorpay/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: orderData.mode,
        quoteToken: orderData.quoteToken,
        razorpay_order_id: orderData.orderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: razorpaySignature,
      }),
    });
    const verified = (await verifyRes.json()) as VerifyOrderResponse;
    if (!verifyRes.ok || !verified.verified || !verified.receiptToken || !verified.orderNumber) {
      throw new Error(verified.error || 'Payment verification failed.');
    }

    const chargedCurrency = normalizeCurrencyCode(verified.currency || orderData.currency);
    const chargedAmountMinor =
      typeof verified.totalMinor === 'number'
        ? verified.totalMinor
        : typeof orderData.totalMinor === 'number'
          ? orderData.totalMinor
          : orderData.amount;

    let orderId = `ord-${Date.now().toString(36)}`;
    try {
      const savedOrder = await createPaidOrder({
        orderNumber: verified.orderNumber,
        customerName: verified.customerName || customerName.trim(),
        customerEmail: verified.customerEmail || customerEmail.trim(),
        productIds: verified.productIds || cartProducts.map((p) => p.id),
        itemTitles: verified.itemTitles || cartProducts.map((p) => p.title),
        subtotalInr: Number(verified.subtotalInr ?? subtotalInr),
        discountInr: Number(verified.discountInr ?? discountInr),
        couponCode: verified.couponCode || '',
        totalInr: Number(verified.totalInr ?? totalInr),
        currency: chargedCurrency,
        chargedAmountMinor,
        paymentProvider: verified.paymentProvider || orderData.mode,
        razorpayOrderId: verified.razorpayOrderId || orderData.orderId,
        razorpayPaymentId: verified.razorpayPaymentId || razorpayPaymentId,
        razorpaySignatureVerified: true,
      });
      orderId = savedOrder.id;
    } catch (err) {
      console.warn('Order saved on receipt; Firestore order sync warning:', err);
    }

    const receipt: GuestReceiptRecord = {
      orderId,
      orderNumber: verified.orderNumber,
      receiptToken: verified.receiptToken,
      customerName: verified.customerName || customerName.trim(),
      customerEmail: verified.customerEmail || customerEmail.trim(),
      productIds: verified.productIds || cartProducts.map((p) => p.id),
      deliverableProductIds: verified.deliverableProductIds,
      itemTitles: verified.itemTitles || cartProducts.map((p) => p.title),
      totalInr: Number(verified.totalInr ?? totalInr),
      currency: chargedCurrency,
      chargedAmountMinor,
      couponCode: verified.couponCode || '',
      discountInr: Number(verified.discountInr ?? discountInr),
      paymentProvider: verified.paymentProvider || orderData.mode,
      razorpayPaymentId: verified.razorpayPaymentId || razorpayPaymentId,
      createdAtIso: new Date().toISOString(),
    };

    setPendingSandboxOrder(null);
    setCurrencyFallbackPrompt(null);
    onClearCart();
    onOrderCompleted(receipt);
  };

  const handleStartCheckout = async (overrideCurrency?: CurrencyCode) => {
    setCheckoutError(null);
    setCurrencyFallbackPrompt(null);
    const parsed = checkoutCustomerSchema.safeParse({
      customerName,
      customerEmail,
    });
    if (!parsed.success) {
      setCheckoutError(parsed.error.issues[0]?.message || 'Enter your name and email address.');
      return;
    }
    if (overlapBook) {
      setCheckoutError(
        `"${overlapBook.title}" is already included in a bundle in your cart. Remove the duplicate first.`
      );
      return;
    }

    const targetCurrency = overrideCurrency || checkoutCurrency;
    setCheckoutBusy(true);
    try {
      const res = await fetch('/api/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds: cartProducts.map((p) => p.id),
          couponCode: appliedCoupon?.code || '',
          customerName: parsed.data.customerName,
          customerEmail: parsed.data.customerEmail,
          currency: targetCurrency,
        }),
      });
      const orderData = (await res.json()) as CreateOrderResponse;
      if (res.status === 409 && orderData.code === 'CURRENCY_NOT_SUPPORTED') {
        const unsupported = orderData.unsupportedCurrency || targetCurrency;
        markCheckoutCurrencyUnsupported(unsupported);
        setCurrencyFallbackPrompt({
          unsupportedCurrency: unsupported,
          fallbackTotalInr: Number(orderData.fallbackTotalInr ?? totalInr),
        });
        setCheckoutError(
          orderData.error ||
            `International checkout in ${unsupported} is not enabled on this merchant account.`
        );
        return;
      }
      if (!res.ok || !orderData.orderId) {
        throw new Error(orderData.error || 'Could not initialize payment order.');
      }

      if (orderData.mode === 'razorpay' && orderData.keyId) {
        const scriptLoaded = await loadRazorpayScript();
        const RazorpayCtor = (window as RazorpayWindow).Razorpay;
        if (!scriptLoaded || !RazorpayCtor) {
          throw new Error('Unable to load Razorpay checkout script. Please retry.');
        }

        const rzp = new RazorpayCtor({
          key: orderData.keyId,
          amount: orderData.amount,
          currency: orderData.currency,
          name: 'food nest.',
          description: `${cartProducts.length} digital cookbook${cartProducts.length > 1 ? 's' : ''}`,
          order_id: orderData.orderId,
          prefill: {
            name: parsed.data.customerName,
            email: parsed.data.customerEmail,
          },
          theme: { color: '#C86432' },
          handler: async (response: {
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            setCheckoutBusy(true);
            setCheckoutError(null);
            try {
              await finalizeVerifiedPayment(
                orderData,
                response.razorpay_payment_id,
                response.razorpay_signature
              );
            } catch (err) {
              setCheckoutError(err instanceof Error ? err.message : 'Payment verification failed.');
            } finally {
              setCheckoutBusy(false);
            }
          },
        });
        rzp.open();
      } else {
        setPendingSandboxOrder(orderData);
      }
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setCheckoutBusy(false);
    }
  };

  const handleConfirmSandboxPayment = async () => {
    if (!pendingSandboxOrder?.sandboxPaymentId || !pendingSandboxOrder?.sandboxSignature) return;
    setCheckoutBusy(true);
    setCheckoutError(null);
    try {
      await finalizeVerifiedPayment(
        pendingSandboxOrder,
        pendingSandboxOrder.sandboxPaymentId,
        pendingSandboxOrder.sandboxSignature
      );
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Sandbox verification failed.');
    } finally {
      setCheckoutBusy(false);
    }
  };

  const handleReceiptDownload = async (receipt: GuestReceiptRecord, book: ProductRecord) => {
    setDownloadingId(book.id);
    setDownloadError(null);
    try {
      await requestSignedDownload(receipt.receiptToken, receipt.orderId, book);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not download PDF.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleClose = () => {
    setPendingSandboxOrder(null);
    setCurrencyFallbackPrompt(null);
    setCheckoutError(null);
    setDownloadError(null);
    onClose();
  };

  return (
    <Sheet open={open} onClose={handleClose} title="Your cart">
      <div className="flex h-full flex-col">
        {cartProducts.length === 0 ? (
          <div className="space-y-6 p-5">
            <div className="rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-8 text-center">
              <ShoppingBag className="mx-auto h-7 w-7 text-[#8A8780]" />
              <p className="mt-3 text-base font-semibold text-[#1C1B19]">Your cart is empty</p>
              <p className="mt-1 text-xs text-[#575550]">
                Add an individual cookbook or bundle to check out with instant PDF delivery.
              </p>
              <Button
                variant="accent"
                size="sm"
                className="mt-4"
                onClick={() => {
                  handleClose();
                  onBrowseShop();
                }}
              >
                Explore books
              </Button>
            </div>

            {guestReceipts.length > 0 ? (
              <div className="space-y-3 border-t border-[#E4E1DA] pt-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#575550]">
                  Your recent downloads
                </p>
                {downloadError ? (
                  <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    {downloadError}
                  </p>
                ) : null}
                {guestReceipts.slice(0, 5).map((receipt) => (
                  <div
                    key={receipt.orderNumber}
                    className="space-y-2.5 rounded-xl border border-[#E4E1DA] bg-white p-3.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-[#1C1B19]">
                        {receipt.orderNumber}
                      </span>
                      <span className="font-mono text-[#575550]">
                        {receipt.currency && typeof receipt.chargedAmountMinor === 'number'
                          ? formatMinorPrice(receipt.chargedAmountMinor, receipt.currency)
                          : formatInr(receipt.totalInr)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#7A7770]">{receipt.customerEmail}</p>
                    <div className="space-y-1.5">
                      {expandDeliverables(receipt.productIds).map((book) => (
                        <div
                          key={`${receipt.orderNumber}-${book.id}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#F8F6F1] px-2.5 py-1.5"
                        >
                          <span className="truncate text-xs font-medium text-[#1C1B19]">
                            {book.title}
                          </span>
                          <button
                            type="button"
                            disabled={downloadingId === book.id}
                            onClick={() => handleReceiptDownload(receipt, book)}
                            className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#C86432] hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            {downloadingId === book.id ? '...' : 'PDF'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-between p-5">
            <div className="space-y-5">
              {/* Cart Items */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#575550]">
                    Items ({cartProducts.length})
                  </p>
                  <button
                    type="button"
                    onClick={onClearCart}
                    className="text-xs text-[#7A7770] hover:text-[#1C1B19] cursor-pointer"
                  >
                    Clear cart
                  </button>
                </div>

                {overlapBook ? (
                  <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                    &ldquo;{overlapBook.title}&rdquo; is already included in a bundle in your cart. Remove the duplicate to check out.
                  </div>
                ) : null}

                {cartProducts.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 rounded-xl border border-[#E4E1DA] bg-white p-3"
                  >
                    <img
                      src={item.coverImage}
                      alt={item.title}
                      className="h-16 w-12 shrink-0 rounded object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[#1C1B19]">{item.title}</p>
                      <p className="text-xs text-[#7A7770]">
                        {item.productType === 'bundle'
                          ? `Bundle · ${item.bundleProductIds.length} books`
                          : `${item.pages} pages · PDF`}
                      </p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#1C1B19]">
                        {formatFromInr(item.priceInr)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`Remove ${item.title}`}
                      className="rounded-lg p-2 text-[#7A7770] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Coupon Input */}
              <div className="space-y-2 border-t border-[#E4E1DA] pt-4">
                <Label htmlFor="coupon-code" className="flex items-center gap-1.5">
                  <Tag className="h-3.5 w-3.5 text-[#C86432]" />
                  Discount coupon
                </Label>
                {appliedCoupon ? (
                  <div className="flex items-center justify-between rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534]">
                    <div>
                      <span className="font-mono font-semibold">{appliedCoupon.code}</span>
                      <span className="ml-2">−{formatMinor(displayTotals.discountMinor)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponInput('');
                      }}
                      aria-label="Remove coupon"
                      className="p-0.5 hover:opacity-75 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      id="coupon-code"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="WELCOME10"
                      className="font-mono text-xs uppercase"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={couponBusy || !couponInput.trim()}
                      onClick={handleApplyCoupon}
                    >
                      {couponBusy ? '...' : 'Apply'}
                    </Button>
                  </div>
                )}
                {couponError ? <p className="text-xs text-[#DC2626]">{couponError}</p> : null}
              </div>

              {/* Guest Delivery Email & Name */}
              <div className="space-y-3 border-t border-[#E4E1DA] pt-4">
                <div>
                  <p className="text-xs font-semibold text-[#1C1B19]">Your details</p>
                  <p className="text-[11px] text-[#7A7770]">
                    No account needed. Your email is saved for order records and future updates—your ebook downloads directly on the website right after payment.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="checkout-name">Full name</Label>
                  <Input
                    id="checkout-name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Priya Nair"
                    autoComplete="name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="checkout-email">Email address</Label>
                  <Input
                    id="checkout-email"
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                </div>
              </div>
            </div>

            {/* Totals & Razorpay Checkout */}
            <div className="mt-6 space-y-3 border-t border-[#E4E1DA] pt-4">
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between text-[#575550]">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatMinor(displayTotals.subtotalMinor)}
                  </span>
                </div>
                {displayTotals.discountMinor > 0 ? (
                  <div className="flex justify-between text-[#166534]">
                    <span>Discount ({appliedCoupon?.code})</span>
                    <span className="font-mono tabular-nums">
                      −{formatMinor(displayTotals.discountMinor)}
                    </span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-[#ECE9E2] pt-2 text-base font-semibold text-[#1C1B19]">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">
                    {formatMinor(displayTotals.totalMinor)}
                  </span>
                </div>
                {currency !== 'INR' && checkoutCurrency === 'INR' ? (
                  <p className="pt-1 text-[11px] leading-snug text-[#7A7770]">
                    Display estimate in {currency}. Checkout charges{' '}
                    <span className="font-mono font-medium text-[#1C1B19]">
                      {formatInr(totalInr)}
                    </span>{' '}
                    (INR) because {currency} payments are not enabled on this merchant account.
                  </p>
                ) : null}
              </div>

              {checkoutError ? (
                <div className="space-y-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C]">
                  <p>{checkoutError}</p>
                  {currencyFallbackPrompt ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-[#B91C1C]/30 bg-white text-[#1C1B19] hover:bg-[#FEF2F2]"
                      disabled={checkoutBusy}
                      onClick={() => handleStartCheckout('INR')}
                    >
                      Pay in INR ({formatInr(currencyFallbackPrompt.fallbackTotalInr)})
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {pendingSandboxOrder ? (
                <div className="space-y-3 rounded-xl border border-[#E4E1DA] bg-[#F8F6F1] p-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#C86432]" />
                    <div className="text-xs text-[#3C3A36]">
                      <p className="font-semibold text-[#1C1B19]">Razorpay Test Sandbox</p>
                      <p className="mt-0.5">
                        Confirm this simulated payment of{' '}
                        <span className="font-mono font-semibold">
                          {formatMinorPrice(
                            pendingSandboxOrder.totalMinor ?? pendingSandboxOrder.amount,
                            normalizeCurrencyCode(pendingSandboxOrder.currency)
                          )}
                        </span>{' '}
                        to test signature verification and instant PDF delivery.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="accent"
                      className="flex-1"
                      disabled={checkoutBusy}
                      onClick={handleConfirmSandboxPayment}
                    >
                      {checkoutBusy ? 'Verifying...' : 'Confirm test payment'}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={checkoutBusy}
                      onClick={() => setPendingSandboxOrder(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="accent"
                  size="lg"
                  className="w-full"
                  disabled={checkoutBusy || Boolean(overlapBook)}
                  onClick={() => handleStartCheckout()}
                >
                  <Lock className="h-4 w-4" />
                  {checkoutBusy
                    ? 'Preparing checkout...'
                    : checkoutCurrency === 'INR'
                      ? `Pay ${formatInr(totalInr)} with Razorpay`
                      : `Pay ${formatMinor(displayTotals.totalMinor)} with Razorpay`}
                </Button>
              )}

              <p className="text-center text-[11px] text-[#7A7770]">
                {paymentMode === 'razorpay'
                  ? checkoutCurrency === 'INR'
                    ? 'Secured by Razorpay · UPI, cards & net banking'
                    : `Secured by Razorpay · Charged in ${checkoutCurrency}`
                  : 'Test sandbox mode active · Instant signed PDF delivery'}
              </p>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
