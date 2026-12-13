import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middleware/auth.js';
import { rolesFor } from '../permissions.js';

const router = Router();
const sessions = new Map();
const staleAfter = 30_000;
const sessionLifetime = 4 * 60 * 60 * 1000;
const openDisplay = authorize(...rolesFor('orders'));
const price = z.number().finite().min(0).max(9999999999.99);
const snapshot = z.object({
  lines: z.array(z.object({ name: z.string().trim().max(160), quantity: z.number().positive().max(100000), total: price })).max(100),
  currency: z.string().regex(/^[A-Z]{3}$/), total: price, tax: price,
});

function readSession(token) {
  const session = sessions.get(token);
  if (session?.expiresAt > Date.now()) return session;
  sessions.delete(token);
  return null;
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/live', (req, res) => {
  const session = readSession(req.get('Authorization')?.replace(/^Bearer /, ''));
  if (!session) return res.status(404).json({ error: 'Pantalla no disponible' });
  res.json({ cart: Date.now() - session.updatedAt < staleAfter ? session.cart : null });
});

router.post('/', authenticate, openDisplay, (req, res) => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  if (sessions.size >= 1000) return res.status(503).json({ error: 'No hay sesiones de pantalla disponibles' });
  const token = randomBytes(24).toString('base64url');
  sessions.set(token, { owner: req.user.id, companyId: req.companyId, expiresAt: now + sessionLifetime, updatedAt: 0, revision: 0, cart: null });
  res.status(201).json({ token });
});

router.put('/', authenticate, openDisplay, (req, res, next) => {
  try {
    const { token, revision, cart } = z.object({
      token: z.string().length(32), revision: z.number().int().positive(), cart: snapshot.nullable(),
    }).parse(req.body);
    const session = readSession(token);
    if (!session || session.owner !== req.user.id || session.companyId !== req.companyId) {
      return res.status(404).json({ error: 'Pantalla no disponible' });
    }
    if (revision > session.revision) {
      Object.assign(session, { revision, cart, updatedAt: Date.now(), expiresAt: Date.now() + sessionLifetime });
    }
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.post('/close', authenticate, openDisplay, (req, res) => {
  const token = req.body?.token;
  const session = readSession(token);
  if (session?.owner === req.user.id && session.companyId === req.companyId) sessions.delete(token);
  res.json({ success: true });
});

export default router;
