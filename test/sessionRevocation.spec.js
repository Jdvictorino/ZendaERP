// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import jwt from '../backend/node_modules/jsonwebtoken/index.js';

const { deleteMany } = vi.hoisted(() => ({ deleteMany: vi.fn() }));
vi.mock('../backend/src/db.js', () => ({ default: { refreshToken: { deleteMany } } }));
const { authService } = await import('../backend/src/services/authService.js');

const secret = 'x'.repeat(40);
beforeEach(() => {
  vi.stubEnv('JWT_SECRET', secret);
  deleteMany.mockReset();
});

it('revoca solo la sesión que corresponde a la llave presentada', async () => {
  const refreshToken = jwt.sign({ userId: 'operador', type: 'refresh' }, secret);
  await authService.logout(undefined, refreshToken);
  expect(deleteMany).toHaveBeenCalledWith({
    where: { userId: 'operador', tokenHash: createHash('sha256').update(refreshToken).digest('hex') },
  });
});

it('rechaza un token de acceso o uno con firma inválida para revocar la sesión', async () => {
  const accessToken = jwt.sign({ userId: 'operador' }, secret);
  const invalidToken = jwt.sign({ userId: 'operador', type: 'refresh' }, 'otra-llave');
  await expect(authService.logout(undefined, accessToken)).rejects.toMatchObject({ status: 401 });
  await expect(authService.logout(undefined, invalidToken)).rejects.toMatchObject({ name: 'JsonWebTokenError' });
  expect(deleteMany).not.toHaveBeenCalled();
});

it('distingue renovaciones emitidas para la misma cuenta en el mismo segundo', () => {
  const user = { id: 'operador', companyId: 'empresa', role: 'cashier' };
  expect(authService.generateTokens(user).refreshToken).not.toBe(authService.generateTokens(user).refreshToken);
});
