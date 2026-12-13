// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const { db, takeStock, takeNumber, warehouse, product } = vi.hoisted(() => ({
    product: { id: 'abcdef01-1234-4234-8234-abcdef010234', salePrice: 100, isTaxable: true, taxRate: 18 },
    warehouse: { id: 'w', branchId: 'b' },
    takeStock: vi.fn().mockResolvedValue([]),
    takeNumber: vi.fn().mockImplementation((tx, company, type) => type === 'quotes' ? 'COT-1' : 'ORD-1'),
    db: {
        company: { findUnique: vi.fn().mockResolvedValue({ settings: {} }) },
        $queryRaw: vi.fn(),
        product: { findMany: vi.fn(), findFirst: vi.fn().mockResolvedValue({ costPrice: 10 }) },
        user: { findFirst: vi.fn() },
        salesCommission: { create: vi.fn() },
        quote: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
        invoice: { create: vi.fn().mockResolvedValue({ id: 'i', orderNumber: 'ORD-1', total: 118 }) },
        inventoryLog: { create: vi.fn() },
    },
}));
vi.mock('../backend/src/db.js', () => ({ default: { ...db, $transaction: async (fn) => fn(db) } }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (req, res, next) => next(), authorize: () => (req, res, next) => next() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: [] }));
vi.mock('../backend/src/services/internalNumbering.js', () => ({ takeInternalNumber: takeNumber }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({
    takeStock, resolveWarehouse: async () => warehouse, addStock: vi.fn(), defaultWarehouse: vi.fn(),
}));

const { default: router } = await import('../backend/src/routes/invoices.js');
const order = {
    items: [{ productId: product.id, productName: 'Taza', unitPrice: 100, quantity: 1 }],
    pricesExcludeTax: true,
};

async function invoke(path, body = {}) {
    const route = router.stack.find(({ route }) => route?.path === path && route.methods.post).route;
    const req = { route, body, params: path.includes(':quoteId') ? { quoteId: 'q' } : {}, companyId: 'c', user: { role: 'cashier', branchId: 'b' } };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    await route.stack.at(-1).handle(req, res, next);
    return { res, next };
}

async function saveQuote() {
    const { res, next } = await invoke('/quotes', { ...order, status: 'Pagado', amountPaid: 118 });
    if (next.mock.calls.length) throw next.mock.calls[0][0];
    expect(res.status).toHaveBeenCalledWith(201);
    return db.quote.create.mock.calls.at(-1)[0].data;
}

beforeEach(() => {
    vi.clearAllMocks();
    db.product.findMany.mockResolvedValue([product]);
    db.quote.updateMany.mockResolvedValue({ count: 1 });
    db.quote.findFirst.mockResolvedValue(null);
    db.user.findFirst.mockResolvedValue(null);
});

it('guarda una cotización de la sucursal con el total calculado y sin tocar inventario', async () => {
    const data = await saveQuote();
    expect(data).toMatchObject({
        number: 'COT-1', branchId: 'b', companyId: 'c',
        details: { total: 118, order: { status: 'Pendiente', amountPaid: 0, warehouseId: 'w' } },
    });
    expect(db.invoice.create).not.toHaveBeenCalled();
    expect(takeStock).not.toHaveBeenCalled();
});

it('convierte los datos guardados y enlaza el pedido después de descontar inventario', async () => {
    db.quote.findFirst.mockResolvedValue({ id: 'q', ...await saveQuote() });
    const { res, next } = await invoke('/quotes/:quoteId/convert', { items: [] });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(db.quote.findFirst).toHaveBeenCalledWith({ where: { id: 'q', companyId: 'c', branchId: 'b' } });
    expect(takeStock).toHaveBeenCalledOnce();
    expect(db.invoice.create).toHaveBeenCalledOnce();
    expect(db.quote.update).toHaveBeenCalledWith({ where: { id: 'q' }, data: { invoiceId: 'i' } });
});

it('un segundo intento que pierde la conversión concurrente no descuenta inventario', async () => {
    db.quote.findFirst.mockResolvedValue({ id: 'q', ...await saveQuote() });
    db.quote.updateMany.mockResolvedValue({ count: 0 });
    const { next } = await invoke('/quotes/:quoteId/convert');
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(takeStock).not.toHaveBeenCalled();
    expect(db.invoice.create).not.toHaveBeenCalled();
});

it('guarda la tasa del vendedor habilitado sin atribuirle al cajero la venta', async () => {
    const sellerId = '2c1abba1-bf27-4748-a630-10c693a4f868';
    db.user.findFirst.mockResolvedValue({ id: sellerId, firstName: 'Ana', commissionRate: '7.50' });
    const { res, next } = await invoke('/', { ...order, commissionSellerId: sellerId });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(db.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
        id: sellerId, companyId: 'c', status: 'active', commissionRate: { gt: 0 }, OR: [{ branchId: 'b' }, { branchId: null }],
    } }));
    expect(db.salesCommission.create).toHaveBeenCalledWith({ data: { invoiceId: 'i', sellerId, sellerName: 'Ana', rate: '7.50' } });
});

it('rechaza un vendedor sin comisión antes de tocar la existencia', async () => {
    const { next } = await invoke('/', { ...order, commissionSellerId: '2c1abba1-bf27-4748-a630-10c693a4f868' });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect(takeStock).not.toHaveBeenCalled();
});
