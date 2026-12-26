# Food Nest (`food nest.`)

Digital cookbook storefront built with React, Vite, Express, and Firebase Firestore/Auth, with Razorpay checkout, guest email collection, discount coupons, and instant verified on-site PDF downloads.

## Key Features

- **Public Storefront**: Homepage, searchable/filterable catalog (`/shop`), bundle offers (`/bundles`), product detail pages (`/products/:slug`), and a persistent shopping cart drawer (`CartCheckoutDrawer`).
- **Guest Razorpay Checkout**: Customers enter their name and email (saved to Firestore orders for future communication—no customer account required and no emails are sent right now). Supports live Razorpay checkout when keys are configured, or an HMAC-verified `razorpay_test` sandbox mode when keys are unset.
- **Purchase Success & Automatic Download**: After server-side Razorpay signature verification, buyers are redirected to `/purchase-success`, where their ebook PDF download starts automatically and a **Download Your Ebook** button remains available. Downloads require a server-signed `receiptToken` issued only after verified payment.
- **Coupons & Bundle Protection**: Server-side coupon validation (`WELCOME10`, `BUNDLE100`, plus admin CRUD in Store Manager) and duplicate bundle/eBook overlap prevention.
- **Automatic Multi-Currency**: Detects visitor country via IP geolocation, fetches cached live INR-base exchange rates (`INR`, `USD`, `GBP`, `EUR`, `AED`, `CAD`, `AUD`, `SGD`), applies retail rounding, remembers the header currency selection in `localStorage`, and verifies final checkout currency and amount on the server (falling back honestly to `INR` if a foreign currency is not enabled on the merchant's Razorpay account).
- **Private Store Manager (`/studio/*`)**: Google-authenticated admin dashboard (`blazespectermsc@gmail.com`) for managing products, PDF uploads, bundles, categories, orders, customers, analytics, download logs, store announcements, and discount coupons.

## Environment Variables

See `.env.example`:

- `PORT`: Server port (default `3000`).
- `APP_URL`: Public canonical base URL.
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`: Optional live/test Razorpay credentials. When omitted, `razorpay_test` sandbox verification mode runs automatically.
- `RAZORPAY_ENABLED_CURRENCIES`: Optional comma-separated list of currencies enabled on your Razorpay merchant account (e.g. `INR,USD,GBP,EUR`). When omitted, the server probes Razorpay honestly and falls back to `INR` if rejected.
- `RESEND_API_KEY` / `EMAIL_FROM`: Optional and currently unused (no confirmation emails or download link emails are sent).

## Development & Build

```bash
npm install
npm run dev
npm run build
npm start
```

## Security Notes

- Uploaded PDF files are saved in `storage/private-pdfs/` outside the static web root and delivered only via expiring HMAC-signed tokens generated from verified payment receipts.
- Always review `firestore.rules` before sharing your app publicly.
