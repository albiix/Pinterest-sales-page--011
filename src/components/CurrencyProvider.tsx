import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  convertInrToRetailMajor,
  formatMajorPrice,
  formatMinorPrice,
  isSupportedCurrency,
  majorToMinorUnits,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
  type CurrencyMeta,
} from '../lib/currency.ts';

const CURRENCY_STORAGE_KEY = 'food_nest_currency_v1';

interface CurrencyApiResponse {
  detectedCountry: string | null;
  detectedCurrency: CurrencyCode;
  rates: Partial<Record<CurrencyCode, number>>;
  ratesSource: 'live' | 'fallback';
  supportedCheckoutCurrencies: CurrencyCode[];
  explicitCurrencyRestrictions: boolean;
}

interface CurrencyContextValue {
  currency: CurrencyCode;
  detectedCountry: string | null;
  rates: Partial<Record<CurrencyCode, number>>;
  ratesSource: 'live' | 'fallback';
  availableCurrencies: CurrencyMeta[];
  supportedCheckoutCurrencies: CurrencyCode[];
  explicitCurrencyRestrictions: boolean;
  ready: boolean;
  setCurrency: (next: CurrencyCode) => void;
  markCheckoutCurrencyUnsupported: (code: CurrencyCode) => void;
  getRate: (code?: CurrencyCode) => number | undefined;
  convertInr: (priceInr: number, overrideCurrency?: CurrencyCode) => number;
  convertInrToMinor: (priceInr: number, overrideCurrency?: CurrencyCode) => number;
  formatFromInr: (priceInr: number, overrideCurrency?: CurrencyCode) => string;
  formatMinor: (minorAmount: number, overrideCurrency?: CurrencyCode) => string;
  isCheckoutCurrencyAllowed: (code?: CurrencyCode) => boolean;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [savedPref] = useState<CurrencyCode | null>(() => {
    try {
      const raw = localStorage.getItem(CURRENCY_STORAGE_KEY);
      return isSupportedCurrency(raw) ? raw : null;
    } catch {
      return null;
    }
  });

  const [currency, setCurrencyState] = useState<CurrencyCode>(savedPref || 'INR');
  const [detectedCountry, setDetectedCountry] = useState<string | null>(null);
  const [rates, setRates] = useState<Partial<Record<CurrencyCode, number>>>({ INR: 1 });
  const [ratesSource, setRatesSource] = useState<'live' | 'fallback'>('fallback');
  const [supportedCheckoutCurrencies, setSupportedCheckoutCurrencies] = useState<CurrencyCode[]>([
    'INR',
  ]);
  const [explicitCurrencyRestrictions, setExplicitCurrencyRestrictions] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/currency/context')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: CurrencyApiResponse | null) => {
        if (!active || !data) return;
        const nextRates: Partial<Record<CurrencyCode, number>> = { INR: 1, ...(data.rates || {}) };
        setRates(nextRates);
        setRatesSource(data.ratesSource === 'live' ? 'live' : 'fallback');
        setDetectedCountry(data.detectedCountry || null);
        setSupportedCheckoutCurrencies(
          Array.isArray(data.supportedCheckoutCurrencies) && data.supportedCheckoutCurrencies.length > 0
            ? data.supportedCheckoutCurrencies
            : ['INR']
        );
        setExplicitCurrencyRestrictions(Boolean(data.explicitCurrencyRestrictions));

        if (savedPref) {
          // Only honor saved foreign currency if live rate is available; otherwise fall back to INR
          if (savedPref !== 'INR' && !(nextRates[savedPref] && nextRates[savedPref]! > 0)) {
            setCurrencyState('INR');
          } else {
            setCurrencyState(savedPref);
          }
        } else if (
          data.detectedCurrency &&
          isSupportedCurrency(data.detectedCurrency) &&
          (data.detectedCurrency === 'INR' || Boolean(nextRates[data.detectedCurrency]))
        ) {
          setCurrencyState(data.detectedCurrency);
        } else {
          setCurrencyState('INR');
        }
      })
      .catch(() => {
        if (!active) return;
        setCurrencyState('INR');
      })
      .finally(() => {
        if (active) setReady(true);
      });

    return () => {
      active = false;
    };
  }, [savedPref]);

  const setCurrency = useCallback(
    (next: CurrencyCode) => {
      const target = next !== 'INR' && !(rates[next] && rates[next]! > 0) ? 'INR' : next;
      setCurrencyState(target);
      try {
        localStorage.setItem(CURRENCY_STORAGE_KEY, target);
      } catch {
        // Ignore storage errors
      }
    },
    [rates]
  );

  const markCheckoutCurrencyUnsupported = useCallback((code: CurrencyCode) => {
    setSupportedCheckoutCurrencies((prev) => prev.filter((c) => c !== code));
  }, []);

  const availableCurrencies = useMemo(
    () =>
      SUPPORTED_CURRENCIES.filter(
        (c) => c.code === 'INR' || Boolean(rates[c.code] && rates[c.code]! > 0)
      ),
    [rates]
  );

  const effectiveCurrency: CurrencyCode =
    currency !== 'INR' && !(rates[currency] && rates[currency]! > 0) ? 'INR' : currency;

  const getRate = useCallback(
    (code?: CurrencyCode) => {
      const target = code || effectiveCurrency;
      if (target === 'INR') return 1;
      return rates[target];
    },
    [effectiveCurrency, rates]
  );

  const convertInr = useCallback(
    (priceInr: number, overrideCurrency?: CurrencyCode) => {
      const target = overrideCurrency || effectiveCurrency;
      return convertInrToRetailMajor(priceInr, target, getRate(target));
    },
    [effectiveCurrency, getRate]
  );

  const convertInrToMinor = useCallback(
    (priceInr: number, overrideCurrency?: CurrencyCode) => {
      return majorToMinorUnits(convertInr(priceInr, overrideCurrency));
    },
    [convertInr]
  );

  const formatFromInr = useCallback(
    (priceInr: number, overrideCurrency?: CurrencyCode) => {
      const target = overrideCurrency || effectiveCurrency;
      const actualTarget =
        target !== 'INR' && !(rates[target] && rates[target]! > 0) ? 'INR' : target;
      const major = convertInrToRetailMajor(priceInr, actualTarget, getRate(actualTarget));
      return formatMajorPrice(major, actualTarget);
    },
    [effectiveCurrency, rates, getRate]
  );

  const formatMinor = useCallback(
    (minorAmount: number, overrideCurrency?: CurrencyCode) => {
      const target = overrideCurrency || effectiveCurrency;
      return formatMinorPrice(minorAmount, target);
    },
    [effectiveCurrency]
  );

  const isCheckoutCurrencyAllowed = useCallback(
    (code?: CurrencyCode) => {
      const target = code || effectiveCurrency;
      return supportedCheckoutCurrencies.includes(target);
    },
    [effectiveCurrency, supportedCheckoutCurrencies]
  );

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency: effectiveCurrency,
      detectedCountry,
      rates,
      ratesSource,
      availableCurrencies,
      supportedCheckoutCurrencies,
      explicitCurrencyRestrictions,
      ready,
      setCurrency,
      markCheckoutCurrencyUnsupported,
      getRate,
      convertInr,
      convertInrToMinor,
      formatFromInr,
      formatMinor,
      isCheckoutCurrencyAllowed,
    }),
    [
      effectiveCurrency,
      detectedCountry,
      rates,
      ratesSource,
      availableCurrencies,
      supportedCheckoutCurrencies,
      explicitCurrencyRestrictions,
      ready,
      setCurrency,
      markCheckoutCurrencyUnsupported,
      getRate,
      convertInr,
      convertInrToMinor,
      formatFromInr,
      formatMinor,
      isCheckoutCurrencyAllowed,
    ]
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return ctx;
}
