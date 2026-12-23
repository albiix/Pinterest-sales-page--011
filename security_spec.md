# Food Nest Security Specification

## 1. Data Invariants
1. Categories and published Products are readable by storefront visitors, while unpublished draft Products are readable only by verified admins.
2. Category and Product mutations (create, update, delete) are restricted strictly to verified admins (`email_verified == true` and bootstrapped admin email or `/admins/{uid}`).
3. Admin roles (`/admins/{userId}`) and Store Settings (`/store_settings/{settingId}`) mutations are restricted strictly to verified admins.
4. Orders (`/orders/{orderId}`) are created for verified guest checkouts (`userId == 'guest'`, `razorpaySignatureVerified == true`, `currency == 'INR'`, server timestamps `request.time`). Orders are immutable after creation; only admins can read, list, or update order status (`paid` -> `refunded`).
5. Order and DownloadLog reads/list queries are gated strictly to `isAdmin()` so customer email/name PII is never publicly readable.
6. Document IDs across all collections must satisfy `^[a-zA-Z0-9_-]+$` and length `<= 128`.

## 2. Adversarial "Dirty Dozen" Payloads Blocked by Rules
1. Unauthenticated user attempting to write a new product to `/products/malicious`.
2. Signed-in non-admin customer attempting to delete a category at `/categories/artisan-baking`.
3. Signed-in user with `email_verified: false` spoofing the admin email to create `/products/spoofed`.
4. Customer sending a "shadow field" `isAdmin: true` in `/users/{uid}` profile creation.
5. Customer attempting to read another customer's PII at `/users/other-uid`.
6. Customer attempting a blanket `list` on `/users` or `/orders` without filtering to `userId == request.auth.uid`.
7. Customer creating an order at `/orders/ord1` with `userId: 'victim-uid'` (identity spoofing).
8. Customer creating an order with `productIds` containing 50 items (`> 20` array bound) or empty `productIds`.
9. Customer updating their own `/orders/{orderId}` to change `totalInr` or `status` after purchase.
10. Attacker injecting a 2KB oversized string into a path variable ID (`/orders/<2048 chars>`).
11. Attacker forging `createdAt` with a past client timestamp instead of `request.time`.
12. Customer attempting to read an unpublished draft cookbook (`published: false`) via `get` or `list`.
