// @vitest-environment node
// POST /invoices con un kit y un producto con lotes: cada línea guarda sus `lots`.
import { vi } from 'vitest';

const KIT = '11111111-1111-4111-8111-111111111111';
const COMP = '22222222-2222-4222-8222-222222222222';
const LOTP = '33333333-3333-4333-8333-333333333333';
const prod = (id, extra = {}) => ({ id, name: id, status: 'active', isKit: false, variants: [], packagings: [], kitComponents: [], price: 100, taxRate: 18, ...extra });
const products = [
  prod(KIT, { isKit: true, kitComponents: [{ componentId: COMP, quantity: 2, component: { name: 'Pan', status: 'active' } }] }),
  prod(COMP), prod(LOTP),
];
const created = [];
const tx = {
  $queryRaw: vi.fn(async () => []),
  internalNumberSeries: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
  invoice: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }) => { created.push(data); return { id: 'inv', orderNumber: 'ORD-000001', total: 0, items: [] }; }) },
  branch: { findFirst: vi.fn(async () => ({ id: 'b' })) },
  inventoryLog: { create: vi.fn() },
};
const db = {
  company: { findUnique: vi.fn(async () => ({ settings: {} })) },
  product: { findMany: vi.fn(async () => products) },
  $transaction: (fn) => fn(tx),
};
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: [] }));
vi.mock('../backend/src/services/ownership.js', () => ({ assertSameCompany: vi.fn() }));
vi.mock('../backend/src/services/saleCost.js', () => ({ readLineCost: vi.fn(async () => 1) }));
vi.mock('../backend/src/services/branchScope.js', () => ({ branchScope: vi.fn(async () => null), denyLimited: () => (q, s, n) => n(), scopeWhere: () => ({}) }));
const takeSvc = vi.fn(async (_tx, { productId, quantity }) => productId === LOTP ? [{ lotId: 'L1', quantity: 2 }, { lotId: 'L2', quantity: quantity - 2 }] : productId === COMP ? [{ lotId: null, quantity: 2 }, { lotId: 'L9', quantity: quantity - 2 }] : [{ lotId: null, quantity }]);
vi.mock('../backend/src/services/warehouseStock.js', () => ({ takeStock: takeSvc, addStock: vi.fn(), resolveWarehouse: async () => ({ id: 'w', branchId: 'b' }), defaultWarehouse: async () => ({ id: 'w' }) }));

const { default: router } = await import('../backend/src/routes/invoices.js');
const handler = router.stack.find((l) => l.route?.path === '/' && l.route.methods.post).route.stack.at(-1).handle;

it('guarda lots en la línea del kit (por componente y lote) y en la del producto con lotes', async () => {
  const item = (productId, quantity) => ({ productId, productName: productId, quantity, unitPrice: 100, taxRate: 18 });
  const res = { status: () => res, json: (b) => { res.body = b; } };
  await handler({ body: { items: [item(KIT, 2), item(LOTP, 5)] }, companyId: 'c', user: { id: 'u', role: 'admin' } }, res, (e) => { throw e; });
  const [kitLine, lotLine] = created[0].items.create;
  expect(kitLine.lots).toEqual([{ productId: COMP, variantId: null, lotId: null, quantity: 2 }, { productId: COMP, variantId: null, lotId: 'L9', quantity: 2 }]);
  expect(lotLine.lots).toEqual([{ productId: LOTP, variantId: null, lotId: 'L1', quantity: 2 }, { productId: LOTP, variantId: null, lotId: 'L2', quantity: 3 }]);
});
