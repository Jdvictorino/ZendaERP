// @vitest-environment node
// GET /api/warehouses: el token del QR de entrada solo sale para admin y gerente.
import { vi } from 'vitest';

const tx = {
  branch: { findMany: vi.fn(async () => [{ id: 'b1', name: 'Centro', staffQrToken: 'tok' }]), count: vi.fn(async () => 1) },
  warehouse: { findMany: vi.fn(async () => []) },
};
const db = { $transaction: vi.fn(async (fn) => fn(tx)) };
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({ ensureWarehouses: vi.fn(), resolveWarehouseOrNull: vi.fn(async () => null) }));

const { default: router } = await import('../backend/src/routes/warehouses.js');
const get = async (user) => {
  const res = { json: (b) => { res.body = b; } };
  await router.stack.find((l) => l.route?.path === '/' && l.route.methods.get).route.stack.at(-1).handle({ companyId: 'c1', user }, res, (e) => { throw e; });
  return res.body;
};

describe('GET /warehouses y staffQrToken', () => {
  it('lo ve el admin y el gerente', async () => {
    expect((await get({ id: 'a', role: 'admin' })).branches[0].staffQrToken).toBe('tok');
    expect((await get({ id: 'm', role: 'manager' })).branches[0].staffQrToken).toBe('tok');
  });
  it('los demás roles no lo reciben', async () => {
    for (const role of ['supervisor', 'cashier', 'barber']) expect('staffQrToken' in (await get({ id: 'x', role })).branches[0]).toBe(false);
  });
});
