import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  Mail,
  ShoppingCart,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  checkoutCustomerSchema,
  type CheckoutCustomerFormValues,
  type GuestReceiptRecord,
  type OrderRecord,
  type ProductRecord,
} from '../lib/schemas.ts';
import { createPaidOrder, requestSignedDownload } from '../lib/store.ts';
import { formatInr } from '../lib/utils.ts';
import { CoverArtwork } from './CoverArtwork.tsx';
import { Button, Dialog, Input, Label, Sheet } from './ui/primitives.tsx';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

interface CartCheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  items: ProductRecord[];
  allProducts: ProductRecord[];
  onRemoveItem: (productId: string) => void;
  onClearBag: () => void;
  onOrderComplete: (receipt: GuestReceiptRecord, order: OrderRecord) => void;
}

interface AppliedCouponState {
  code: string;
  description: string;
  discountInr: number;
}

interface SandboxModalState {
  orderId: string;
  amountInr: number;
  quoteToken: string;
  sandboxPaymentId: string;
  sandboxSignature: string;
  customerName: string;
  customerEmail: string;
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function CartCheckoutDrawer({
  open,
  onClose,
  items,
  allProducts,
  onRemoveItem,
  onClearBag,
  onOrderComplete,
}: CartCheckoutDrawerProps) {
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponState | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [sandboxModal, setSandboxModal] = useState<SandboxModalState | null>(null);
  const [completedOrder, setCompletedOrder] = useState<{
    order: OrderRecord;
    receiptToken: string;
    emailDeliveryStatus: 'sent' | 'not_configured' | 'failed';
    downloadableBooks: ProductRecord[];
  } | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const subtotalInr = items.reduce((sum, item) => sum + item.priceInr, 0);
  const discountInr = appliedCoupon ? Math.min(subtotalInr, appliedCoupon.discountInr) : 0;
  const finalTotalInr = Math.max(0, subtotalInr - discountInr);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CheckoutCustomerFormValues>({
    resolver: zodResolver(checkoutCustomerSchema),
    defaultValues: {
      customerName: '',
      customerEmail: '',
    },
  });

  useEffect(() => {
    if (!open) {
      setErrorMsg(null);
      setCouponError(null);
    }
  }, [open]);

  useEffect(() => {
    if (items.length === 0) {
      setAppliedCoupon(null);
      setCouponInput('');
    }
  }, [items.length]);

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code || items.length === 0) return;
    setApplyingCoupon(true);
    setCouponError(null);
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds: items.map((i) => i.id),
          couponCode: code,
        }),
      });
      const data = (await res.json()) as {
        valid: boolean;
        code?: string;
        description?: string;
        discountInr?: number;
        error?: string;
      };
      if (!res.ok || !data.valid) {
        setAppliedCoupon(null);
        setCouponError(data.error || 'Coupon could not be applied.');
        return;
      }
      setAppliedCoupon({
        code: data.code || code,
        description: data.description || '',
        discountInr: data.discountInr || 0,
      });
    } catch {
      setCouponError('Unable to validate coupon right now.');
    } finally {
      setApplyingCoupon(false);
    }
  };

  const expandPurchasedBooks = (purchasedIds: string[]): ProductRecord[] => {
    const map = new Map<string, ProductRecord>();
    for (const pid of purchasedIds) {
      const prod = allProducts.find((p) => p.id === pid);
      if (!prod) continue;
      if (prod.productType === 'bundle') {
        for (const childId of prod.bundleProductIds) {
          const child = allProducts.find((c) => c.id === childId);
          if (child) map.set(child.id, child);
        }
      } else {
        map.set(prod.id, prod);
      }
    }
    return Array.from(map.values());
  };

  const finalizeVerifiedPayment = async (params: {
    mode: 'razorpay' | 'razorpay_test';
    quoteToken: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
    customerName: string;
    customerEmail: string;
  }) => {
    const verifyRes = await fetch('/api/razorpay/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: params.mode,
        quoteToken: params.quoteToken,
        razorpay_order_id: params.razorpayOrderId,
        razorpay_payment_id: params.razorpayPaymentId,
        razorpay_signature: params.razorpaySignature,
      }),
    });

    const verifyData = (await verifyRes.json()) as {
      verified: boolean;
      orderNumber?: string;
      receiptToken?: string;
      emailDeliveryStatus?: 'sent' | 'not_configured' | 'failed';
      paymentProvider?: 'razorpay' | 'razorpay_test';
      razorpayOrderId?: string;
      razorpayPaymentId?: string;
      productIds?: string[];
      itemTitles?: string[];
      subtotalInr?: number;
      discountInr?: number;
      couponCode?: string;
      totalInr?: number;
      error?: string;
    };

    if (!verifyRes.ok || !verifyData.verified || !verifyData.receiptToken) {
      throw new Error(verifyData.error || 'Payment verification failed.');
    }

    const verifiedIds = verifyData.productIds || items.map((p) => p.id);
    const createdOrder = await createPaidOrder({
      orderNumber: verifyData.orderNumber,
      customerName: params.customerName,
      customerEmail: params.customerEmail,
      productIds: verifiedIds,
      itemTitles: verifyData.itemTitles || items.map((p) => p.title),
      subtotalInr: verifyData.subtotalInr ?? subtotalInr,
      discountInr: verifyData.discountInr ?? discountInr,
      couponCode: verifyData.couponCode ?? (appliedCoupon?.code || ''),
      totalInr: verifyData.totalInr ?? finalTotalInr,
      paymentProvider: verifyData.paymentProvider || params.mode,
      razorpayOrderId: verifyData.razorpayOrderId || params.razorpayOrderId,
      razorpayPaymentId: verifyData.razorpayPaymentId || params.razorpayPaymentId,
      razorpaySignatureVerified: true,
    });

    const receipt: GuestReceiptRecord = {
      orderId: createdOrder.id,
      orderNumber: createdOrder.orderNumber,
      customerEmail: params.customerEmail,
      receiptToken: verifyData.receiptToken,
      productIds: verifiedIds,
    };

    const downloadableBooks = expandPurchasedBooks(verifiedIds);
    onClearBag();
    setAppliedCoupon(null);
    setCouponInput('');
    setSandboxModal(null);
    setCompletedOrder({
      order: createdOrder,
      receiptToken: verifyData.receiptToken,
      emailDeliveryStatus: verifyData.emailDeliveryStatus || 'not_configured',
      downloadableBooks,
    });
    onOrderComplete(receipt, createdOrder);
  };

  const onSubmitCheckout = async (values: CheckoutCustomerFormValues) => {
    setErrorMsg(null);
    if (items.length === 0) return;

    setProcessing(true);
    try {
      const orderRes = await fetch('/api/razorpay/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          productIds: items.map((i) => i.id),
          couponCode: appliedCoupon?.code || '',
          customerName: values.customerName,
          customerEmail: values.customerEmail,
        }),
      });

      const orderPayload = (await orderRes.json()) as {
        mode: 'razorpay' | 'razorpay_test';
        keyId: string | null;
        orderId: string;
        amount: number;
        currency: string;
        totalInr: number;
        quoteToken: string;
        sandboxPaymentId?: string;
        sandboxSignature?: string;
        error?: string;
      };

      if (!orderRes.ok) {
        throw new Error(orderPayload.error || 'Unable to start checkout.');
      }

      if (orderPayload.mode === 'razorpay' && orderPayload.keyId) {
        const scriptLoaded = await loadRazorpayScript();
        if (!scriptLoaded || !window.Razorpay) {
          throw new Error('Could not load Razorpay Checkout script.');
        }

        const rzp = new window.Razorpay({
          key: orderPayload.keyId,
          amount: orderPayload.amount,
          currency: orderPayload.currency,
          name: 'food nest.',
          description: `${items.length} Digital Cookbook Item${items.length > 1 ? 's' : ''}`,
          order_id: orderPayload.orderId,
          prefill: {
            name: values.customerName,
            email: values.customerEmail,
          },
          theme: { color: '#C86432' },
          handler: async (response: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) => {
            try {
              await finalizeVerifiedPayment({
                mode: 'razorpay',
                quoteToken: orderPayload.quoteToken,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
                customerName: values.customerName,
                customerEmail: values.customerEmail,
              });
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Payment confirmation failed.');
            } finally {
              setProcessing(false);
            }
          },
          modal: {
            ondismiss: () => setProcessing(false),
          },
        });
        rzp.open();
        return;
      }

      setSandboxModal({
        orderId: orderPayload.orderId,
        amountInr: orderPayload.totalInr,
        quoteToken: orderPayload.quoteToken,
        sandboxPaymentId: orderPayload.sandboxPaymentId || '',
        sandboxSignature: orderPayload.sandboxSignature || '',
        customerName: values.customerName,
        customerEmail: values.customerEmail,
      });
      setProcessing(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Checkout error.');
      setProcessing(false);
    }
  };

  const handleSandboxApprove = async () => {
    if (!sandboxModal) return;
    setProcessing(true);
    setErrorMsg(null);
    try {
      await finalizeVerifiedPayment({
        mode: 'razorpay_test',
        quoteToken: sandboxModal.quoteToken,
        razorpayOrderId: sandboxModal.orderId,
        razorpayPaymentId: sandboxModal.sandboxPaymentId,
        razorpaySignature: sandboxModal.sandboxSignature,
        customerName: sandboxModal.customerName,
        customerEmail: sandboxModal.customerEmail,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleDownloadBook = async (book: ProductRecord) => {
    if (!completedOrder) return;
    setDownloadingId(book.id);
    try {
      await requestSignedDownload(completedOrder.receiptToken, completedOrder.order.id, book);
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={() => {
          setCompletedOrder(null);
          onClose();
        }}
        title={completedOrder ? 'Order confirmed' : `Cart (${items.length})`}
      >
        {completedOrder ? (
          <div className="space-y-6 p-5">
            <div className="rounded-xl border border-[#CBE4D5] bg-[#F1F8F4] p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#2D6A4F]" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-[#1C1B19]">
                    Thank you, {completedOrder.order.customerName}
                  </p>
                  <p className="text-xs text-[#575550]">
                    Order <span className="font-mono font-medium">{completedOrder.order.orderNumber}</span>
                    {' · '}
                    <span className="font-mono tabular-nums">{formatInr(completedOrder.order.totalInr)}</span> paid
                  </p>
                  <p className="text-xs text-[#575550]">
                    {completedOrder.emailDeliveryStatus === 'sent'
                      ? `Download links have been sent to ${completedOrder.order.customerEmail} and unlocked below.`
                      : `Your email (${completedOrder.order.customerEmail}) is saved for product delivery, and your PDF downloads are ready below.`}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#575550]">
                Available digital downloads
              </h3>
              {completedOrder.downloadableBooks.map((book) => (
                <div
                  key={book.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E4E1DA] bg-white p-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#1C1B19]">
                      {book.title}
                    </p>
                    <p className="text-xs text-[#575550]">
                      {book.fileName} · {book.fileSizeLabel}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => handleDownloadBook(book)}
                    disabled={downloadingId === book.id}
                    className="bg-[#2D6A4F] text-white hover:bg-[#22523D]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloadingId === book.id ? 'Preparing...' : 'Download'}
                  </Button>
                </div>
              ))}
            </div>

            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                setCompletedOrder(null);
                onClose();
              }}
            >
              Continue browsing
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center space-y-4 px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F0EA] text-[#575550]">
              <ShoppingCart className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-lg font-semibold text-[#1C1B19]">Your cart is empty</p>
              <p className="text-sm text-[#575550]">
                Add an individual recipe book or bundle offer to get started.
              </p>
            </div>
            <Button variant="outline" onClick={onClose}>
              Browse books
            </Button>
          </div>
        ) : (
          <div className="flex h-full flex-col justify-between">
            <div className="divide-y divide-[#E4E1DA] px-5">
              {items.map((item) => (
                <div key={item.id} className="flex gap-3.5 py-4">
                  <div className="w-16 shrink-0">
                    <CoverArtwork
                      src={item.coverImage}
                      title={item.title}
                      accentHex={item.accentHex}
                      className="rounded-md border border-[#E4E1DA]"
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <p className="truncate text-sm font-semibold text-[#1C1B19]">
                        {item.title}
                      </p>
                      <p className="text-xs text-[#575550]">
                        {item.productType === 'bundle'
                          ? `Bundle · ${item.bundleProductIds.length} eBooks`
                          : `Digital PDF · ${item.fileSizeLabel}`}
                      </p>
                    </div>
                    <div className="flex items-center justify-between pt-2">
                      <span className="font-mono text-sm font-semibold tabular-nums text-[#1C1B19]">
                        {formatInr(item.priceInr)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        className="inline-flex min-h-[36px] items-center gap-1 text-xs text-[#7A7770] hover:text-[#DC2626] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[#E4E1DA] bg-[#F8F6F1] p-5">
              {/* Coupon Input */}
              <div className="mb-4 space-y-2">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
                    <Input
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Coupon code (e.g. WELCOME10)"
                      className="pl-9 uppercase"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleApplyCoupon}
                    disabled={applyingCoupon || !couponInput.trim()}
                  >
                    {applyingCoupon ? 'Checking...' : 'Apply'}
                  </Button>
                </div>
                {couponError ? (
                  <p className="text-xs text-[#DC2626]">{couponError}</p>
                ) : null}
                {appliedCoupon ? (
                  <div className="flex items-center justify-between text-xs text-[#2D6A4F]">
                    <span>
                      Code <strong>{appliedCoupon.code}</strong> applied ({appliedCoupon.description})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponInput('');
                      }}
                      className="underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Order Summary */}
              <div className="mb-4 space-y-1.5 border-t border-[#E4E1DA] pt-3 text-sm">
                <div className="flex items-center justify-between text-[#575550]">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatInr(subtotalInr)}</span>
                </div>
                {discountInr > 0 ? (
                  <div className="flex items-center justify-between text-[#2D6A4F]">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">-{formatInr(discountInr)}</span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between text-[#575550]">
                  <span>Digital delivery</span>
                  <span>Email &amp; instant download</span>
                </div>
                <div className="flex items-center justify-between border-t border-[#E4E1DA] pt-2 text-base font-semibold text-[#1C1B19]">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">{formatInr(finalTotalInr)}</span>
                </div>
              </div>

              <form onSubmit={handleSubmit(onSubmitCheckout)} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="checkout-name">Full name</Label>
                  <Input
                    id="checkout-name"
                    placeholder="Your name"
                    {...register('customerName')}
                  />
                  {errors.customerName ? (
                    <p className="text-xs text-[#DC2626]">{errors.customerName.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="checkout-email">Email address for PDF delivery</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A7770]" />
                    <Input
                      id="checkout-email"
                      type="email"
                      placeholder="you@example.com"
                      className="pl-9"
                      {...register('customerEmail')}
                    />
                  </div>
                  <p className="text-[11px] text-[#7A7770]">
                    No account needed. We use this email to deliver your digital cookbook PDFs.
                  </p>
                  {errors.customerEmail ? (
                    <p className="text-xs text-[#DC2626]">{errors.customerEmail.message}</p>
                  ) : null}
                </div>

                {errorMsg ? (
                  <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    {errorMsg}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  disabled={processing}
                  variant="accent"
                  size="lg"
                  className="w-full"
                >
                  <Lock className="h-4 w-4" />
                  {processing
                    ? 'Preparing checkout...'
                    : `Pay ${formatInr(finalTotalInr)} with Razorpay`}
                </Button>
              </form>
            </div>
          </div>
        )}
      </Sheet>

      <Dialog
        open={Boolean(sandboxModal)}
        onClose={() => setSandboxModal(null)}
        title="Razorpay Checkout (Test Mode)"
        maxWidthClass="max-w-md"
      >
        {sandboxModal ? (
          <div className="space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-[#E4E1DA] pb-4">
              <div>
                <p className="text-xs font-medium text-[#575550]">food nest.</p>
                <p className="font-mono text-xs text-[#8A8780]">{sandboxModal.orderId}</p>
              </div>
              <span className="font-mono text-xl font-semibold tabular-nums text-[#1C1B19]">
                {formatInr(sandboxModal.amountInr)}
              </span>
            </div>

            <div className="space-y-2 rounded-lg border border-[#E4E1DA] bg-[#F8F6F1] p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-[#1C1B19]">
                <CreditCard className="h-4 w-4 text-[#C86432]" />
                <span>Razorpay Test Payment</span>
              </div>
              <p className="text-xs leading-relaxed text-[#575550]">
                Delivering to {sandboxModal.customerName} ({sandboxModal.customerEmail}). Prices and discounts are verified on the server.
              </p>
            </div>

            {errorMsg ? (
              <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                {errorMsg}
              </p>
            ) : null}

            <div className="flex gap-3">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setSandboxModal(null)}
                disabled={processing}
              >
                Cancel
              </Button>
              <Button
                variant="accent"
                className="flex-1"
                onClick={handleSandboxApprove}
                disabled={processing}
              >
                {processing ? 'Verifying...' : 'Complete payment'}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
