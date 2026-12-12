import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { denyLimited } from '../services/branchScope.js';

const router = Router();
const querySchema = z.object({
  entity: z.enum(['settings', 'user', 'product', 'customer', 'supplier', 'purchase', 'invoice']).optional(),
  before: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

router.get('/', authenticate, authorize('admin', 'manager'), denyLimited, async (req, res, next) => {
  try {
    const { entity, before, limit } = querySchema.parse(req.query);
    const where = { companyId: req.companyId, ...(entity ? { entity } : {}) };
    if (before) {
      const cursor = await prisma.companyChange.findFirst({
        where: { ...where, id: before },
        select: { id: true, createdAt: true }
      });
      if (!cursor) return res.status(400).json({ error: 'La página del historial ya no está disponible.' });
      where.OR = [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } }
      ];
    }
    const rows = await prisma.companyChange.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true, entity: true, recordId: true, recordName: true,
        action: true, actorId: true, actorName: true, changes: true, createdAt: true
      }
    });
    const data = rows.slice(0, limit);
    res.set('Cache-Control', 'private, no-store');
    res.json({ data, next: rows.length > limit ? data.at(-1).id : null });
  } catch (error) {
    next(error);
  }
});

export default router;
