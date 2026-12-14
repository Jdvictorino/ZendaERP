// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    diningTable: { findFirst: vi.fn() },
    product: { findMany: vi.fn() },
    diningTab: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    diningTicket: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
}));
vi.mock('../backend/src/db.js', () => ({ default: { ...db, $transaction: (fn) => fn(db) } }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (req, res, next) => next(), authorize: () => (req, res, next) => next() }));
import router from '../backend/src/routes/restaurant.js';

const productId = '2c1abba1-bf27-4748-a630-10c693a4f868';
const requestId = '0c1abba1-bf27-4748-a630-10c693a4f868';
const tabId = '1c1abba1-bf27-4748-a630-10c693a4f868';
const params = { id: 'table' };

async function call(path, body) {
    const route = router.stack.find(({ route }) => route?.path === path).route;
    const req = { params, body, companyId: 'company', user: { role: 'cashier', branchId: 'branch' } };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    await route.stack.at(-1).handle(req, res, next);
    return { res, next };
}

beforeEach(() => {
    vi.clearAllMocks();
    db.diningTable.findFirst.mockResolvedValue({ id: 'table', name: 'Mesa 1' });
    db.diningTab.findFirst.mockResolvedValue({ id: tabId });
    db.diningTicket.findFirst.mockResolvedValue(null);
    db.product.findMany.mockResolvedValue([{ id: productId, name: 'Pizza', salePrice: 100, variants: [], packagings: [] }]);
    db.diningTicket.create.mockImplementation(async ({ data }) => data);
    db.diningTicket.updateMany.mockResolvedValue({ count: 1 });
});

it('envía la comanda a la cuenta de la sucursal y reutiliza el mismo id al reintentar', async () => {
    const order = { requestId, tabId, items: [{ productId, quantity: 2 }] };
    const first = await call('/tables/:id/tickets', order);
    expect(first.next).not.toHaveBeenCalled();
    expect(first.res.json).toHaveBeenCalledWith(expect.objectContaining({ id: requestId, tabId, tableName: 'Mesa 1' }));
    db.diningTicket.findFirst.mockResolvedValue({ id: requestId, tabId });
    const retry = await call('/tables/:id/tickets', order);
    expect(retry.next).not.toHaveBeenCalled();
    expect(db.diningTicket.create).toHaveBeenCalledOnce();
    expect(db.diningTable.findFirst).toHaveBeenCalledWith({ where: { id: 'table', companyId: 'company', branchId: 'branch' } });
});

it('si caja ya cerró la cuenta, cocina no recibe una comanda vieja en una cuenta nueva', async () => {
    db.diningTab.findFirst.mockResolvedValue(null);
    const { next } = await call('/tables/:id/tickets', { requestId, tabId, items: [{ productId, quantity: 1 }] });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(db.diningTab.create).not.toHaveBeenCalled();
    expect(db.diningTicket.create).not.toHaveBeenCalled();
});

it('cocina puede iniciar una comanda pendiente y no puede saltar de pendiente a lista', async () => {
    db.diningTicket.findFirst.mockResolvedValue({ id: 'ticket', status: 'pending' });
    const invalid = await call('/kitchen/:id', { status: 'ready' });
    expect(invalid.next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    const valid = await call('/kitchen/:id', { status: 'preparing' });
    expect(valid.next).not.toHaveBeenCalled();
    expect(db.diningTicket.updateMany).toHaveBeenCalledOnce();
});
