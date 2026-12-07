// @vitest-environment node
// Barberos: entrada por QR de la sucursal, turno de caja propio y salida. Prisma falso en memoria.
import { vi } from 'vitest';

const state = { branches: [], presence: [], shifts: [], settings: {}, invoices: [] };
// Igualdad, más el OR / NOT / startsWith que usa el filtro de turnos de barbero
const match = (row, where = {}) => Object.entries(where).every(([k, v]) =>
  k === 'OR' ? v.some((w) => match(row, w))
    : k === 'NOT' ? !match(row, v)
      : v && typeof v === 'object' && 'startsWith' in v ? typeof row[k] === 'string' && row[k].startsWith(v.startsWith)
        : row[k] === v);
const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row || null);
const db = {
  branch: {
    findFirst: vi.fn(async ({ where, select }) => pick(state.branches.find((b) => match(b, where)), select)),
    update: vi.fn(async ({ where, data }) => Object.assign(state.branches.find((b) => b.id === where.id), data)),
  },
  company: { findUnique: vi.fn(async () => ({ settings: state.settings })), update: vi.fn(async () => ({})) },
  staffPresence: {
    findFirst: vi.fn(async ({ where }) => state.presence.find((p) => match(p, where)) || null),
    findMany: vi.fn(async ({ where }) => state.presence.filter((p) => match(p, where))),
    create: vi.fn(async ({ data }) => { const p = { id: `p${state.presence.length + 1}`, checkOutAt: null, ...data }; state.presence.push(p); return p; }),
    update: vi.fn(async ({ where, data }) => Object.assign(state.presence.find((p) => p.id === where.id), data)),
  },
  cashShift: {
    findFirst: vi.fn(async ({ where }) => state.shifts.find((s) => match(s, where)) || null),
    findMany: vi.fn(async ({ where }) => state.shifts.filter((s) => match(s, where))),
    create: vi.fn(async ({ data }) => { const s = { id: `s${state.shifts.length + 1}`, ...data }; state.shifts.push(s); return s; }),
    update: vi.fn(async ({ where, data }) => Object.assign(state.shifts.find((s) => s.id === where.id), data)),
  },
  cashMovement: { findMany: vi.fn(async () => []) },
  invoice: { findMany: vi.fn(async () => state.invoices) },
  serviceTicket: { updateMany: vi.fn(async () => ({ count: 0 })) },
  user: {
    findUnique: vi.fn(async () => null),
    findFirst: vi.fn(async () => null),
    count: vi.fn(async () => 1),
    create: vi.fn(async ({ data }) => ({ id: 'new', ...data })),
  },
  $queryRaw: vi.fn(async () => []),
};
db.$transaction = vi.fn(async (fn) => fn(db));
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/services/approvals.js', () => ({ requireApproval: vi.fn(async () => null) }));
vi.mock('../backend/src/services/employeeNumber.js', () => ({ nextEmployeeId: vi.fn(async () => 'EMP-00001') }));

const { barberRegisterId, shouldAutoEnableOwnShift, mergeSalon, autoEnableOwnShift } = await import('../backend/src/services/salon.js');
const { default: router } = await import('../backend/src/routes/salon.js');
const { default: shiftsRouter } = await import('../backend/src/routes/shifts.js');
const { default: usersRouter } = await import('../backend/src/routes/users.js');
const handler = (method, path, r = router) => r.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;

const BARBER = { id: 'u1', role: 'barber', branchId: 'bA' };
async function run(method, path, req = {}, r = router) {
  const res = { code: 200, json: (b) => { res.body = b; return res; }, status: (c) => { res.code = c; return res; } };
  await handler(method, path, r)({ query: {}, body: {}, params: {}, companyId: 'c1', user: BARBER, ...req }, res, (e) => { throw e; });
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.branches = [
    { id: 'bA', companyId: 'c1', name: 'Centro', staffQrToken: 'tokA', isActive: true },
    { id: 'bB', companyId: 'c1', name: 'Norte', staffQrToken: 'tokB', isActive: true },
    { id: 'bX', companyId: 'c2', name: 'Ajena', staffQrToken: 'tokX', isActive: true },
  ];
  state.presence = [];
  state.shifts = [];
  state.settings = {};
  state.invoices = [];
});

describe('funciones del salón', () => {
  it('registerId del turno propio', () => expect(barberRegisterId('u1')).toBe('barber:u1'));
  it('turno propio automático: solo al llegar al segundo barbero y si la clave no existe', () => {
    expect(shouldAutoEnableOwnShift({}, 2)).toBe(true);
    expect(shouldAutoEnableOwnShift(undefined, 2)).toBe(true);
    expect(shouldAutoEnableOwnShift({ barberOwnShift: false }, 2)).toBe(false);
    expect(shouldAutoEnableOwnShift({}, 1)).toBe(false);
  });
  it('mergeSalon guarda solo lo que cambió: devolver el perfil completo no crea la clave', () => {
    expect(mergeSalon({ enabled: true }, { enabled: true, barberOwnShift: false })).toEqual({ enabled: true });
    expect(mergeSalon({ enabled: true }, { barberOwnShift: true })).toEqual({ enabled: true, barberOwnShift: true });
    expect(mergeSalon({ barberOwnShift: true }, { barberOwnShift: false })).toEqual({ barberOwnShift: false });
    expect(mergeSalon(undefined, { enabled: 'sí' })).toEqual({});
  });
});

describe('autoEnableOwnShift al crear un barbero', () => {
  const fakeTx = (count, settings) => ({
    $queryRaw: vi.fn(async () => []),
    user: { count: vi.fn(async () => count) },
    company: { findUnique: vi.fn(async () => ({ settings })), update: vi.fn(async () => ({})) },
  });
  it('el segundo barbero lo enciende sin pisar otras claves', async () => {
    const tx = fakeTx(2, { cash: { tolerance: 5 }, salon: { enabled: true } });
    await autoEnableOwnShift(tx, 'c1');
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.user.count.mock.calls[0][0].where).toEqual({ companyId: 'c1', role: 'barber', status: 'active' });
    expect(tx.company.update.mock.calls[0][0]).toEqual({ where: { id: 'c1' }, data: { settings: { cash: { tolerance: 5 }, salon: { enabled: true, barberOwnShift: true } } } });
  });
  it('si el administrador lo apagó, no lo toca', async () => {
    const tx = fakeTx(3, { salon: { barberOwnShift: false } });
    await autoEnableOwnShift(tx, 'c1');
    expect(tx.company.update).not.toHaveBeenCalled();
  });
});

describe('entrada del barbero', () => {
  it('un token de otra empresa responde 404 sin decir que existe', async () => {
    const res = await run('post', '/check-in', { body: { token: 'tokX' } });
    expect(res.code).toBe(404);
    expect(res.body.error).toBe('Código no válido');
    expect(db.branch.findFirst.mock.calls.at(-1)[0].where.companyId).toBe('c1');
  });

  it('sin token o con uno que no es texto: 404', async () => {
    expect((await run('post', '/check-in', { body: {} })).code).toBe(404);
    expect((await run('post', '/check-in', { body: { token: { not: null } } })).code).toBe(404);
  });

  it('con turno propio encendido abre su turno aunque la caja sin registerId ya esté abierta', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    state.shifts.push({ id: 'main', companyId: 'c1', registerId: null, status: 'open', userId: 'cajero' });
    const res = await run('post', '/check-in', { body: { token: 'tokA' } });
    expect(res.code).toBe(201);
    expect(res.body.shift).toMatchObject({ registerId: 'barber:u1', openingAmount: 0, userId: 'u1', branchId: 'bA', status: 'open', companyId: 'c1' });
    expect(res.body.presence).toMatchObject({ userId: 'u1', branchId: 'bA', companyId: 'c1', shiftId: res.body.shift.id });
    expect(res.body.branch).toEqual({ id: 'bA', name: 'Centro' });
  });

  it('sin turno propio no abre turno', async () => {
    const res = await run('post', '/check-in', { body: { token: 'tokA' } });
    expect(res.code).toBe(201);
    expect(res.body.shift).toBeNull();
    expect(state.shifts).toHaveLength(0);
  });

  it('una segunda entrada estando presente: 409', async () => {
    await run('post', '/check-in', { body: { token: 'tokA' } });
    const res = await run('post', '/check-in', { body: { token: 'tokA' } });
    expect(res.code).toBe(409);
    expect(res.body.error).toBe('Ya marcaste tu entrada');
  });

  it('un barbero de la sucursal A con el código de la B: 403', async () => {
    const res = await run('post', '/check-in', { body: { token: 'tokB' } });
    expect(res.code).toBe(403);
    expect(res.body.error).toBe('Ese código es de otra sucursal');
  });

  it('sin sucursal fija y con su turno abierto en otra sucursal: 409 y no marca la entrada', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    state.shifts.push({ id: 'old', companyId: 'c1', branchId: 'bA', userId: 'u1', registerId: 'barber:u1', status: 'open' });
    const res = await run('post', '/check-in', { body: { token: 'tokB' }, user: { ...BARBER, branchId: null } });
    expect(res.code).toBe(409);
    expect(res.body.error).toBe('Tienes un turno abierto en otra sucursal; ciérralo primero');
    expect(state.presence).toHaveLength(0);
    // en la misma sucursal lo reutiliza
    const same = await run('post', '/check-in', { body: { token: 'tokA' }, user: { ...BARBER, branchId: null } });
    expect(same.code).toBe(201);
    expect(same.body.shift.id).toBe('old');
  });
});

describe('salida del barbero', () => {
  it('con su turno abierto: 409 con el shiftId, y sigue presente', async () => {
    state.settings = { salon: { barberOwnShift: true } };
    const inRes = await run('post', '/check-in', { body: { token: 'tokA' } });
    const res = await run('post', '/check-out');
    expect(res.code).toBe(409);
    expect(res.body).toEqual({ error: 'Cuenta el efectivo para cerrar tu turno', shiftId: inRes.body.shift.id });
    expect(state.presence[0].checkOutAt).toBeNull();
  });

  it('sin turno: cierra la presencia', async () => {
    await run('post', '/check-in', { body: { token: 'tokA' } });
    const res = await run('post', '/check-out');
    expect(res.code).toBe(200);
    expect(res.body.presence.checkOutAt).toBeInstanceOf(Date);
    expect(res.body.shiftId).toBeNull();
  });

  it('sin entrada marcada: 400', async () => {
    const res = await run('post', '/check-out');
    expect(res.code).toBe(400);
  });
});

describe('cierre del turno del barbero', () => {
  const close = (id) => run('post', '/:id/close', { params: { id }, body: { closingAmount: 0 } }, shiftsRouter);
  beforeEach(() => {
    state.shifts = [
      { id: 'own', companyId: 'c1', branchId: 'bA', userId: 'u1', registerId: 'barber:u1', status: 'open', openingAmount: 0, openedAt: new Date(), notes: null },
      { id: 'other', companyId: 'c1', branchId: 'bA', userId: 'u2', registerId: 'barber:u2', status: 'open', openingAmount: 0, openedAt: new Date(), notes: null },
    ];
  });
  it('el barbero cierra su propio turno con el mismo cuadre', async () => {
    const res = await close('own');
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ status: 'closed', expectedAmount: 0, difference: 0 });
  });
  it('el turno de otro: 403', async () => {
    const res = await close('other');
    expect(res.code).toBe(403);
    expect(state.shifts[1].status).toBe('open');
  });
  it('su cuadre no cuenta los cobros de la caja (sin shiftId) hechos mientras estuvo', async () => {
    state.invoices = [{ status: 'Pagado', date: new Date(), payments: [
      { date: new Date().toISOString(), efectivo: 500 }, // cobro de la caja, sin turno
      { date: new Date().toISOString(), efectivo: 80, shiftId: 'own' },
    ] }];
    const res = await close('own');
    expect(res.body).toMatchObject({ status: 'closed', expectedAmount: 80, difference: -80 });
  });
  it('un gerente cierra el turno de un barbero', async () => {
    const res = await run('post', '/:id/close', { params: { id: 'other' }, body: { closingAmount: 0 }, user: { id: 'm1', role: 'manager', branchId: 'bA' } }, shiftsRouter);
    expect(res.code).toBe(200);
  });
});

describe('GET /shifts y el POS', () => {
  const list = (query = {}) => run('get', '/', { query, user: { id: 'm1', role: 'manager', branchId: null } }, shiftsRouter);
  beforeEach(() => {
    state.shifts = [
      { id: 'caja', companyId: 'c1', registerId: null, status: 'open' },
      { id: 'caja2', companyId: 'c1', registerId: 'R2', status: 'open' },
      { id: 'barb', companyId: 'c1', registerId: 'barber:u1', status: 'open' },
    ];
  });
  it('sin parámetro oculta el turno del barbero y deja la caja sin registerId', async () => {
    expect((await list()).body.data.map((s) => s.id)).toEqual(['caja', 'caja2']);
    expect((await list({ status: 'open' })).body.data.map((s) => s.id)).toEqual(['caja', 'caja2']);
  });
  it('con includeBarbers=1 o con su registerId sí lo devuelve', async () => {
    expect((await list({ includeBarbers: '1' })).body.data.map((s) => s.id)).toEqual(['caja', 'caja2', 'barb']);
    expect((await list({ registerId: 'barber:u1' })).body.data.map((s) => s.id)).toEqual(['barb']);
  });
  it('/current tampoco toma el turno del barbero como el de la caja', async () => {
    state.shifts.reverse();
    const res = await run('get', '/current', { user: { id: 'm1', role: 'manager', branchId: null } }, shiftsRouter);
    expect(res.body.id).toBe('caja2');
  });
});

describe('endurecimiento', () => {
  it('/shifts/open rechaza una caja de barbero', async () => {
    const res = await run('post', '/open', { body: { registerId: 'barber:u2', openingAmount: 0 }, user: { id: 'm1', role: 'manager', branchId: null } }, shiftsRouter);
    expect(res.code).toBe(400);
    expect(res.body.error).toBe('Esa caja es de un barbero');
    expect(db.cashShift.create).not.toHaveBeenCalled();
  });

  it('el turno propio se busca también por userId: una caja barber:u1 de otro usuario no lo frena', async () => {
    await run('post', '/check-in', { body: { token: 'tokA' } });
    state.shifts.push({ id: 'x', companyId: 'c1', registerId: 'barber:u1', userId: 'intruso', status: 'open' });
    const res = await run('post', '/check-out');
    expect(res.code).toBe(200);
    expect(db.cashShift.findFirst.mock.calls.at(-1)[0].where).toMatchObject({ companyId: 'c1', userId: 'u1', registerId: 'barber:u1' });
  });

  it('regenerar el QR de una sucursal de otra empresa: 404 y no la toca', async () => {
    const res = await run('post', '/branches/:id/staff-qr', { params: { id: 'bX' }, user: { id: 'a1', role: 'admin', branchId: null } });
    expect(res.code).toBe(404);
    expect(db.branch.update).not.toHaveBeenCalled();
    expect(state.branches[2].staffQrToken).toBe('tokX');
  });

  it('regenerar el QR de una sucursal propia da un token nuevo', async () => {
    const res = await run('post', '/branches/:id/staff-qr', { params: { id: 'bA' }, user: { id: 'a1', role: 'admin', branchId: null } });
    expect(res.body.staffQrToken).toMatch(/^[0-9a-f]{32}$/);
    expect(state.branches[0].staffQrToken).toBe(res.body.staffQrToken);
  });

  it('/presence: un usuario de sucursal solo ve la suya, aunque pida otra', async () => {
    state.presence = [
      { id: 'p1', companyId: 'c1', branchId: 'bA', userId: 'u1', checkOutAt: null },
      { id: 'p2', companyId: 'c1', branchId: 'bB', userId: 'u2', checkOutAt: null },
      { id: 'p3', companyId: 'c2', branchId: 'bX', userId: 'u3', checkOutAt: null },
    ];
    const res = await run('get', '/presence', { query: { branchId: 'bB' }, user: { id: 's1', role: 'supervisor', branchId: 'bA' } });
    expect(res.body.data.map((p) => p.id)).toEqual(['p1']);
    const all = await run('get', '/presence', { user: { id: 'a1', role: 'admin', branchId: null } });
    expect(all.body.data.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('crear un usuario enciende el turno propio solo si es barbero', async () => {
    const create = (role, email) => run('post', '/', { body: { email, role, password: 'clave-segura-1' }, user: { id: 'a1', role: 'admin', branchId: null } }, usersRouter);
    expect((await create('cashier', 'caja@prueba.test')).code).toBe(201);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    db.user.count.mockResolvedValueOnce(2);
    expect((await create('barber', 'barbero@prueba.test')).code).toBe(201);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.company.update.mock.calls.at(-1)[0].data.settings.salon).toEqual({ barberOwnShift: true });
  });

  it('cerrar una presencia olvidada: pone checkOutAt y no toca el turno', async () => {
    state.presence = [
      { id: 'p1', companyId: 'c1', branchId: 'bA', userId: 'u1', shiftId: 's1', checkOutAt: null },
      { id: 'p3', companyId: 'c2', branchId: 'bX', userId: 'u3', checkOutAt: null },
    ];
    state.shifts = [{ id: 's1', status: 'open' }];
    const res = await run('post', '/presence/:id/close', { params: { id: 'p1' }, user: { id: 'a1', role: 'admin', branchId: null } });
    expect(res.body.presence.checkOutAt).toBeInstanceOf(Date);
    expect(db.cashShift.update).not.toHaveBeenCalled();
    expect(state.shifts[0].status).toBe('open');
    // de otra empresa o de otra sucursal: 404
    expect((await run('post', '/presence/:id/close', { params: { id: 'p3' }, user: { id: 'a1', role: 'admin', branchId: null } })).code).toBe(404);
    state.presence[0].checkOutAt = null;
    expect((await run('post', '/presence/:id/close', { params: { id: 'p1' }, user: { id: 'm1', role: 'manager', branchId: 'bB' } })).code).toBe(404);
  });
});
