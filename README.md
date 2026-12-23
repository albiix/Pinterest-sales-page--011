# food nest.

**Recipes, guides & collections.**

Food Nest is a mobile-first digital eCommerce storefront where customers browse individual recipe eBooks and multi-book bundles, apply coupon codes, pay via Razorpay Checkout, and download PDF files through expiring signed links.

## Storefront Routes

- `/` — Storefront home (hero, shop by category, popular books, bundle offers, recently added)
- `/shop` — Filterable catalog (individual books, bundles, categories, price range, search, sort, pagination)
- `/bundles` — Curated bundle offers
- `/products/:slug` — Product detail page with Open Graph / JSON-LD metadata, preview gallery, bundle breakdown, and mobile sticky purchase bar

## Private Store Management Routes

Accessible via the footer link (`Store management`) and gated behind Google Authentication (`email_verified == true` + admin authorization):

- `/studio/login`
- `/studio/dashboard`
- `/studio/products`
- `/studio/products/new`
- `/studio/products/:id/edit`
- `/studio/bundles`
- `/studio/categories`
- `/studio/orders`
- `/studio/customers`
- `/studio/analytics`
- `/studio/settings`

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide React, React Hook Form, Zod
- **Backend**: Express (`server.ts`) handling server-side subtotal/coupon recalculation, Razorpay order creation & HMAC verification, optional Resend email delivery, private PDF upload storage (`storage/private-pdfs/`), PDFKit fallback generation, and expiring signed download URLs
- **Database & Auth**: Firebase Firestore (`categories`, `products`, `bundle_items`, `coupons`, `orders`, `downloads`, `store_settings`) + Google Auth for `/studio/*` admins with hardened rules in `firestore.rules`

## Environment Variables

Configure optional live Razorpay credentials and transactional email delivery in `.env` or Settings -> Secrets:

```env
APP_URL="https://your-app-url"
RAZORPAY_KEY_ID="rzp_test_..."
RAZORPAY_KEY_SECRET="..."
RESEND_API_KEY="re_..."
EMAIL_FROM="food nest. <orders@yourdomain.com>"
```

When omitted, checkout uses built-in Razorpay test mode with server-side HMAC signature verification.
