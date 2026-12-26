export type CurrencyCode =
  | 'INR'
  | 'USD'
  | 'GBP'
  | 'EUR'
  | 'AED'
  | 'CAD'
  | 'AUD'
  | 'SGD';

export interface CurrencyMeta {
  code: CurrencyCode;
  label: string;
  symbol: string;
  locale: string;
  decimals: 0 | 2;
  subunits: 100;
}

export const SUPPORTED_CURRENCIES: CurrencyMeta[] = [
  { code: 'INR', label: 'INR ₹', symbol: '₹', locale: 'en-IN', decimals: 0, subunits: 100 },
  { code: 'USD', label: 'USD $', symbol: '$', locale: 'en-US', decimals: 2, subunits: 100 },
  { code: 'GBP', label: 'GBP £', symbol: '£', locale: 'en-GB', decimals: 2, subunits: 100 },
  { code: 'EUR', label: 'EUR €', symbol: '€', locale: 'en-IE', decimals: 2, subunits: 100 },
  { code: 'AED', label: 'AED', symbol: 'AED ', locale: 'en-AE', decimals: 0, subunits: 100 },
  { code: 'CAD', label: 'CAD $', symbol: 'CA$', locale: 'en-CA', decimals: 2, subunits: 100 },
  { code: 'AUD', label: 'AUD $', symbol: 'A$', locale: 'en-AU', decimals: 2, subunits: 100 },
  { code: 'SGD', label: 'SGD $', symbol: 'S$', locale: 'en-SG', decimals: 2, subunits: 100 },
];

export const CURRENCY_META_MAP: Record<CurrencyCode, CurrencyMeta> = SUPPORTED_CURRENCIES.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<CurrencyCode, CurrencyMeta>
);

export const SUPPORTED_CURRENCY_CODES: CurrencyCode[] = SUPPORTED_CURRENCIES.map((c) => c.code);

export function isSupportedCurrency(value: string | undefined | null): value is CurrencyCode {
  if (!value) return false;
  return (SUPPORTED_CURRENCY_CODES as string[]).includes(value.toUpperCase());
}

export function normalizeCurrencyCode(value: string | undefined | null): CurrencyCode {
  const upper = (value || '').trim().toUpperCase();
  return isSupportedCurrency(upper) ? upper : 'INR';
}

const EUROZONE_COUNTRIES = new Set([
  'AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK',
]);

export function mapCountryToCurrency(countryCode: string | undefined | null): CurrencyCode {
  const cc = (countryCode || '').trim().toUpperCase();
  if (!cc || cc === 'IN') return 'INR';
  if (cc === 'US') return 'USD';
  if (cc === 'GB' || cc === 'UK') return 'GBP';
  if (cc === 'AE') return 'AED';
  if (cc === 'CA') return 'CAD';
  if (cc === 'AU' || cc === 'NZ') return 'AUD';
  if (cc === 'SG') return 'SGD';
  if (EUROZONE_COUNTRIES.has(cc)) return 'EUR';
  return 'INR';
}

/**
 * Converts a base INR price into an attractive retail price in the target currency
 * using the live exchange rate (units of target currency per 1 INR).
 * Used identically on both frontend display and backend Razorpay order calculation.
 */
export function convertInrToRetailMajor(
  priceInr: number,
  currency: CurrencyCode,
  rate: number | undefined
): number {
  if (!Number.isFinite(priceInr) || priceInr <= 0) return 0;
  if (currency === 'INR' || !rate || !Number.isFinite(rate) || rate <= 0) {
    return Math.round(priceInr);
  }

  const raw = priceInr * rate;
  if (currency === 'AED') {
    return Math.max(1, Math.ceil(raw));
  }

  // Attractive .99 retail pricing for USD, GBP, EUR, CAD, AUD, SGD
  const rounded = raw < 100
    ? Math.max(0.99, Math.floor(raw) + 0.99)
    : Math.floor(raw / 5) * 5 + 4.99;

  return Number(rounded.toFixed(2));
}

export function majorToMinorUnits(majorAmount: number): number {
  if (!Number.isFinite(majorAmount) || majorAmount <= 0) return 0;
  return Math.round(majorAmount * 100);
}

export function minorToMajorUnits(minorAmount: number): number {
  if (!Number.isFinite(minorAmount) || minorAmount <= 0) return 0;
  return minorAmount / 100;
}

export function formatMajorPrice(majorAmount: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META_MAP[currency] || CURRENCY_META_MAP.INR;
  const fractionDigits = currency === 'INR' || currency === 'AED'
    ? 0
    : majorAmount % 1 === 0 && majorAmount === 0
      ? 0
      : 2;
  return new Intl.NumberFormat(meta.locale, {
    style: 'currency',
    currency: meta.code,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(majorAmount);
}

export function formatMinorPrice(minorAmount: number, currency: CurrencyCode): string {
  return formatMajorPrice(minorToMajorUnits(minorAmount), currency);
}

export function computeCartMinorTotals(params: {
  itemPricesInr: number[];
  currency: CurrencyCode;
  rate: number | undefined;
  coupon?: { discountType: 'percent' | 'fixed'; discountValue: number } | null;
}): {
  itemMajors: number[];
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
} {
  const { itemPricesInr, currency, rate, coupon } = params;
  const effectiveCurrency = currency !== 'INR' && (!rate || rate <= 0) ? 'INR' : currency;
  const itemMajors = itemPricesInr.map((p) =>
    convertInrToRetailMajor(p, effectiveCurrency, rate)
  );
  const subtotalMinor = itemMajors.reduce((sum, m) => sum + majorToMinorUnits(m), 0);

  let discountMinor = 0;
  if (coupon) {
    if (coupon.discountType === 'percent') {
      discountMinor = effectiveCurrency === 'INR'
        ? Math.round((subtotalMinor / 100) * (coupon.discountValue / 100)) * 100
        : Math.round((subtotalMinor * coupon.discountValue) / 100);
    } else if (effectiveCurrency === 'INR') {
      discountMinor = majorToMinorUnits(coupon.discountValue);
    } else if (rate && rate > 0) {
      discountMinor = Math.round(coupon.discountValue * rate * 100);
    }
    discountMinor = Math.max(0, Math.min(subtotalMinor, discountMinor));
  }

  return {
    itemMajors,
    subtotalMinor,
    discountMinor,
    totalMinor: Math.max(0, subtotalMinor - discountMinor),
  };
}
