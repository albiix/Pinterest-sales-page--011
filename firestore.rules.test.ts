/**
 * Food Nest Firestore Security Rules Test Suite
 * Verifies the "Dirty Dozen" adversarial payloads defined in security_spec.md.
 * Run with @firebase/rules-unit-testing against the Firestore Emulator when configured.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  description: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Product Write',
    collection: 'products',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Anonymous actor attempts to create /products/malicious without auth.',
  },
  {
    id: 2,
    name: 'Customer Category Delete',
    collection: 'categories',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
    description: 'Non-admin authenticated user attempts to delete /categories/artisan-baking.',
  },
  {
    id: 3,
    name: 'Unverified Email Admin Spoof',
    collection: 'products',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'User with admin email token but email_verified=false tries to publish product.',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on Profile',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Customer includes extra field isAdmin=true during /users/{uid} creation.',
  },
  {
    id: 5,
    name: 'Cross-Customer PII Read',
    collection: 'users',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Signed-in user A attempts to read /users/user-b profile PII.',
  },
  {
    id: 6,
    name: 'Blanket Customer List Scrape',
    collection: 'orders',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    description: 'Non-admin executes unfiltered collection(db, "orders") list query.',
  },
  {
    id: 7,
    name: 'Order Identity Spoofing',
    collection: 'orders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'User A attempts to create an order with userId set to User B.',
  },
  {
    id: 8,
    name: 'Unbounded Array Exhaustion',
    collection: 'orders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Customer submits order with 50 productIds (> 20 max limit).',
  },
  {
    id: 9,
    name: 'Post-Purchase Price Tampering',
    collection: 'orders',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Customer attempts to update totalInr or status on existing order.',
  },
  {
    id: 10,
    name: 'Path Variable ID Poisoning',
    collection: 'orders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Attacker supplies 2KB junk string as document ID.',
  },
  {
    id: 11,
    name: 'Client Timestamp Forgery',
    collection: 'orders',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Attacker sets createdAt to arbitrary past timestamp instead of request.time.',
  },
  {
    id: 12,
    name: 'Draft Cookbook Leak',
    collection: 'products',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Non-admin queries unpublished draft cookbook (published=false).',
  },
];
