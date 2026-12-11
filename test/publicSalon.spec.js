// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  branch: { findFirst: vi.fn() },
  user: { findMany: vi.fn() },
  serviceTicket: { findMany: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  product: { findMany: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));
vi.mock('../backend/src/db.js', () => ({ default: db }));

import router from '../backend/src/routes/publicSalon.js';

const token = 'a'.repeat(48);
const id = '11111111-1111-4111-8111-111111111111';
const serviceId = '22222222-2222-4222-8222-222222222222';
const scope = { branchId: 'b1', companyId: 'c1' };
const salon = { id: 'b1', companyId: 'c1', name: 'Centro', company: { settings: { salon: { enabled: true } } } };
const service = { id: serviceId, name: 'Corte', durationMinutes: 15, imageUrl: '/foto.webp' };
let nextIp = 0;

async function request(method, path, fields = {}) {
  const res = { code: 200, headers: {}, set(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  const req = { method: method.toUpperCase(), ip: 'test-' + (++nextIp), ...fields, params: { token, id, ...fields.params } };
  const error = (err) => {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  };
  let next = false;
  await router.stack[0].handle(req, res, (err) => { if (err) error(err); else next = true; });
  if (next) await router.stack.find((layer) => layer.route?.path === path && layer.route.methods[method]).route.stack[0].handle(req, res, error);
  return res;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.branch.findFirst.mockResolvedValue(salon);
  db.user.findMany.mockResolvedValue([]);
  db.product.findMany.mockResolvedValue([service]);
  db.serviceTicket.findMany.mockResolvedValue([]);
  db.serviceTicket.findFirst.mockResolvedValue(null);
  db.serviceTicket.aggregate.mockResolvedValue({ _max: { number: 3 } });
  db.serviceTicket.create.mockResolvedValue({ id, number: 4, status: 'waiting' });
  db.serviceTicket.updateMany.mockResolvedValue({ count: 1 });
  db.$transaction.mockImplementation((fn) => fn(db));
  db.$queryRaw.mockResolvedValue([{ count: 0 }]);
});

describe('Fila pública del salón', () => {
  it('solo resuelve una sucursal activa por su token, sin devolver identificadores internos', async () => {
    const res = await request('get', '/:token');
    expect(db.branch.findFirst.mock.calls[0][0].where).toEqual({ publicQueueToken: token, isActive: true });
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.body).toMatchObject({ branch: 'Centro', barbers: [] });
    expect(res.body).not.toHaveProperty('companyId');
    expect((await request('get', '/:token', { params: { token: 'viejo' } })).code).toBe(404);
  });

  it('rechaza una empresa bloqueada sin aplicar cambios', async () => {
    db.branch.findFirst.mockResolvedValueOnce({ ...salon, company: { ...salon.company, settings: { ...salon.company.settings, billingPolicy: { blockMode: 'hard' } }, billingStatus: 'blocked' } });
    expect((await request('post', '/:token/tickets')).code).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('registra en la sucursal del token y normaliza el teléfono bajo bloqueo', async () => {
    const res = await request('post', '/:token/tickets', { body: { name: 'María Pérez', phone: '+1 (829) 555-0102', services: [serviceId], companyId: 'otra' } });
    expect(res.code).toBe(201);
    expect(res.body).toEqual({ id, number: 'A-004', status: 'waiting' });
    expect(db.serviceTicket.create.mock.calls[0][0].data).toMatchObject({ ...scope, customerPhone: '8295550102', origin: 'puerta', durationMinutes: 15 });
    expect(db.$queryRaw).toHaveBeenCalledTimes(3);
  });

  it('rechaza la tercera solicitud del teléfono y a un barbero ausente', async () => {
    const body = { name: 'María Pérez', phone: '8095550102', services: [serviceId] };
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 2 }]);
    expect((await request('post', '/:token/tickets', { body })).code).toBe(409);
    expect((await request('post', '/:token/tickets', { body: { ...body, barberId: id } })).code).toBe(409);
    expect(db.serviceTicket.create).not.toHaveBeenCalled();
  });

  it('cancela solo un turno público de esa sucursal que siga esperando', async () => {
    expect((await request('delete', '/:token/tickets/:id')).code).toBe(200);
    expect(db.serviceTicket.updateMany.mock.calls[0][0].where).toMatchObject({ ...scope, id, origin: 'puerta', status: 'waiting' });
    db.serviceTicket.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await request('delete', '/:token/tickets/:id')).code).toBe(409);
  });

  it('en la pantalla solo muestra el nombre abreviado y los turnos, sin teléfonos ni IDs', async () => {
    db.user.findMany.mockResolvedValueOnce([{ id: 'barber', firstName: 'Pedro', lastName: 'Martínez', photoUrl: '/barber.webp' }]);
    db.serviceTicket.findMany.mockResolvedValueOnce([{
      id, barberId: 'barber', status: 'in_service', number: 4, customerName: 'María Pérez',
      customerPhone: '8095550102', durationMinutes: 15, startedAt: new Date(), services: [{ name: 'Corte', productId: serviceId }],
    }]);
    const res = await request('get', '/:token/screen');
    expect(res.body.barbers[0]).toMatchObject({
      name: 'Pedro M.', photo: '/barber.webp', current: { number: 'A-004', client: 'María P.', service: 'Corte', image: '/foto.webp' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Pérez|Martínez|8095550102|11111111/);
  });

  it('limita a veinte peticiones por minuto antes de consultar la sucursal', async () => {
    for (let i = 0; i < 20; i += 1) expect((await request('get', '/:token', { ip: 'rate-test' })).code).toBe(200);
    expect((await request('get', '/:token', { ip: 'rate-test' })).code).toBe(429);
    expect(db.branch.findFirst).toHaveBeenCalledTimes(20);
  });
});
