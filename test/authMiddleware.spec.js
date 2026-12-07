import { describe, it, expect, vi } from 'vitest';
import jwt from '../backend/node_modules/jsonwebtoken/index.js';

const findUnique = vi.fn();
vi.mock('../backend/src/db.js', () => ({ default: { user: { findUnique } } }));
process.env.JWT_SECRET = 'x'.repeat(40);
const { authenticate, optionalAuth } = await import('../backend/src/middleware/auth.js');

const reqWith = (payload) => ({ headers: { authorization: `Bearer ${jwt.sign(payload, process.env.JWT_SECRET)}` } });
const resMock = () => { const r = { status: vi.fn(() => r), json: vi.fn(() => r) }; return r; };

describe('el token de refresco no autentica', () => {
  it('authenticate responde 401', async () => {
    const res = resMock(); const next = vi.fn();
    await authenticate(reqWith({ userId: 'u', type: 'refresh' }), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });
  it('optionalAuth sigue sin usuario', async () => {
    const req = reqWith({ userId: 'u', type: 'refresh' }); const next = vi.fn();
    await optionalAuth(req, resMock(), next);
    expect(next).toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('el rol barbero solo usa la página de su celular', () => {
  const call = async (method, url, role = 'barber') => {
    findUnique.mockResolvedValueOnce({ id: 'b1', role, status: 'active', companyId: 'c1', company: {} });
    const req = { ...reqWith({ userId: 'b1' }), method, originalUrl: url };
    const res = resMock(); const next = vi.fn();
    await authenticate(req, res, next);
    return next.mock.calls.length ? 200 : res.status.mock.calls[0][0];
  };
  it('403 en facturas, clientes, productos, turnos y el resto de ajustes', async () => {
    for (const url of ['/api/invoices', '/api/customers?search=a', '/api/products', '/api/shifts', '/api/shifts/closings', '/api/settings/ncf']) {
      expect(await call('GET', url)).toBe(403);
    }
    expect(await call('POST', '/api/shifts/open')).toBe(403);
    expect(await call('PUT', '/api/settings')).toBe(403);
  });
  it('pasa en su página, el arranque de la app y el cierre de su turno', async () => {
    expect(await call('GET', '/api/salon/me')).toBe(200);
    expect(await call('POST', '/api/salon/check-in')).toBe(200);
    expect(await call('GET', '/api/auth/me')).toBe(200);
    expect(await call('GET', '/api/settings')).toBe(200);
    expect(await call('POST', '/api/shifts/s1/close')).toBe(200);
  });
  it('los demás roles no cambian', async () => {
    expect(await call('GET', '/api/invoices', 'cashier')).toBe(200);
  });
});
