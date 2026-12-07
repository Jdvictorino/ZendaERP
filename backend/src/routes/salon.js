import { Router } from 'express';
import crypto from 'crypto';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { branchScope, scopeWhere } from '../services/branchScope.js';
import { barberRegisterId } from '../services/salon.js';

const router = Router();
router.use(authenticate);

const barber = authorize(...rolesFor('salon-barber'));
const openPresence = (req) => prisma.staffPresence.findFirst({ where: { companyId: req.companyId, userId: req.user.id, checkOutAt: null } });
const ownOpenShift = (req, tx = prisma) =>
  tx.cashShift.findFirst({ where: { companyId: req.companyId, userId: req.user.id, registerId: barberRegisterId(req.user.id), status: 'open' } });
const ownShiftOn = async (companyId) =>
  !!(await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } }))?.settings?.salon?.barberOwnShift;

/**
 * POST /api/salon/check-in { token }
 * Entrada con el QR de la sucursal. El token se busca solo dentro de la empresa de la sesión: uno de otra empresa
 * responde igual que uno inexistente.
 */
router.post('/check-in', barber, async (req, res, next) => {
  try {
    const token = req.body?.token;
    const branch = typeof token === 'string' && token
      ? await prisma.branch.findFirst({ where: { staffQrToken: token, companyId: req.companyId, isActive: true }, select: { id: true, name: true } })
      : null;
    if (!branch) return res.status(404).json({ error: 'Código no válido' });
    if (req.user.branchId && req.user.branchId !== branch.id) return res.status(403).json({ error: 'Ese código es de otra sucursal' });
    if (await openPresence(req)) return res.status(409).json({ error: 'Ya marcaste tu entrada' });
    // Un barbero sin sucursal fija no lleva su turno de una sucursal a otra
    const open = await ownOpenShift(req);
    if (open && open.branchId !== branch.id) return res.status(409).json({ error: 'Tienes un turno abierto en otra sucursal; ciérralo primero' });

    const ownShift = await ownShiftOn(req.companyId);
    const out = await prisma.$transaction(async (tx) => {
      // Un turno propio que quedó abierto (p. ej. lo abrió otra entrada) se reutiliza: uno abierto por barbero
      const shift = ownShift
        ? (await ownOpenShift(req, tx)) || await tx.cashShift.create({
          data: { companyId: req.companyId, userId: req.user.id, branchId: branch.id, registerId: barberRegisterId(req.user.id), openingAmount: 0, status: 'open' }
        })
        : null;
      const presence = await tx.staffPresence.create({
        data: { companyId: req.companyId, branchId: branch.id, userId: req.user.id, shiftId: shift?.id ?? null }
      });
      return { presence, shift };
    });
    res.status(201).json({ ...out, branch });
  } catch (error) {
    // El índice único parcial frena dos entradas simultáneas
    if (error?.code === 'P2002') return res.status(409).json({ error: 'Ya marcaste tu entrada' });
    next(error);
  }
});

/**
 * POST /api/salon/check-out
 * Con su turno propio abierto no sale: primero cuenta el efectivo y cierra en POST /api/shifts/:id/close.
 */
router.post('/check-out', barber, async (req, res, next) => {
  try {
    const presence = await openPresence(req);
    if (!presence) return res.status(400).json({ error: 'No has marcado tu entrada' });
    const shift = await ownOpenShift(req);
    if (shift) return res.status(409).json({ error: 'Cuenta el efectivo para cerrar tu turno', shiftId: shift.id });
    const closed = await prisma.staffPresence.update({ where: { id: presence.id }, data: { checkOutAt: new Date() } });
    res.json({ presence: closed, shiftId: presence.shiftId ?? null });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/salon/me
 */
router.get('/me', barber, async (req, res, next) => {
  try {
    const [presence, shift, ownShift] = await Promise.all([openPresence(req), ownOpenShift(req), ownShiftOn(req.companyId)]);
    const branch = presence
      ? await prisma.branch.findFirst({ where: { id: presence.branchId, companyId: req.companyId }, select: { id: true, name: true } })
      : null;
    res.json({ present: !!presence, presence, shift, branch, ownShift });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/salon/presence?branchId=
 * Quién está presente. Un usuario de sucursal solo ve la suya.
 */
router.get('/presence', authorize('admin', 'manager', 'supervisor'), async (req, res, next) => {
  try {
    const data = await prisma.staffPresence.findMany({
      where: { companyId: req.companyId, checkOutAt: null, ...scopeWhere(await branchScope(req)) },
      include: { user: { select: { id: true, firstName: true, lastName: true, photoUrl: true } }, branch: { select: { id: true, name: true } } },
      orderBy: { checkInAt: 'asc' }
    });
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/presence/:id/close
 * Cierra una presencia olvidada (el celular murió, se fue sin marcar). No toca el turno propio: se cierra en Turnos de caja.
 */
router.post('/presence/:id/close', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const presence = await prisma.staffPresence.findFirst({
      where: { id: req.params.id, companyId: req.companyId, checkOutAt: null, ...scopeWhere(await branchScope(req)) }
    });
    if (!presence) return res.status(404).json({ error: 'Presencia no encontrada' });
    res.json({ presence: await prisma.staffPresence.update({ where: { id: presence.id }, data: { checkOutAt: new Date() } }) });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/branches/:id/staff-qr
 * Regenera el QR de entrada: el impreso anterior deja de servir.
 */
router.post('/branches/:id/staff-qr', authorize('admin'), async (req, res, next) => {
  try {
    const branch = await prisma.branch.findFirst({ where: { id: req.params.id, companyId: req.companyId }, select: { id: true } });
    if (!branch) return res.status(404).json({ error: 'Sucursal no encontrada' });
    const { staffQrToken } = await prisma.branch.update({ where: { id: branch.id }, data: { staffQrToken: crypto.randomBytes(16).toString('hex') }, select: { staffQrToken: true } });
    res.json({ staffQrToken });
  } catch (error) {
    next(error);
  }
});

export default router;
