// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    invoice: { findFirst: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    giftCardRedemption: { findUnique: vi.fn(), create: vi.fn() },
    giftCard: { findUnique: vi.fn(), updateMany: vi.fn() },
    cashShift: { findFirst: vi.fn() },
    company: { findUniqueOrThrow: vi.fn() },
}));
vi.mock('../backend/src/db.js', () => ({ default: { ...db, $transaction: async (fn) => fn(db) } }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (req, res, next) => next(), authorize: () => (req, res, next) => next() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));

import router from '../backend/src/routes/invoices.js';
import { giftCardHash } from '../backend/src/services/giftCards.js';

const code = 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA';
const requestId = '2c1abba1-bf27-4748-a630-10c693a4f868';

async function pay() {
    const route = router.stack.find(({ route }) => route?.path === '/:id/gift-card-payment').route;
    const req = { params: { id: 'invoice' }, body: { code, requestId, efectivo: 60 }, companyId: 'company', user: { id: 'cashier', role: 'cashier', branchId: 'branch' } };
    const res = { json: vi.fn() };
    const next = vi.fn();
    await route.stack.at(-1).handle(req, res, next);
    return { res, next };
}

beforeEach(() => {
    vi.clearAllMocks();
    db.invoice.findFirst.mockResolvedValue({
        id: 'invoice', branchId: 'branch', status: 'Pendiente', amountPaid: 0, updatedAt: new Date(), total: 100,
    });
    db.invoice.updateMany.mockResolvedValue({ count: 1 });
    db.giftCardRedemption.findUnique.mockResolvedValue(null);
    db.giftCard.findUnique.mockResolvedValue({
        id: 'card', currency: 'DOP', balance: 55, activatedAt: new Date(), validThrough: new Date('2099-01-01'),
    });
    db.giftCard.updateMany.mockResolvedValue({ count: 1 });
    db.cashShift.findFirst.mockResolvedValue({ id: 'shift', branchId: 'branch' });
    db.company.findUniqueOrThrow.mockResolvedValue({ currency: 'DOP' });
});

it('aplica solo lo necesario de la tarjeta en un pago mixto y no registra el saldo como efectivo', async () => {
    const { next } = await pay();
    expect(next).not.toHaveBeenCalled();
    expect(db.giftCard.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { balance: { decrement: 40 } } }));
    expect(db.invoice.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ amountPaid: 100, payments: [expect.objectContaining({ efectivo: 60, bonoRegalo: 40 })] }),
    }));
    expect(db.giftCardRedemption.create).toHaveBeenCalledWith({ data: {
        id: requestId, giftCardId: 'card', invoiceId: 'invoice', amount: 40, redeemedById: 'cashier',
    } });
});

it('reconoce una solicitud repetida sin volver a debitar la tarjeta', async () => {
    db.giftCardRedemption.findUnique.mockResolvedValue({ invoiceId: 'invoice', reversedAt: null, giftCard: { codeHash: giftCardHash(code) } });
    const { res, next } = await pay();
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledOnce();
    expect(db.invoice.updateMany).not.toHaveBeenCalled();
    expect(db.giftCard.updateMany).not.toHaveBeenCalled();
});

it('un pedido modificado por otra caja no debita la tarjeta', async () => {
    db.invoice.updateMany.mockResolvedValue({ count: 0 });
    const { next } = await pay();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(db.giftCard.updateMany).not.toHaveBeenCalled();
});
