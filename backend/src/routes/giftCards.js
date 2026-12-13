import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { rolesFor } from '../permissions.js';
import { generateGiftCardCode, giftCardAvailable, giftCardHash, giftCardValidThrough } from '../services/giftCards.js';
import { httpError } from '../services/ncfService.js';

const router = Router();
router.use(authenticate);

const summary = { id: true, lastFour: true, currency: true, faceValue: true, balance: true, notes: true, validThrough: true, activatedAt: true, voidedAt: true, createdAt: true };

router.get('/', authorize('admin'), async (req, res, next) => {
  try {
    res.json(await prisma.giftCard.findMany({ where: { companyId: req.companyId }, select: summary, orderBy: { createdAt: 'desc' } }));
  } catch (error) { next(error); }
});

router.post('/', authorize('admin'), async (req, res, next) => {
  try {
    const data = z.object({ amount: z.number().positive().max(9999999999.99).multipleOf(0.01), notes: z.string().trim().max(250).optional() }).parse(req.body);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { currency: true } });
    const { code, ...credential } = generateGiftCardCode();
    const now = new Date();
    const card = await prisma.giftCard.create({
      data: { ...credential, companyId: req.companyId, issuedById: req.user.id, currency: company.currency,
        faceValue: data.amount, balance: data.amount, notes: data.notes, activatedAt: now, validThrough: giftCardValidThrough(now) },
      select: summary,
    });
    res.status(201).json({ ...card, code });
  } catch (error) { next(error); }
});

router.post('/balance', authorize(...rolesFor('orders')), async (req, res, next) => {
  try {
    const { code } = z.object({ code: z.string().max(48) }).parse(req.body);
    const codeHash = giftCardHash(code);
    const card = codeHash && await prisma.giftCard.findUnique({
      where: { companyId_codeHash: { companyId: req.companyId, codeHash } },
      select: { lastFour: true, currency: true, balance: true, activatedAt: true, voidedAt: true, validThrough: true },
    });
    if (!card || !giftCardAvailable(card, card.currency)) throw httpError(404, 'Tarjeta no disponible o sin saldo');
    res.json({ lastFour: card.lastFour, currency: card.currency, balance: card.balance });
  } catch (error) { next(error); }
});

export default router;
