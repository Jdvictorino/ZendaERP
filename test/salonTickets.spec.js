// @vitest-environment node
// Salón: fila, agenda y ciclo del turno (rutas de routes/salon.js). Prisma falso en memoria.
import { vi } from 'vitest';

const state = { branches: [], presence: [], tickets: [], users: [], products: [], customers: [] };
// Igualdad (fechas por valor), in / not / lt / gte, más OR y NOT
const cond = (val, c) => {
  if (c instanceof Date) return val instanceof Date && +val === +c;
  if (c === null || typeof c !== 'object') return val === c;
  return Object.entries(c).every(([op, x]) =>
    op === 'in' ? x.includes(val) : op === 'not' ? !cond(val, x) : op === 'lt' ? val < x : op === 'gte' ? val >= x : false);
};
const match = (row, where = {}) => Object.entries(where).every(([k, v]) =>
  k === 'OR' ? v.some((w) => match(row, w)) : k === 'NOT' ? !match(row, v) : cond(row[k] ?? null, v));
const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row || null);
let seq = 0;
const db = {
  branch: { findFirst: vi.fn(async ({ where, select }) => pick(state.branches.find((b) => match(b, where)), select)) },
  customer: { findFirst: vi.fn(async ({ where }) => state.customers.find((c) => match(c, where)) || null) },
  user: {
    findMany: vi.fn(async ({ where, select }) => state.users.filter((u) => match(u, where)).map((u) => pick(u, select))),
    count: vi.fn(async ({ where }) => state.users.filter((u) => match(u, where)).length),
  },
  product: { findMany: vi.fn(async ({ where, select }) => state.products.filter((p) => match(p, where)).map((p) => pick(p, select))) },
  staffPresence: {
    findFirst: vi.fn(async ({ where }) => state.presence.find((p) => match(p, where)) || null),
    findMany: vi.fn(async ({ where }) => state.presence.filter((p) => match(p, where))),
    update: vi.fn(async ({ where, data }) => Object.assign(state.presence.find((p) => p.id === where.id), data)),
  },
  cashShift: { findFirst: vi.fn(async () => null) },
  ecfSequence: { findMany: vi.fn(async ({ where, select }) => (state.ecfSequences || []).filter((q) => match(q, where)).map((q) => pick(q, select))) },
  company: { findUnique: vi.fn(async () => ({ settings: {} })) },
  serviceTicket: {
    findMany: vi.fn(async ({ where }) => state.tickets.filter((t) => match(t, where))),
    findFirst: vi.fn(async ({ where }) => state.tickets.find((t) => match(t, where)) || null),
    findUnique: vi.fn(async ({ where }) => state.tickets.find((t) => t.id === where.id) || null),
    aggregate: vi.fn(async ({ where }) => ({ _max: { number: Math.max(0, ...state.tickets.filter((t) => match(t, where)).map((t) => t.number)) || null } })),
    create: vi.fn(async ({ data }) => {
      const t = { id: `t${++seq}`, status: 'waiting', origin: 'caja', arrivedAt: new Date(), startedAt: null, finishedAt: null, ...data };
      state.tickets.push(t);
      return t;
    }),
    updateMany: vi.fn(async ({ where, data }) => {
      const rows = state.tickets.filter((t) => match(t, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    }),
  },
  $queryRaw: vi.fn(async () => []),
};
db.$transaction = vi.fn(async (fn) => fn(db));
vi.mock('../backend/src/db.js', () => ({ default: db }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));

const { default: router } = await import('../backend/src/routes/salon.js');
const handler = (method, path) => router.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack.at(-1).handle;

const CASHIER = { id: 'c-1', role: 'cashier', branchId: 'bA' };
const BARBER = { id: 'u1', role: 'barber', branchId: 'bA' };
async function run(method, path, req = {}) {
  const res = { code: 200, json: (b) => { res.body = b; return res; }, status: (c) => { res.code = c; return res; } };
  // Los httpError van al manejador de errores con su status
  const nextFn = (e) => { if (!e?.status) throw e; res.code = e.status; res.body = { error: e.message }; };
  await handler(method, path)({ query: {}, body: {}, params: {}, companyId: 'c1', user: CASHIER, ...req }, res, nextFn);
  return res;
}

const NOW = new Date('2026-12-08T14:00:00Z'); // 10:00 en RD
const at = (hhmm, day = '2026-12-08') => new Date(`${day}T${hhmm}:00-04:00`);
const ticket = (o) => ({ id: `t${++seq}`, companyId: 'c1', branchId: 'bA', dayKey: '2026-12-08', number: 1, customerName: 'X', barberId: null, services: [], durationMinutes: 30, status: 'waiting', scheduledAt: null, arrivedAt: at('09:00'), startedAt: null, finishedAt: null, ...o });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  state.branches = [
    { id: 'bA', companyId: 'c1', name: 'Centro', isDefault: true },
    { id: 'bB', companyId: 'c1', name: 'Norte', isDefault: false },
  ];
  state.presence = [{ id: 'p1', companyId: 'c1', branchId: 'bA', userId: 'u1', checkOutAt: null }];
  state.users = [
    { id: 'u1', companyId: 'c1', role: 'barber', status: 'active', branchId: 'bA', firstName: 'Ana', lastName: 'Pérez' },
    { id: 'u2', companyId: 'c1', role: 'barber', status: 'active', branchId: 'bA', firstName: 'Beto', lastName: null },
  ];
  state.products = [
    { id: 'corte', companyId: 'c1', name: 'Corte', isService: true, status: 'active', durationMinutes: 30, salePrice: 300, costPrice: 50, taxRate: 18, unit: 'unidad', allowFractions: false, imageUrl: null },
    { id: 'barba', companyId: 'c1', name: 'Barba', isService: true, status: 'active', durationMinutes: 15, salePrice: 150, costPrice: 20, taxRate: 18, unit: 'unidad', allowFractions: false, imageUrl: null },
    { id: 'gel', companyId: 'c1', name: 'Gel', isService: false, status: 'active', durationMinutes: null, salePrice: 200, costPrice: 90, taxRate: 18, unit: 'unidad', allowFractions: false, imageUrl: null },
  ];
  state.customers = [{ id: 'cli1', companyId: 'c1' }, { id: 'ajeno', companyId: 'c2' }];
  state.tickets = [];
});
afterEach(() => vi.useRealTimers());

describe('POST /tickets', () => {
  const create = (body) => run('post', '/tickets', { body: { customerName: 'Juan', services: [{ productId: 'corte' }], barberId: null, ...body } });

  it('numera 1, 2, 3 en el día y una cita para mañana empieza en 1 con el día de la cita', async () => {
    const labels = [];
    for (let i = 0; i < 3; i++) labels.push((await create()).body.label);
    expect(labels).toEqual(['A-001', 'A-002', 'A-003']);
    const tomorrow = await create({ barberId: 'u1', scheduledAt: at('09:00', '2026-12-09').toISOString() });
    expect(tomorrow.code).toBe(201);
    expect(tomorrow.body).toMatchObject({ dayKey: '2026-12-09', number: 1, label: 'A-001', branchId: 'bA', companyId: 'c1' });
    expect(db.$queryRaw).toHaveBeenCalledTimes(4);
  });

  it('guarda la foto de los servicios y la duración por cantidad', async () => {
    const res = await create({ services: [{ productId: 'corte', quantity: 2 }, { productId: 'barba', barberId: 'u2' }] });
    expect(res.body.services).toEqual([
      { productId: 'corte', name: 'Corte', durationMinutes: 30, quantity: 2, barberId: null },
      { productId: 'barba', name: 'Barba', durationMinutes: 15, quantity: 1, barberId: 'u2' },
    ]);
    expect(res.body.durationMinutes).toBe(75);
  });

  it('un producto que no es servicio: 400', async () => {
    const res = await create({ services: [{ productId: 'gel' }] });
    expect(res.code).toBe(400);
    expect(state.tickets).toHaveLength(0);
  });

  it('un cliente de otra empresa: 400 "Cliente no encontrado"', async () => {
    const res = await create({ customerId: 'ajeno' });
    expect(res.code).toBe(400);
    expect(res.body.error).toBe('Cliente no encontrado');
    expect((await create({ customerId: 'cli1' })).code).toBe(201);
  });

  it('un barbero de otra sucursal: 400; uno sin sucursal fija sirve si está presente aquí', async () => {
    state.users.push({ id: 'u3', companyId: 'c1', role: 'barber', status: 'active', branchId: 'bB' }, { id: 'u4', companyId: 'c1', role: 'barber', status: 'active', branchId: null });
    const other = await create({ barberId: 'u3' });
    expect(other.code).toBe(400);
    expect(other.body.error).toBe('Ese barbero no es de esta sucursal');
    expect((await create({ services: [{ productId: 'corte', barberId: 'u3' }] })).code).toBe(400);
    expect((await create({ barberId: 'u4' })).code).toBe(400);
    state.presence.push({ id: 'p4', companyId: 'c1', branchId: 'bA', userId: 'u4', checkOutAt: null });
    expect((await create({ barberId: 'u4' })).code).toBe(201);
    expect(state.tickets).toHaveLength(1);
  });

  it('una cita que choca con otra del mismo barbero: 409 con el número de la otra', async () => {
    state.tickets.push(ticket({ number: 4, barberId: 'u1', scheduledAt: at('11:00'), durationMinutes: 30 }));
    const res = await create({ barberId: 'u1', scheduledAt: at('11:15').toISOString() });
    expect(res.code).toBe(409);
    expect(res.body.error).toBe('El barbero ya tiene una cita a esa hora (A-004)');
    // justo al terminar la otra no choca
    expect((await create({ barberId: 'u1', scheduledAt: at('11:30').toISOString() })).code).toBe(201);
  });
});

describe('PATCH /tickets/:id', () => {
  it('un cajero de otra sucursal recibe 404', async () => {
    state.tickets.push(ticket({ id: 'x', branchId: 'bB' }));
    const res = await run('patch', '/tickets/:id', { params: { id: 'x' }, body: { status: 'cancelled' } });
    expect(res.code).toBe(404);
    expect(state.tickets[0].status).toBe('waiting');
  });

  it('en servicio o terminado: solo gerencia lo cancela, y nada más; uno cobrado nunca (409)', async () => {
    const MANAGER = { id: 'm-1', role: 'manager', branchId: 'bA' };
    const cancel = (id, user, body = { status: 'cancelled' }) => run('patch', '/tickets/:id', { params: { id }, user, body });
    state.tickets.push(ticket({ id: 'x', status: 'in_service', barberId: 'u1' }), ticket({ id: 'y', number: 2, status: 'done', barberId: 'u1' }),
      ticket({ id: 'z', number: 3, status: 'charged', invoiceId: 'inv1' }));
    for (const user of [CASHIER, BARBER]) expect((await cancel('x', user)).code).toBe(403);
    expect((await cancel('x', MANAGER, { barberId: 'u2' })).code).toBe(409);
    expect((await cancel('y', MANAGER, { status: 'no_show' })).code).toBe(409);
    expect(state.tickets.map((t) => t.status)).toEqual(['in_service', 'done', 'charged']);
    expect((await cancel('x', MANAGER)).code).toBe(200);
    expect(db.serviceTicket.updateMany.mock.calls.at(-1)[0].where).toEqual({ id: 'x', status: 'in_service', invoiceId: null });
    expect((await cancel('y', { id: 'a-1', role: 'admin', branchId: null })).code).toBe(200);
    expect(state.tickets.map((t) => t.status)).toEqual(['cancelled', 'cancelled', 'charged']);
    const charged = await cancel('z', MANAGER);
    expect(charged.code).toBe(409);
    expect(charged.body.error).toBe('Un turno cobrado no se puede cancelar');
  });

  it('cancelar uno terminado que se cobra a la vez: 409 y no se toca', async () => {
    state.tickets.push(ticket({ id: 'y', status: 'done' }));
    db.serviceTicket.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await run('patch', '/tickets/:id', { params: { id: 'y' }, user: { id: 'm-1', role: 'manager', branchId: 'bA' }, body: { status: 'cancelled' } })).code).toBe(409);
  });

  it('mover una cita sobre otra del barbero: 409; a una hora libre se guarda', async () => {
    state.tickets.push(ticket({ id: 'a', number: 1, barberId: 'u1', scheduledAt: at('11:00') }), ticket({ id: 'b', number: 2, barberId: 'u1', scheduledAt: at('12:00') }));
    const clash = await run('patch', '/tickets/:id', { params: { id: 'b' }, body: { scheduledAt: at('11:10').toISOString() } });
    expect(clash.code).toBe(409);
    expect(clash.body.error).toBe('El barbero ya tiene una cita a esa hora (A-001)');
    const ok = await run('patch', '/tickets/:id', { params: { id: 'b' }, body: { scheduledAt: at('13:00').toISOString() } });
    expect(ok.code).toBe(200);
    expect(state.tickets[1].scheduledAt).toEqual(at('13:00'));
  });
});

describe('PATCH a otro día', () => {
  it('mover una cita a otro día toma el número de ese día', async () => {
    state.tickets.push(ticket({ id: 'a', number: 5, barberId: 'u1', scheduledAt: at('11:00') }), ticket({ id: 'm', dayKey: '2026-12-09', number: 1, barberId: 'u2', scheduledAt: at('09:00', '2026-12-09') }));
    const res = await run('patch', '/tickets/:id', { params: { id: 'a' }, body: { scheduledAt: at('15:00', '2026-12-09').toISOString() } });
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ dayKey: '2026-12-09', number: 2, label: 'A-002' });
  });
});

describe('GET /queue', () => {
  it('pasa a no_show los que esperan de días anteriores y arma barberos, sin asignar, por cobrar y citas de ausentes', async () => {
    state.tickets.push(
      ticket({ id: 'old', dayKey: '2026-12-07', number: 9 }),
      ticket({ id: 'w1', number: 1, barberId: 'u1', arrivedAt: at('09:50') }),
      ticket({ id: 'free', number: 2, arrivedAt: at('09:40') }),
      ticket({ id: 'appt2', number: 3, barberId: 'u2', scheduledAt: at('09:30') }),
      ticket({ id: 'done', number: 4, barberId: 'u1', status: 'done' }),
    );
    const res = await run('get', '/queue');
    expect(state.tickets[0].status).toBe('no_show');
    expect(res.body.barbers.map((b) => [b.id, b.name, b.present])).toEqual([['u1', 'Ana Pérez', true], ['u2', 'Beto', false]]);
    expect(res.body.barbers[0].queue.map((t) => [t.id, t.label, t.waitMinutes])).toEqual([['free', 'A-002', 0], ['w1', 'A-001', 30]]);
    expect(res.body.unassigned.map((t) => t.id)).toEqual(['free']);
    expect(res.body.toCharge.map((t) => t.id)).toEqual(['done']);
    expect(res.body.branchBarbers.map((b) => b.id)).toEqual(['u1', 'u2']); // todos los de la sucursal, presentes o no
    expect(res.body.absentAppointments.map((t) => [t.id, t.late])).toEqual([['appt2', true]]);
  });

  it('appointments: las citas del día con hora, futuras incluidas, sin canceladas ni las de sin hora', async () => {
    state.tickets.push(
      ticket({ id: 'fut', number: 1, barberId: 'u2', scheduledAt: at('15:00') }),
      ticket({ id: 'any', number: 2, scheduledAt: at('11:00') }),
      ticket({ id: 'canc', number: 3, barberId: 'u1', scheduledAt: at('12:00'), status: 'cancelled' }),
      ticket({ id: 'walk', number: 4, barberId: 'u1' }),
      ticket({ id: 'tom', dayKey: '2026-12-09', number: 1, scheduledAt: at('09:00', '2026-12-09') }),
    );
    const res = await run('get', '/queue');
    expect(res.body.appointments.map((t) => [t.id, t.label, t.late])).toEqual([['fut', 'A-001', false], ['any', 'A-002', false]]);
  });

  it('otro día: sin "Barbero ausente" (la presencia de ahora no cuenta para mañana)', async () => {
    state.tickets.push(ticket({ id: 'tom', dayKey: '2026-12-09', barberId: 'u2', scheduledAt: at('09:00', '2026-12-09') }));
    const res = await run('get', '/queue', { query: { date: '2026-12-09' } });
    expect(res.body.absentAppointments).toEqual([]);
    expect(res.body.barbers.map((b) => b.id)).toEqual(['u1', 'u2']);
  });

  it('un turno en servicio de un barbero que ya salió sigue en el tablero', async () => {
    state.users.push({ id: 'u4', companyId: 'c1', role: 'barber', status: 'active', branchId: null, firstName: 'Ciro' });
    state.tickets.push(ticket({ id: 'run', status: 'in_service', barberId: 'u4', dayKey: '2026-12-07' }));
    const res = await run('get', '/queue');
    const ciro = res.body.barbers.find((b) => b.id === 'u4');
    expect(ciro).toMatchObject({ present: false, queue: [] });
    expect(ciro.inService.id).toBe('run');
  });

  it('una sucursal fuera del alcance del cajero: 404', async () => {
    expect((await run('get', '/queue', { query: { branchId: 'bB' } })).code).toBe(404);
  });
});

describe('POST /tickets/next', () => {
  const next = () => run('post', '/tickets/next', { user: BARBER });

  it('si otro barbero toma el primero (cuenta 0), toma el segundo', async () => {
    state.tickets.push(ticket({ id: 'first', arrivedAt: at('09:10') }), ticket({ id: 'second', number: 2, arrivedAt: at('09:20') }));
    db.serviceTicket.updateMany.mockImplementationOnce(async ({ where }) => {
      expect(where).toEqual({ id: 'first', status: 'waiting', barberId: null });
      Object.assign(state.tickets[0], { status: 'in_service', barberId: 'u2' });
      return { count: 0 };
    });
    const res = await next();
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ id: 'second', status: 'in_service', barberId: 'u1', startedAt: NOW, label: 'A-002' });
    expect(state.tickets[1]).toMatchObject({ status: 'in_service', barberId: 'u1' });
  });

  it('el único de un turno en servicio (P2002, doble toque) responde 409', async () => {
    state.tickets.push(ticket({ id: 'x' }));
    const p2002 = async () => { throw Object.assign(new Error('unique'), { code: 'P2002' }); };
    db.serviceTicket.updateMany.mockImplementationOnce(p2002);
    const res = await next();
    expect(res.code).toBe(409);
    expect(res.body.error).toBe('Termina el turno en curso primero');
    db.serviceTicket.updateMany.mockImplementationOnce(p2002);
    const start = await run('post', '/tickets/:id/start', { params: { id: 'x' }, body: { barberId: 'u2' } });
    expect(start.code).toBe(409);
    expect(start.body.error).toBe('Termina el turno en curso primero');
  });

  it('un turno reasignado a otro barbero entre la lectura y el cambio no se toma', async () => {
    state.tickets.push(ticket({ id: 'x' }));
    db.serviceTicket.findMany.mockImplementationOnce(async () => [{ ...state.tickets[0] }]);
    state.tickets[0].barberId = 'u2';
    expect((await next()).code).toBe(404);
    expect(state.tickets[0].status).toBe('waiting');
  });

  it('sin entrada: 409; con uno en servicio: 409; sin nadie: 404', async () => {
    state.presence = [];
    expect((await next()).body.error).toBe('Marca tu entrada primero');
    state.presence = [{ id: 'p1', companyId: 'c1', branchId: 'bA', userId: 'u1', checkOutAt: null }];
    expect((await next()).body).toEqual({ error: 'No hay nadie en tu fila' });
    state.tickets.push(ticket({ status: 'in_service', barberId: 'u1' }));
    const busy = await next();
    expect(busy.code).toBe(409);
    expect(busy.body.error).toBe('Termina el turno en curso primero');
  });
});

describe('start, finish, my-queue y catálogo', () => {
  it('un barbero no termina el turno de otro: 403', async () => {
    state.tickets.push(ticket({ id: 'x', status: 'in_service', barberId: 'u2' }));
    const res = await run('post', '/tickets/:id/finish', { params: { id: 'x' }, user: BARBER });
    expect(res.code).toBe(403);
    expect(state.tickets[0].status).toBe('in_service');
    const own = await run('post', '/tickets/:id/finish', { params: { id: 'x' }, user: { ...BARBER, id: 'u2' } });
    expect(own.code).toBe(200);
    expect(state.tickets[0]).toMatchObject({ status: 'done', finishedAt: NOW });
  });

  it('una cita de otro día no se empieza: 409', async () => {
    state.tickets.push(ticket({ id: 'x', dayKey: '2026-12-15', scheduledAt: at('10:00', '2026-12-15') }));
    for (const req of [{ user: BARBER }, { body: { barberId: 'u2' } }]) {
      const res = await run('post', '/tickets/:id/start', { params: { id: 'x' }, ...req });
      expect(res.code).toBe(409);
      expect(res.body.error).toBe('Esa cita no es de hoy');
    }
    expect(state.tickets[0].status).toBe('waiting');
  });

  it('un barbero no empieza el turno de otro barbero: 403', async () => {
    state.tickets.push(ticket({ id: 'x', barberId: 'u2' }));
    const res = await run('post', '/tickets/:id/start', { params: { id: 'x' }, user: BARBER });
    expect(res.code).toBe(403);
    expect(state.tickets[0].status).toBe('waiting');
  });

  it('la caja empieza un turno con el barbero elegido', async () => {
    state.tickets.push(ticket({ id: 'x' }));
    expect((await run('post', '/tickets/:id/start', { params: { id: 'x' } })).code).toBe(400);
    const res = await run('post', '/tickets/:id/start', { params: { id: 'x' }, body: { barberId: 'u2' } });
    expect(res.code).toBe(200);
    expect(state.tickets[0]).toMatchObject({ status: 'in_service', barberId: 'u2', startedAt: NOW });
  });

  it('my-queue: su turno en curso, su fila con espera y sus terminados', async () => {
    state.tickets.push(
      ticket({ id: 'cur', status: 'in_service', barberId: 'u1', startedAt: at('09:50'), durationMinutes: 30 }),
      ticket({ id: 'w', number: 2 }),
      ticket({ id: 'd', number: 3, status: 'done', barberId: 'u1' }),
      ticket({ id: 'other', number: 4, status: 'done', barberId: 'u2' }),
    );
    const res = await run('get', '/my-queue', { user: BARBER });
    expect(res.body.inService.id).toBe('cur');
    expect(res.body.queue.map((t) => [t.id, t.waitMinutes])).toEqual([['w', 20]]);
    expect(res.body.toCharge.map((t) => t.id)).toEqual(['d']);
  });

  it('/catalog solo ofrece el perfil fiscal del cliente en un turno propio y listo para cobrar', async () => {
    const own = ticket({ barberId: 'u1', status: 'done', customerId: 'cli1' });
    const foreign = ticket({ barberId: 'u2', status: 'done', customerId: 'cli1' });
    state.tickets = [own, foreign];
    Object.assign(state.customers[0], { taxpayerType: 'zona_franca', status: 'active', category: 'VIP', rnc: '131000002', exemptionNumber: 'SECRETO', exemptionExpiresAt: '2027-12-08' });
    state.products[0].categoryPrices = [{ category: 'VIP', minQuantity: 2, price: 230 }];
    const ready = await run('get', '/catalog', { user: BARBER, query: { ticketId: own.id } });
    expect(ready.body.billing).toEqual({ taxpayerType: 'zona_franca', category: 'VIP', discountPercent: 0, exempt: true });
    expect(ready.body.data[0].categoryPrices).toEqual(state.products[0].categoryPrices);
    expect(JSON.stringify(ready.body)).not.toMatch(/131000002|SECRETO/);
    expect((await run('get', '/catalog', { user: BARBER, query: { ticketId: foreign.id } })).code).toBe(404);
    expect((await run('get', '/catalog', { user: BARBER })).body.billing).toBeUndefined();
  });

  it('/catalog no devuelve el costo', async () => {
    const res = await run('get', '/catalog', { user: BARBER });
    expect(res.body.data).toHaveLength(3);
    expect(res.body.data[0]).toEqual({ id: 'corte', name: 'Corte', price: 300, taxRate: 18, isService: true, durationMinutes: 30, unit: 'unidad', allowFractions: false, imageUrl: null, needsChoice: false });
    res.body.data.forEach((p) => expect(p).not.toHaveProperty('costPrice'));
  });

  it('/catalog marca los productos con variantes y trae el e-CF de la empresa con sus secuencias activas', async () => {
    state.products[2]._count = { variants: 2 };
    state.ecfSequences = [
      { id: 's1', companyId: 'c1', tipoEcf: 'E32', estado: 'activa', secuencial: 5, rangoHasta: 100, nombre: 'Consumo' },
      { id: 's2', companyId: 'c1', tipoEcf: 'E31', estado: 'agotada', secuencial: 9, rangoHasta: 9, nombre: 'Crédito' },
      { id: 's3', companyId: 'c2', tipoEcf: 'E32', estado: 'activa', secuencial: 1, rangoHasta: 0, nombre: 'Ajena' },
    ];
    db.company.findUnique.mockResolvedValueOnce({ ecfEnabled: true });
    const res = await run('get', '/catalog', { user: BARBER });
    expect(res.body.data.map((p) => p.needsChoice)).toEqual([false, false, true]);
    expect(res.body.ecf).toEqual({ enabled: true, sequences: [{ tipoEcf: 'E32', estado: 'activa', secuencial: 5, rangoHasta: 100 }] });
    expect(db.company.findUnique).toHaveBeenLastCalledWith({ where: { id: 'c1' }, select: { ecfEnabled: true } });
    state.ecfSequences = [];
  });
});

describe('salida del barbero', () => {
  beforeEach(() => {
    state.tickets.push(ticket({ id: 'walk', barberId: 'u1' }), ticket({ id: 'appt', number: 2, barberId: 'u1', scheduledAt: at('11:00') }));
  });
  it('check-out: el cliente sin cita queda en primero libre y la cita se queda con él', async () => {
    const res = await run('post', '/check-out', { user: BARBER });
    expect(res.code).toBe(200);
    expect(state.tickets.map((t) => t.barberId)).toEqual([null, 'u1']);
    expect(db.$transaction).toHaveBeenCalled();
  });
  it('cerrar la presencia olvidada hace lo mismo', async () => {
    await run('post', '/presence/:id/close', { params: { id: 'p1' }, user: { id: 'a1', role: 'admin', branchId: null } });
    expect(state.tickets.map((t) => t.barberId)).toEqual([null, 'u1']);
  });
});
