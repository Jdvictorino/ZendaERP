// @vitest-environment node
// Salón: cobro del turno en la caja y desde el celular del barbero (routes/invoices.js). Prisma falso en memoria.
import { vi } from 'vitest';

const CORTE = '11111111-1111-4111-8111-111111111111';
const BARBA = '22222222-2222-4222-8222-222222222222';
const GEL = '33333333-3333-4333-8333-333333333333';
const TK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CUSTOMER = '55555555-5555-4555-8555-555555555555';
const MSG_CLOSED = 'La caja no está abierta; pide que la abran o cobra en caja';

const state = { tickets: [], shifts: [], presence: [], invoices: [], users: [], customers: [], settings: {} };
// Igualdad, in, startsWith, más OR y NOT
const cond = (val, c) => {
  if (c === null || typeof c !== 'object') return val === c;
  return Object.entries(c).every(([op, x]) =>
    op === 'in' ? x.includes(val) : op === 'startsWith' ? typeof val === 'string' && val.startsWith(x) : op === 'not' ? !cond(val, x) : false);
};
const match = (row, where = {}) => Object.entries(where).every(([k, v]) =>
  k === 'OR' ? v.some((w) => match(row, w)) : k === 'NOT' ? !match(row, v) : cond(row[k] ?? null, v));
const prod = (id, extra = {}) => ({ id, name: id, status: 'active', isKit: false, isService: false, variants: [], packagings: [], kitComponents: [], salePrice: 100, isTaxable: true, taxRate: 18, ...extra });
const products = [prod(CORTE, { isService: true }), prod(BARBA, { isService: true }), prod(GEL)];
let seq = 0;
const created = [];
const db = {
  $queryRaw: vi.fn(async () => []),
  company: { findUnique: vi.fn(async () => ({ settings: state.settings })) },
  customer: { findFirst: vi.fn(async ({ where }) => state.customers.find((c) => match(c, where)) || null) },
  product: { findMany: vi.fn(async ({ where }) => products.filter((p) => where.id.in.includes(p.id))) },
  user: { count: vi.fn(async ({ where }) => state.users.filter((u) => match(u, where)).length) },
  branch: { findFirst: vi.fn(async () => ({ id: 'bA' })) },
  inventoryLog: { create: vi.fn() },
  staffPresence: { findFirst: vi.fn(async ({ where }) => state.presence.find((p) => match(p, where)) || null) },
  cashShift: {
    findFirst: vi.fn(async ({ where }) => state.shifts.filter((s) => match(s, where)).sort((a, b) => b.openedAt - a.openedAt)[0] || null),
  },
  serviceTicket: {
    findFirst: vi.fn(async ({ where }) => state.tickets.find((t) => match(t, where)) || null),
    updateMany: vi.fn(async ({ where, data }) => {
      const rows = state.tickets.filter((t) => match(t, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    }),
  },
  invoice: {
    findFirst: vi.fn(async ({ where }) => state.invoices.find((i) => match(i, where)) || null),
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    create: vi.fn(async ({ data }) => {
      created.push(data);
      const inv = { id: `inv${++seq}`, orderNumber: 'ORD-000001', total: 0, items: [], companyId: 'c1', isBilled: false, ...data };
      state.invoices.push(inv);
      return inv;
    }),
    update: vi.fn(async ({ where, data }) => Object.assign(state.invoices.find((i) => i.id === where.id), data)),
    updateMany: vi.fn(async ({ where, data }) => {
      const rows = state.invoices.filter((i) => match(i, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    }),
  },
  invoiceItem: { update: vi.fn() },
};
db.$transaction = vi.fn(async (arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(db)));
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: [] }));
vi.mock('../backend/src/services/ownership.js', () => ({ assertSameCompany: vi.fn() }));
vi.mock('../backend/src/services/saleCost.js', () => ({ readLineCost: vi.fn(async () => 1) }));
// Alcance real a lo simple: quien tiene sucursal queda limitado a ella
vi.mock('../backend/src/services/branchScope.js', () => ({ branchScope: vi.fn(async (req) => req.user.branchId ?? null), denyLimited: () => (q, s, n) => n(), scopeWhere: (scope) => (scope ? { branchId: scope } : {}), isLimited: () => false }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({
  takeStock: vi.fn(async (_tx, { quantity }) => [{ lotId: null, quantity }]), addStock: vi.fn(),
  resolveWarehouse: async (_tx, { user }) => ({ id: 'w', branchId: user.branchId ?? 'bA' }), defaultWarehouse: async () => ({ id: 'w' }),
}));

const { default: router } = await import('../backend/src/routes/invoices.js');
const { barberAllowed } = await vi.importActual('../backend/src/middleware/auth.js');
const { barberLinesOk } = await import('../backend/src/services/salon.js');
const handler = (method, path) => router.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;

const CASHIER = { id: 'c-1', role: 'cashier', branchId: 'bA' };
const BARBER = { id: 'u1', role: 'barber', branchId: 'bA' };
async function run(method, path, req = {}) {
  const res = { code: 200, json: (b) => { res.body = b; return res; }, status: (c) => { res.code = c; return res; } };
  const nextFn = (e) => { if (!e?.status) throw e; res.code = e.status; res.body = { error: e.message }; };
  await handler(method, path)({ query: {}, body: {}, params: {}, companyId: 'c1', user: CASHIER, ...req }, res, nextFn);
  return res;
}
const line = (productId, extra = {}) => ({ productId, productName: productId, quantity: 1, unitPrice: 100, taxRate: 18, ...extra });
const charge = (body, user = CASHIER) => run('post', '/', { user, body: { items: [line(CORTE)], serviceTicketId: TK, ...body } });

beforeEach(() => {
  vi.clearAllMocks();
  created.length = 0;
  state.settings = {};
  state.users = [{ id: 'u1', companyId: 'c1', role: 'barber' }, { id: 'u2', companyId: 'c1', role: 'barber' }, { id: 'c-1', companyId: 'c1', role: 'cashier' }, { id: 'x9', companyId: 'c2', role: 'barber' }];
  state.tickets = [{ id: TK, companyId: 'c1', branchId: 'bA', barberId: 'u1', status: 'done', invoiceId: null, services: [{ productId: CORTE, quantity: 1, barberId: null }] }];
  state.shifts = [];
  state.presence = [];
  state.invoices = [];
  state.customers = [];
});

describe('POST /invoices con serviceTicketId', () => {
  it('desde la caja: liga el turno, lo pasa a charged y la línea de servicio guarda el barberId del turno', async () => {
    const res = await charge({ items: [line(CORTE), line(GEL)] });
    expect(res.code).toBe(201);
    expect(state.tickets[0]).toMatchObject({ status: 'charged', invoiceId: res.body.id });
    const [corte, gel] = created[0].items.create;
    expect(corte.barberId).toBe('u1');
    expect(gel.barberId).toBeNull();
  });

  it('el barberId de la línea manda sobre el del turno; uno de otra empresa o que no es barbero: 400', async () => {
    expect((await charge({ items: [line(CORTE, { barberId: 'u2' })] })).code).toBe(201);
    expect(created[0].items.create[0].barberId).toBe('u2');
    state.tickets[0] = { ...state.tickets[0], status: 'done', invoiceId: null };
    for (const barberId of ['x9', 'c-1']) {
      const bad = await charge({ items: [line(CORTE, { barberId })] });
      expect(bad.code).toBe(400);
      expect(bad.body.error).toBe('Barbero no encontrado');
    }
    expect(created).toHaveLength(1);
  });

  it('un segundo cobro del mismo turno: 409 y no crea factura', async () => {
    expect((await charge()).code).toBe(201);
    const again = await charge();
    expect(again.code).toBe(409);
    expect(again.body.error).toBe('Este turno ya se cobró');
    expect(db.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('dos cobros a la vez: si el cambio condicional no encuentra el turno, 409', async () => {
    db.serviceTicket.updateMany.mockResolvedValueOnce({ count: 0 });
    const res = await charge();
    expect(res.code).toBe(409);
    expect(res.body.error).toBe('Este turno ya se cobró');
    expect(db.serviceTicket.updateMany.mock.calls[0][0].where).toEqual({ id: TK, companyId: 'c1', invoiceId: null, status: 'done' });
  });

  it('un turno de otra empresa: 404', async () => {
    state.tickets[0].companyId = 'c2';
    expect((await charge()).code).toBe(404);
    expect(db.invoice.create).not.toHaveBeenCalled();
  });

  it('una factura sin serviceTicketId (app 1.1.26) sigue igual: no toca turnos ni cajas', async () => {
    const res = await run('post', '/', { body: { items: [line(CORTE), line(GEL)] } });
    expect(res.code).toBe(201);
    expect(created[0].items.create.map((i) => i.barberId)).toEqual([null, null]);
    expect(db.serviceTicket.findFirst).not.toHaveBeenCalled();
    expect(db.serviceTicket.updateMany).not.toHaveBeenCalled();
    expect(db.cashShift.findFirst).not.toHaveBeenCalled();
  });
});

describe('regla del barbero', () => {
  beforeEach(() => { state.settings = { salon: { barberOwnShift: true } }; state.shifts = [{ id: 'own', companyId: 'c1', userId: 'u1', registerId: 'barber:u1', branchId: 'bA', status: 'open', openedAt: 1 }]; });

  it('cobra su turno terminado y puede agregar un producto; la línea queda a su nombre', async () => {
    const res = await charge({ items: [line(CORTE), line(GEL)] }, BARBER);
    expect(res.code).toBe(201);
    expect(created[0].items.create.map((i) => i.barberId)).toEqual(['u1', null]);
    expect(state.tickets[0].status).toBe('charged');
  });

  it('sin turno, sin terminar o con un servicio que no es del turno: 403; el turno de otro barbero: 404', async () => {
    const denied = async (body) => {
      const res = await charge(body, BARBER);
      expect(res.code).toBe(403);
      expect(res.body.error).toBe('Solo puedes cobrar tus turnos terminados');
    };
    await denied({ serviceTicketId: undefined });
    await denied({ items: [line(CORTE), line(BARBA)] });
    await denied({ items: [line(BARBA)] });
    await denied({ items: [line(GEL)] });
    await denied({ items: [line(CORTE, { quantity: 2 })] });
    await denied({ items: [line(CORTE), { productName: 'Propina', quantity: 1, unitPrice: 100, taxRate: 0 }] });
    state.tickets[0].status = 'in_service';
    await denied({});
    state.tickets[0] = { ...state.tickets[0], status: 'done', barberId: 'u2' };
    expect((await charge({}, BARBER)).code).toBe(404);
    expect(db.invoice.create).not.toHaveBeenCalled();
  });

  it('no salda al crear: amountPaid y status se fuerzan a 0 y Pendiente', async () => {
    const res = await charge({ amountPaid: 118, status: 'Pagado' }, BARBER);
    expect(res.code).toBe(201);
    expect(created[0]).toMatchObject({ amountPaid: 0, status: 'Pendiente', changeAmount: 0 });
  });

  const linkBuyer = ({ taxpayerType = 'empresa', ...extra } = {}) => {
    state.tickets[0].customerId = CUSTOMER;
    state.customers.push({ id: CUSTOMER, companyId: 'c1', name: 'Cliente del turno', rnc: '131000002', status: 'active', taxpayerType, ...extra });
  };

  it('usa el cliente del turno y guarda su identidad fiscal sin enviarla al móvil', async () => {
    linkBuyer({ taxpayerType: 'zona_franca', exemptionNumber: 'EX-1', exemptionExpiresAt: '2099-12-31' });
    const res = await charge({ salonVoucher: 'B14', salonExpectedTotal: 100, customerRnc: 'otro', customerName: 'distinto' }, BARBER);
    expect(res.code).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), total: 100 });
    expect(created[0]).toMatchObject({ customerId: CUSTOMER, customerName: 'Cliente del turno', customerRnc: '131000002', exemptionNumber: 'EX-1', taxAmount: 0 });
  });

  it('rechaza un cliente ajeno y un comprobante o total desactualizados antes de facturar', async () => {
    linkBuyer();
    const bad = await charge({ customerId: '44444444-4444-4444-8444-444444444444' }, BARBER);
    expect(bad.code).toBe(403);
    expect((await charge({ salonVoucher: 'B02', salonExpectedTotal: 118 }, BARBER)).code).toBe(409);
    expect((await charge({ salonVoucher: 'B01', salonExpectedTotal: 100 }, BARBER)).code).toBe(409);
    expect(db.invoice.create).not.toHaveBeenCalled();
  });

  it('no deja cambiar la identificación ni el comprobante fiscal al emitir desde el móvil', async () => {
    linkBuyer();
    state.invoices.push({ id: 'inv-linked', customerId: CUSTOMER, companyId: 'c1', isBilled: false });
    Object.assign(state.tickets[0], { invoiceId: 'inv-linked', status: 'charged' });
    for (const body of [{ ncfType: 'B02' }, { ncfType: 'B01', customerRnc: 'otro' }]) {
      const result = await run('post', '/:id/bill', { user: BARBER, params: { id: 'inv-linked' }, body });
      expect(result.code).toBe(409);
    }
    expect(db.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('no vende a crédito: 403', async () => {
    for (const body of [{ paymentMethod: 'Crédito' }, { paymentMethod: 'credito' }, { paymentTermDays: 30 }]) {
      const res = await charge(body, BARBER);
      expect(res.code).toBe(403);
      expect(res.body.error).toBe('El cobro a crédito se hace en caja');
    }
    expect(db.invoice.create).not.toHaveBeenCalled();
  });

  it('cantidades fraccionarias: compara con tolerancia', () => {
    const byId = new Map(products.map((p) => [p.id, p]));
    const t = (quantity) => ({ services: [{ productId: CORTE, quantity }] });
    expect(barberLinesOk([line(CORTE, { quantity: 1.5 }), line(CORTE, { quantity: 1.5 })], byId, t(3))).toBe(true);
    expect(barberLinesOk([line(CORTE, { quantity: 0.1 }), line(CORTE, { quantity: 0.2 })], byId, t(0.3))).toBe(true);
    expect(barberLinesOk([line(CORTE, { quantity: 1.5 })], byId, t(3))).toBe(false);
  });

  it('no puede pasar la línea a otro barbero', async () => {
    expect((await charge({ items: [line(CORTE, { barberId: 'u2' })] }, BARBER)).code).toBe(201);
    expect(created[0].items.create[0].barberId).toBe('u1');
  });
});

describe('turno de caja del cobro', () => {
  const linked = () => {
    state.invoices.push({ id: 'inv-t', companyId: 'c1', branchId: 'bA', total: 118, taxAmount: 18, amountPaid: 0, status: 'Pendiente', items: [], payments: [], isBilled: true });
    state.tickets[0] = { ...state.tickets[0], status: 'charged', invoiceId: 'inv-t' };
  };
  const pay = (user = BARBER) => run('put', '/:id', { user, params: { id: 'inv-t' }, body: { paidAmount: 118, payments: [{ id: 'p1', efectivo: 118 }] } });
  const main = { id: 'caja', companyId: 'c1', userId: 'c-1', registerId: null, branchId: 'bA', status: 'open', openedAt: 2 };
  const other = { id: 'caja-b', companyId: 'c1', userId: 'c-2', registerId: 'r2', branchId: 'bB', status: 'open', openedAt: 3 };
  const barberShift = { id: 'own', companyId: 'c1', userId: 'u1', registerId: 'barber:u1', branchId: 'bA', status: 'open', openedAt: 4 };

  it('con turno propio, el pago queda en barber:<id>', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    state.shifts = [main, barberShift];
    linked();
    const res = await pay();
    expect(res.code).toBe(200);
    expect(state.invoices[0].payments).toEqual([{ id: 'p1', efectivo: 118, shiftId: 'own' }]);
  });

  it('con el ajuste apagado, el pago va a la caja abierta de su sucursal (no a un turno de barbero)', async () => {
    state.shifts = [main, other, { ...barberShift, id: 'u2own', userId: 'u2', registerId: 'barber:u2', openedAt: 9 }];
    linked();
    expect((await pay()).code).toBe(200);
    expect(state.invoices[0].payments[0].shiftId).toBe('caja');
  });

  it('con el ajuste apagado y la caja cerrada: 409 al crear y al pagar', async () => {
    state.shifts = [other];
    const created409 = await charge({}, BARBER);
    expect(created409.code).toBe(409);
    expect(created409.body.error).toBe(MSG_CLOSED);
    expect(db.invoice.create).not.toHaveBeenCalled();
    linked();
    const paid = await pay();
    expect(paid.code).toBe(409);
    expect(paid.body.error).toBe(MSG_CLOSED);
  });

  it('el barbero solo registra el cobro: otro campo 403; lo cobrado distinto de los pagos nuevos 400', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    state.shifts = [barberShift];
    linked();
    const put = (body) => run('put', '/:id', { user: BARBER, params: { id: 'inv-t' }, body });
    for (const body of [{ paidAmount: 118, itbisRetenido: 18 }, { discountAmount: 10 }, { notes: 'x' }]) {
      const res = await put(body);
      expect(res.code).toBe(403);
      expect(res.body.error).toBe('Solo puedes registrar el cobro');
    }
    for (const body of [{ paidAmount: 118 }, { paidAmount: 118, payments: [{ id: 'p1', efectivo: 50 }] }, { payments: [{ id: 'p1', efectivo: 118 }] }, { paymentBreakdown: { id: 'p1', tarjeta: 118 }, amountPaid: 100 }]) {
      expect((await put(body)).code).toBe(400);
    }
    const credit = [{ paidAmount: 118, paymentBreakdown: { id: 'x', credito: 118 } }, { paidAmount: 118, paymentMethod: 'Crédito', paymentBreakdown: { id: 'x', efectivo: 118 } }];
    for (const body of credit) {
      const res = await put(body);
      expect(res.code).toBe(403);
      expect(res.body.error).toBe('El cobro a crédito se hace en caja');
    }
    expect((await put({ paidAmount: 118, paymentBreakdown: { id: 'x', efectivo: -100, tarjeta: 218 } })).code).toBe(400);
    expect((await put({ paidAmount: 118, status: 'pagado', paymentBreakdown: { id: 'x', efectivo: 118 } })).code).toBe(400);
    expect((await put({ paidAmount: 118, paymentStatus: 'Entregado', paymentBreakdown: { id: 'x', efectivo: 118 } })).code).toBe(400);
    expect(state.invoices[0]).toMatchObject({ amountPaid: 0, payments: [] });
    const ok = await put({ paidAmount: 118, paymentStatus: 'Pagado', paymentMethod: 'Mixto', paymentBreakdown: { id: 'p2', efectivo: 100, tarjeta: 18 } });
    expect(ok.code).toBe(200);
    expect(state.invoices[0]).toMatchObject({ amountPaid: 118, status: 'Pagado', payments: [{ id: 'p2', efectivo: 100, tarjeta: 18, shiftId: 'own' }] });
    // el mismo pago reenviado (cola sin conexión) no cuenta dos veces y no da error
    expect((await put({ paidAmount: 118, paymentBreakdown: { id: 'p2', efectivo: 100, tarjeta: 18 } })).code).toBe(200);
    expect(state.invoices[0].payments).toHaveLength(1);
  });

  it('un barbero de la sucursal A cobra un turno de la B: factura, almacén y caja de la B', async () => {
    state.shifts = [main, other];
    state.tickets[0].branchId = 'bB';
    const res = await charge({}, BARBER);
    expect(res.code).toBe(201);
    expect(created[0]).toMatchObject({ branchId: 'bB' });
    state.invoices[0].items = []; // el falso guarda el create anidado
    const paid = await run('put', '/:id', { user: BARBER, params: { id: res.body.id }, body: { paidAmount: 100, payments: [{ id: 'p1', efectivo: 100 }] } });
    expect(paid.code).toBe(200);
    expect(state.invoices[0].payments[0].shiftId).toBe('caja-b');
    const bill = await run('post', '/:id/bill', { user: BARBER, params: { id: res.body.id } });
    expect(bill.code).toBe(200);
  });

  it('el cajero sigue cobrando en su propio turno abierto', async () => {
    state.shifts = [main, barberShift];
    linked();
    expect((await pay(CASHIER)).code).toBe(200);
    expect(state.invoices[0].payments[0].shiftId).toBe('caja');
  });

  it('el barbero no factura ni cobra una factura que no es de un turno suyo: 403', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    state.shifts = [barberShift];
    state.invoices.push({ id: 'inv-x', companyId: 'c1', branchId: 'bA', total: 118, taxAmount: 18, amountPaid: 0, status: 'Pendiente', items: [], payments: [], isBilled: false, orderNumber: 'ORD-9' });
    const put = await run('put', '/:id', { user: BARBER, params: { id: 'inv-x' }, body: { paidAmount: 118 } });
    expect(put.code).toBe(403);
    const bill = await run('post', '/:id/bill', { user: BARBER, params: { id: 'inv-x' } });
    expect(bill.code).toBe(403);
    state.tickets[0] = { ...state.tickets[0], status: 'charged', invoiceId: 'inv-x' };
    const ok = await run('post', '/:id/bill', { user: BARBER, params: { id: 'inv-x' } });
    expect(ok.code).toBe(200);
    expect(ok.body).toMatchObject({ isBilled: true, ncfType: 'NoFiscal' });
  });
});

it('GET /invoices?paymentShiftId= filtra por el turno de los pagos', async () => {
  await run('get', '/', { query: { paymentShiftId: 'own' } });
  expect(db.invoice.findMany.mock.calls[0][0].where.payments).toEqual({ array_contains: [{ shiftId: 'own' }] });
});

it('barberAllowed: cobro sí, listado de facturas no', () => {
  expect(barberAllowed('POST', '/api/invoices')).toBe(true);
  expect(barberAllowed('POST', '/api/invoices/abc/bill')).toBe(true);
  expect(barberAllowed('PUT', '/api/invoices/abc')).toBe(true);
  expect(barberAllowed('GET', '/api/invoices')).toBe(false);
  expect(barberAllowed('POST', '/api/invoices/abc/cancel')).toBe(false);
  expect(barberAllowed('POST', '/api/invoices/abc/early-payment')).toBe(false);
});
