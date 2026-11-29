// @vitest-environment node
// Cierre de caja con sucursales: el efectivo esperado sale de los cobros del turno (shiftId), sin importar la
// sucursal de la factura. Solo la lista de facturas que muestra /closings va por la sucursal del turno.
import { vi } from 'vitest';

const OPEN = new Date('2026-11-29T12:00:00Z');
const INVOICES = [
  { id: 'i1', branchId: 'b1', status: 'Pagado', total: 100, date: new Date('2026-11-29T13:00:00Z'), payments: [{ shiftId: 's1', efectivo: 100 }] },
  { id: 'i2', branchId: 'b2', status: 'Pagado', total: 50, date: new Date('2026-11-29T13:30:00Z'), payments: [{ shiftId: 's1', efectivo: 50 }] },
];
const shift = { id: 's1', companyId: 'c1', branchId: 'b1', status: 'open', openingAmount: 20, openedAt: OPEN, notes: null };
const db = {
  invoice: { findMany: vi.fn(async ({ where }) => INVOICES.filter((i) => !where.branchId || i.branchId === where.branchId)) },
  cashShift: {
    findFirst: vi.fn(async () => shift),
    findMany: vi.fn(async () => [{ ...shift, status: 'closed', closedAt: new Date('2026-11-29T18:00:00Z'), movements: [], user: null }]),
    update: vi.fn(async ({ data }) => data),
  },
  cashMovement: { findMany: vi.fn(async () => []) },
  company: { findUnique: vi.fn(async () => ({ settings: {} })) },
};
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/services/approvals.js', () => ({ requireApproval: vi.fn(async () => null) }));

const { default: router } = await import('../backend/src/routes/shifts.js');
const handler = (method, path) => router.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;

async function run(method, path, req) {
  const res = { json: (b) => { res.body = b; return res; }, status: (c) => { res.code = c; return res; } };
  await handler(method, path)({ query: {}, body: {}, params: { id: 's1' }, companyId: 'c1', user: { role: 'manager', branchId: 'b1' }, ...req }, res, (e) => { throw e; });
  return res;
}

describe('cierre de caja con sucursales', () => {
  it('el esperado cuenta los cobros del turno hechos sobre facturas de otra sucursal', async () => {
    const res = await run('post', '/:id/close', { body: { closingAmount: 170 } });
    expect(res.body.expectedAmount).toBe(170);
    expect(res.body.difference).toBe(0);
    expect(db.invoice.findMany.mock.calls.at(-1)[0].where).not.toHaveProperty('branchId');
  });

  it('/closings: totales de toda la empresa, lista de facturas solo de la sucursal del turno', async () => {
    const res = await run('get', '/closings', { user: { role: 'admin', branchId: null } });
    const [c] = res.body.data;
    expect(c.totals.totalEfectivo).toBe(150);
    expect(c.invoices.map((i) => i.id)).toEqual(['i1']);
  });
});
