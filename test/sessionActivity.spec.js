// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { IDLE_TIMEOUT_MS, allowsSession, recordSessionActivity } from '../backend/src/services/sessionActivity.js';

const { findFirst, updateMany } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn()
}));
vi.mock('../backend/src/db.js', () => ({ default: { refreshToken: { findFirst, updateMany } } }));

beforeEach(() => {
  findFirst.mockReset();
  updateMany.mockReset();
});

it('verifica el propietario y la ventana de actividad de una sesión', async () => {
  findFirst.mockResolvedValueOnce(null);
  expect(await allowsSession({ sessionId: 'sesion', userId: 'usuario' })).toBe(false);
  const { where } = findFirst.mock.calls[0][0];
  expect(where).toMatchObject({ id: 'sesion', userId: 'usuario' });
  expect(where.expiresAt.gt.getTime() - where.lastActivityAt.gt.getTime()).toBe(IDLE_TIMEOUT_MS);
  expect(await allowsSession({ userId: 'usuario' })).toBe(false);
  expect(findFirst).toHaveBeenCalledTimes(1);
});

it('solo registra actividad si el aviso es más reciente y la sesión sigue vigente', async () => {
  const now = new Date('2026-12-11T21:00:00Z');
  updateMany.mockResolvedValueOnce({ count: 1 });
  expect(await recordSessionActivity('sesion', 'usuario', now)).toBe(true);
  expect(updateMany).toHaveBeenCalledWith({
    where: {
      id: 'sesion', userId: 'usuario', expiresAt: { gt: now },
      lastActivityAt: { gt: new Date(now.getTime() - IDLE_TIMEOUT_MS), lt: now }
    },
    data: { lastActivityAt: now }
  });
});
