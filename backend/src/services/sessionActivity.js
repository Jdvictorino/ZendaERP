import prisma from '../db.js';

export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export function liveSessionWhere(sessionId, userId, now = new Date()) {
  return {
    id: sessionId,
    userId,
    expiresAt: { gt: now },
    lastActivityAt: { gt: new Date(now.getTime() - IDLE_TIMEOUT_MS) }
  };
}

export async function allowsSession(payload) {
  // Los JWT anteriores deben renovarse antes de volver a autorizar peticiones.
  if (typeof payload.sessionId !== 'string' || !payload.sessionId || typeof payload.userId !== 'string') return false;
  return Boolean(await prisma.refreshToken.findFirst({
    where: liveSessionWhere(payload.sessionId, payload.userId),
    select: { id: true }
  }));
}

export async function recordSessionActivity(sessionId, userId, now = new Date()) {
  const where = liveSessionWhere(sessionId, userId, now);
  // Impide reactivar sesiones vencidas y desordenar dos avisos simultáneos.
  where.lastActivityAt.lt = now;
  const { count } = await prisma.refreshToken.updateMany({ where, data: { lastActivityAt: now } });
  return count === 1 || Boolean(await prisma.refreshToken.findFirst({
    where: liveSessionWhere(sessionId, userId, now),
    select: { id: true }
  }));
}
