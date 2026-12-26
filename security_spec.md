# Food Nest Security Specification

## Identity & Access Control
- **Public storefront**: Browse categories, published products, bundle offers, and active coupons without customer login.
- **Guest checkout**: Collects customer name and email at checkout; payment verification issues an HMAC-signed receipt token for PDF downloads and emails links when `RESEND_API_KEY` is configured.
- **Administrator (`/studio/*`)**: Requires verified Google sign-in matching `blazespectermsc@gmail.com` or an entry in `/admins/{uid}`.

## Data Protection Rules
- `/categories`, `/products`, `/bundle_items`, and `/store_settings`: Public read for published catalog items; strict schema-validated admin writes. Product creation validates category existence with `existsAfter()`.
- `/coupons`: Public read for active coupons; validated server-side before order creation; admin-only writes.
- `/orders` and `/downloads`: Only administrators can read or list customer PII and download logs; guest order creation requires validated schema fields, `status == 'paid'`, `razorpaySignatureVerified == true`, and server timestamps.
- Private PDF uploads stay inside `storage/private-pdfs/` (gitignored outside the public web root) and are streamed exclusively via short-lived HMAC-signed download tokens.
