import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { denyLimited } from '../services/branchScope.js';
import { auditedChange } from '../services/companyChange.js';
import { MAX_INTERNAL_NUMBER, NUMBER_SERIES, publicSeries, readInternalSeries, updateInternalSeries } from '../services/internalNumbering.js';

const router = Router();
const types = Object.keys(NUMBER_SERIES);
const patchSchema = z.array(z.object({
  type: z.enum(['sales', 'purchases', 'employees']),
  prefix: z.string().trim().toUpperCase().max(12).regex(/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/, 'Usa letras, números o guiones entre grupos.'),
  digits: z.number().int().min(1).max(12),
  next: z.string().refine(value => /^[0-9]{1,16}$/.test(value) && BigInt(value) >= 1n && BigInt(value) <= BigInt(MAX_INTERNAL_NUMBER), 'Escribe un consecutivo válido.'),
}).partial({ prefix: true, digits: true, next: true }))
  .min(1).max(3).refine(rows => new Set(rows.map(row => row.type)).size === rows.length);

router.get('/', authenticate, authorize('admin', 'manager'), denyLimited, async (req, res, next) => {
  try {
    const data = await Promise.all(types.map(async type => publicSeries(await readInternalSeries(prisma, req.companyId, type))));
    res.set('Cache-Control', 'private, no-store');
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

router.put('/', authenticate, authorize('admin'), denyLimited, async (req, res, next) => {
  try {
    const patches = patchSchema.parse(req.body);
    const data = await auditedChange(prisma, req, async tx => {
      const results = [];
      for (const patch of patches.sort((a, b) => a.type.localeCompare(b.type))) {
        const { before, after } = await updateInternalSeries(tx, req.companyId, patch);
        const changes = {};
        for (const [key, field] of [['prefix', 'numberingPrefix'], ['digits', 'numberingDigits'], ['next', 'numberingNext']]) {
          if (before[key] !== after[key]) changes[field] = { before: before[key], after: after[key] };
        }
        if (Object.keys(changes).length) {
          await tx.companyChange.create({
            data: {
              companyId: req.companyId, entity: 'settings', recordId: req.companyId,
              recordName: `Numeración · ${after.label}`, action: 'update',
              actorId: req.user.id,
              actorName: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || null,
              changes,
            }
          });
        }
        results.push(after);
      }
      return results;
    });
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

export default router;
