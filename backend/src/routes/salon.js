import { Router } from 'express';
import crypto from 'crypto';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { branchScope, scopeWhere, isLimited } from '../services/branchScope.js';
import { httpError } from '../services/ncfService.js';
import { barberRegisterId, nextTicketNumber, lockTicketDay, snapshotServices, assertBarbers, assertNoClash, releaseWalkIns, requireSalonBuyer } from '../services/salon.js';
import { categoryDiscount } from '../services/pricing.js';
import { isTaxExempt, todayRD } from '../services/tax.js';
import { rdDayKey, ticketLabel, orderQueue, estimateWaits, isLate } from '../services/salonQueue.js';

const router = Router();
router.use(authenticate);

const barber = authorize(...rolesFor('salon-barber'));
const queueStaff = authorize(...rolesFor('salon-queue'));
const queueOrBarber = authorize(...rolesFor('salon-queue', 'salon-barber'));
const isBarber = (req) => req.user.role === 'barber';
const openPresence = (req) => prisma.staffPresence.findFirst({ where: { companyId: req.companyId, userId: req.user.id, checkOutAt: null } });
const ownOpenShift = (req, tx = prisma) =>
  tx.cashShift.findFirst({ where: { companyId: req.companyId, userId: req.user.id, registerId: barberRegisterId(req.user.id), status: 'open' } });
// Cerrar la presencia y soltar sus clientes sin cita van juntos
const closePresence = (companyId, presence) => prisma.$transaction(async (tx) => {
  await releaseWalkIns(tx, companyId, presence.userId);
  return tx.staffPresence.update({ where: { id: presence.id }, data: { checkOutAt: new Date() } });
});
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
    const closed = await closePresence(req.companyId, presence);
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
    res.json({ presence: await closePresence(req.companyId, presence) });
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

router.post('/branches/:id/public-qr', authorize('admin'), async (req, res, next) => {
  try {
    const where = { id: req.params.id, companyId: req.companyId, isActive: true };
    const publicQueueToken = crypto.randomBytes(24).toString('hex');
    const { count } = await prisma.branch.updateMany({ where, data: { publicQueueToken } });
    if (!count) return res.status(404).json({ error: 'Sucursal no encontrada' });
    res.json({ publicQueueToken });
  } catch (error) {
    next(error);
  }
});

// ---- Fila, agenda y ciclo del turno ----

const withLabel = (t) => t && { ...t, label: ticketLabel(t.number) };
const withWaits = (list, inService, now) => {
  const waits = estimateWaits(list, inService, now);
  return list.map((t) => ({ ...withLabel(t), waitMinutes: waits.get(t.id), late: isLate(t, now) }));
};
const inServiceOf = (companyId, barberId) => prisma.serviceTicket.findFirst({ where: { companyId, barberId, status: 'in_service' } });
// Empezar un turno: condicional sobre lo leído (sigue en espera y con el mismo barbero). El único parcial de un turno
// en servicio por barbero frena un doble toque, o la caja y el celular a la vez.
const takeTicket = (t, data) => prisma.serviceTicket.updateMany({ where: { id: t.id, status: 'waiting', barberId: t.barberId }, data })
  .catch((e) => { throw e?.code === 'P2002' ? httpError(409, 'Termina el turno en curso primero') : e; });
// Turno de la empresa; el barbero lo busca en toda la empresa y la regla de "es suyo" va en cada ruta
const findTicket = (req, extra = {}) =>
  prisma.serviceTicket.findFirst({ where: { id: req.params.id, companyId: req.companyId, ...extra } });

// Sucursal pedida, o la del usuario, o la principal. Fuera de su alcance es como si no existiera.
async function resolveBranch(req, requested) {
  const id = requested || req.user.branchId
    || (await prisma.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id;
  const ok = typeof id === 'string' && !(isLimited(req.user) && id !== req.user.branchId)
    && await prisma.branch.findFirst({ where: { id, companyId: req.companyId }, select: { id: true } });
  if (!ok) throw httpError(404, 'Sucursal no encontrada');
  return id;
}

// null o vacío: sin hora; si no, una fecha válida
function parseWhen(v) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw httpError(400, 'Hora de la cita no válida');
  return d;
}

/**
 * GET /api/salon/queue?branchId&date=AAAA-MM-DD
 * La fila de la sucursal: barberos (presentes, con citas ese día o con un turno en curso), sin asignar, por cobrar y citas de barberos ausentes.
 */
router.get('/queue', queueStaff, async (req, res, next) => {
  try {
    const branchId = await resolveBranch(req, req.query.branchId);
    const now = new Date();
    const today = rdDayKey(now);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : today;
    const base = { companyId: req.companyId, branchId };
    // Los que siguen esperando de un día anterior no vinieron
    await prisma.serviceTicket.updateMany({ where: { ...base, status: 'waiting', dayKey: { lt: today } }, data: { status: 'no_show' } });
    const [tickets, presence] = await Promise.all([
      // Los en curso y por cobrar de otro día también salen: no se pierden de vista
      prisma.serviceTicket.findMany({ where: { ...base, OR: [{ dayKey: date }, { status: { in: ['in_service', 'done'] } }] }, orderBy: { number: 'asc' } }),
      prisma.staffPresence.findMany({ where: { ...base, checkOutAt: null }, select: { userId: true } }),
    ]);
    const present = new Set(presence.map((p) => p.userId));
    const dayTickets = tickets.filter((t) => t.dayKey === date);
    const withAppts = new Set(dayTickets.filter((t) => t.scheduledAt && t.barberId).map((t) => t.barberId));
    // Un turno en servicio no desaparece del tablero aunque su barbero ya no esté presente
    const busy = new Set(tickets.filter((t) => t.status === 'in_service' && t.barberId).map((t) => t.barberId));
    // Barberos de la sucursal, más los de fuera presentes aquí o con un turno en curso aquí
    const users = await prisma.user.findMany({
      where: { companyId: req.companyId, role: 'barber', status: 'active', OR: [{ branchId }, { id: { in: [...present, ...busy] } }] },
      select: { id: true, firstName: true, lastName: true, branchId: true },
      orderBy: { firstName: 'asc' }
    });
    const fullName = (u) => [u.firstName, u.lastName].filter(Boolean).join(' ');
    // Para "Lo hizo" en la caja: los de la sucursal y los presentes aquí, estén o no en la fila
    const branchBarbers = users.filter((u) => u.branchId === branchId || present.has(u.id)).map((u) => ({ id: u.id, name: fullName(u) }));
    const barbers = users.filter((u) => present.has(u.id) || withAppts.has(u.id) || busy.has(u.id)).map((u) => {
      const inService = tickets.find((t) => t.status === 'in_service' && t.barberId === u.id) || null;
      return {
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' '),
        present: present.has(u.id),
        inService: withLabel(inService),
        queue: present.has(u.id) ? withWaits(orderQueue(dayTickets, u.id, now), inService, now) : [],
      };
    });
    const waiting = dayTickets.filter((t) => t.status === 'waiting');
    const flagged = (t) => ({ ...withLabel(t), late: isLate(t, now) });
    res.json({
      barbers,
      branchBarbers,
      unassigned: waiting.filter((t) => t.barberId == null).map(flagged),
      toCharge: tickets.filter((t) => t.status === 'done').map(withLabel),
      // Las citas del día (futuras incluidas) para la agenda; las canceladas y las que no vinieron no ocupan hora
      appointments: dayTickets.filter((t) => t.scheduledAt && ['waiting', 'in_service', 'done', 'charged'].includes(t.status)).map(flagged),
      // Solo hoy: la presencia de ahora no dice nada de las citas de otro día
      absentAppointments: date === today ? waiting.filter((t) => t.scheduledAt && t.barberId && !present.has(t.barberId)).map(flagged) : [],
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/tickets { branchId?, customerId?, customerName, customerPhone?, barberId|null, services, scheduledAt? }
 */
router.post('/tickets', queueStaff, async (req, res, next) => {
  try {
    const b = req.body || {};
    const branchId = await resolveBranch(req, b.branchId);
    const customerName = typeof b.customerName === 'string' ? b.customerName.trim() : '';
    if (!customerName) return res.status(400).json({ error: 'Falta el nombre del cliente' });
    const customerId = b.customerId ?? null;
    if (customerId !== null && !(typeof customerId === 'string'
      && await prisma.customer.findFirst({ where: { id: customerId, companyId: req.companyId }, select: { id: true } }))) {
      return res.status(400).json({ error: 'Cliente no encontrado' });
    }
    const scheduledAt = parseWhen(b.scheduledAt);
    const barberId = b.barberId || null;
    const ticket = await prisma.$transaction(async (tx) => {
      const { services, durationMinutes } = await snapshotServices(tx, req.companyId, b.services);
      await assertBarbers(tx, req.companyId, [barberId, ...services.map((s) => s.barberId)], branchId);
      const dayKey = rdDayKey(scheduledAt || new Date());
      const number = await nextTicketNumber(tx, branchId, dayKey);
      await assertNoClash(tx, { companyId: req.companyId, barberId, scheduledAt, durationMinutes });
      return tx.serviceTicket.create({
        data: {
          companyId: req.companyId, branchId, dayKey, number, customerId, customerName,
          customerPhone: (typeof b.customerPhone === 'string' && b.customerPhone.trim()) || null,
          barberId, services, durationMinutes, scheduledAt,
        }
      });
    });
    res.status(201).json(withLabel(ticket));
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/salon/tickets/:id { barberId?, scheduledAt?, services?, status?: 'cancelled'|'no_show' }
 * Solo un turno en espera. Mover una cita vuelve a revisar los choques y, si cambia de día, toma el número de ese día.
 * Uno en servicio o terminado solo se cancela, y solo gerencia; uno cobrado nunca.
 */
router.patch('/tickets/:id', queueStaff, async (req, res, next) => {
  try {
    const b = req.body || {};
    const ticket = await findTicket(req, scopeWhere(await branchScope(req)));
    if (!ticket) return res.status(404).json({ error: 'Turno no encontrado' });
    if (ticket.status === 'charged' || ticket.invoiceId) return res.status(409).json({ error: 'Un turno cobrado no se puede cancelar' });
    if (ticket.status !== 'waiting') {
      if (b.status !== 'cancelled' || !['done', 'in_service'].includes(ticket.status)) return res.status(409).json({ error: 'Solo se edita un turno en espera' });
      if (!req.user.isAdmin && !['admin', 'manager'].includes(req.user.role)) return res.status(403).json({ error: 'Solo un gerente cancela un turno empezado o terminado' });
      // Condicional sobre el estado leído: si mientras tanto se cobró o cambió, no se toca
      const { count } = await prisma.serviceTicket.updateMany({ where: { id: ticket.id, status: ticket.status, invoiceId: null }, data: { status: 'cancelled' } });
      if (!count) return res.status(409).json({ error: 'Ese turno cambió; vuelve a cargar la fila' });
      return res.json(withLabel({ ...ticket, status: 'cancelled' }));
    }
    if (b.status !== undefined && !['cancelled', 'no_show'].includes(b.status)) return res.status(400).json({ error: 'Estado no válido' });

    const updated = await prisma.$transaction(async (tx) => {
      const data = b.status ? { status: b.status } : {};
      if ('barberId' in b) data.barberId = b.barberId || null;
      if ('scheduledAt' in b) data.scheduledAt = parseWhen(b.scheduledAt);
      if (b.services !== undefined) Object.assign(data, await snapshotServices(tx, req.companyId, b.services));
      await assertBarbers(tx, req.companyId, [data.barberId, ...(data.services || []).map((s) => s.barberId)], ticket.branchId);
      const after = { ...ticket, ...data };
      if (!data.status && after.scheduledAt) {
        const dayKey = rdDayKey(after.scheduledAt);
        if (dayKey !== ticket.dayKey) Object.assign(data, { dayKey, number: await nextTicketNumber(tx, ticket.branchId, dayKey) });
        else await lockTicketDay(tx, ticket.branchId, dayKey);
        await assertNoClash(tx, { companyId: req.companyId, barberId: after.barberId, scheduledAt: after.scheduledAt, durationMinutes: after.durationMinutes, excludeId: ticket.id });
      }
      // Condicional: si alguien lo empezó mientras tanto, no se toca
      const { count } = await tx.serviceTicket.updateMany({ where: { id: ticket.id, status: 'waiting' }, data });
      if (!count) throw httpError(409, 'Solo se edita un turno en espera');
      return tx.serviceTicket.findUnique({ where: { id: ticket.id } });
    });
    res.json(withLabel(updated));
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/tickets/next
 * El barbero toma el primero de su fila. Dos barberos sobre el mismo turno: el cambio condicional deja pasar a uno solo
 * y el otro prueba el siguiente.
 */
router.post('/tickets/next', barber, async (req, res, next) => {
  try {
    const me = req.user.id;
    const presence = await openPresence(req);
    if (!presence) return res.status(409).json({ error: 'Marca tu entrada primero' });
    if (await inServiceOf(req.companyId, me)) return res.status(409).json({ error: 'Termina el turno en curso primero' });
    const now = new Date();
    const tickets = await prisma.serviceTicket.findMany({
      where: { companyId: req.companyId, branchId: presence.branchId, status: 'waiting', dayKey: rdDayKey(now) }
    });
    for (const t of orderQueue(tickets, me, now)) {
      const data = { status: 'in_service', barberId: me, startedAt: now };
      const { count } = await takeTicket(t, data);
      if (count) return res.json(withLabel({ ...t, ...data }));
    }
    res.status(404).json({ error: 'No hay nadie en tu fila' });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/tickets/:id/start { barberId? }
 * El barbero empieza uno de su fila; la caja, uno de su sucursal con el barbero del turno o el que elija.
 */
router.post('/tickets/:id/start', queueOrBarber, async (req, res, next) => {
  try {
    const own = isBarber(req);
    const presence = own ? await openPresence(req) : null;
    if (own && !presence) return res.status(409).json({ error: 'Marca tu entrada primero' });
    const ticket = await findTicket(req, own ? { branchId: presence.branchId } : scopeWhere(await branchScope(req)));
    if (!ticket) return res.status(404).json({ error: 'Turno no encontrado' });
    if (own && ticket.barberId != null && ticket.barberId !== req.user.id) return res.status(403).json({ error: 'Ese turno no es de tu fila' });
    if (ticket.dayKey !== rdDayKey(new Date())) return res.status(409).json({ error: 'Esa cita no es de hoy' });
    const barberId = own ? req.user.id : (req.body?.barberId || ticket.barberId);
    if (!barberId) return res.status(400).json({ error: 'Elige el barbero' });
    if (!own) await assertBarbers(prisma, req.companyId, [barberId], ticket.branchId);
    if (await inServiceOf(req.companyId, barberId)) return res.status(409).json({ error: 'Termina el turno en curso primero' });
    const data = { status: 'in_service', barberId, startedAt: new Date() };
    const { count } = await takeTicket(ticket, data);
    if (!count) return res.status(409).json({ error: 'Ese turno ya no está en espera' });
    res.json(withLabel({ ...ticket, ...data }));
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/salon/tickets/:id/finish
 * De en servicio a terminado. El barbero solo termina los suyos.
 */
router.post('/tickets/:id/finish', queueOrBarber, async (req, res, next) => {
  try {
    const own = isBarber(req);
    const ticket = await findTicket(req, own ? {} : scopeWhere(await branchScope(req)));
    if (!ticket) return res.status(404).json({ error: 'Turno no encontrado' });
    if (own && ticket.barberId !== req.user.id) return res.status(403).json({ error: 'Ese turno no es tuyo' });
    const data = { status: 'done', finishedAt: new Date() };
    const { count } = await prisma.serviceTicket.updateMany({ where: { id: ticket.id, status: 'in_service' }, data });
    if (!count) return res.status(409).json({ error: 'Ese turno no está en servicio' });
    res.json(withLabel({ ...ticket, ...data }));
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/salon/my-queue
 * El celular del barbero: su turno en curso, su fila con la espera y sus terminados por cobrar.
 */
router.get('/my-queue', barber, async (req, res, next) => {
  try {
    const me = req.user.id;
    const now = new Date();
    const [presence, inService, toCharge] = await Promise.all([
      openPresence(req),
      inServiceOf(req.companyId, me),
      prisma.serviceTicket.findMany({ where: { companyId: req.companyId, barberId: me, status: 'done' }, orderBy: { finishedAt: 'asc' } }),
    ]);
    const waiting = presence
      ? await prisma.serviceTicket.findMany({ where: { companyId: req.companyId, branchId: presence.branchId, status: 'waiting', dayKey: rdDayKey(now) } })
      : [];
    res.json({ inService: withLabel(inService), queue: withWaits(orderQueue(waiting, me, now), inService, now), toCharge: toCharge.map(withLabel) });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/salon/catalog
 * Productos activos para el turno y el cobro. Nunca el costo.
 */
router.get('/catalog', queueOrBarber, async (req, res, next) => {
  try {
    const { ticketId } = req.query;
    let buyer = null;
    if (ticketId !== undefined) {
      if (!isBarber(req) || typeof ticketId !== 'string' || !ticketId) throw httpError(400, 'Turno de cobro no válido');
      const ticket = await prisma.serviceTicket.findFirst({
        where: { id: ticketId, companyId: req.companyId, barberId: req.user.id, status: 'done', invoiceId: null },
        select: { customerId: true },
      });
      if (!ticket) throw httpError(404, 'Turno por cobrar no encontrado');
      if (ticket.customerId) buyer = requireSalonBuyer(await prisma.customer.findFirst({
        where: { id: ticket.customerId, companyId: req.companyId },
        select: { category: true, status: true, taxpayerType: true, rnc: true, exemptionNumber: true, exemptionExpiresAt: true },
      }));
    }
    const category = buyer?.category?.trim() || null;
    const [rows, company, sequences] = await Promise.all([
      prisma.product.findMany({
        where: { companyId: req.companyId, status: 'active' },
        select: {
          id: true, name: true, salePrice: true, taxRate: true, isTaxable: true, isService: true, durationMinutes: true, unit: true, allowFractions: true, imageUrl: true,
          _count: { select: { variants: true } },
          ...(category && { categoryPrices: {
            where: { category: { equals: category, mode: 'insensitive' }, packagingId: null },
            select: { category: true, minQuantity: true, price: true },
          } }),
        },
        orderBy: { name: 'asc' }
      }),
      prisma.company.findUnique({ where: { id: req.companyId }, select: { ecfEnabled: true, ...(buyer && { settings: true }) } }),
      prisma.ecfSequence.findMany({ where: { companyId: req.companyId, estado: 'activa' }, select: { tipoEcf: true, estado: true, secuencial: true, rangoHasta: true } }),
    ]);
    // needsChoice: con variantes la venta sin elegir una no tiene existencia ni precio propio (el celular no la ofrece).
    // ecf: lo que el POS usa para elegir el comprobante; el barbero no puede leer /api/ecf
    res.json({
      data: rows.map(({ salePrice, _count, isTaxable, ...p }) => ({
        ...p, taxRate: isTaxable === false ? 0 : p.taxRate, price: salePrice, needsChoice: (_count?.variants || 0) > 0,
      })),
      ecf: { enabled: !!company?.ecfEnabled, sequences },
      ...(buyer && { billing: {
        taxpayerType: buyer.taxpayerType,
        category,
        discountPercent: categoryDiscount(category || 'Sin categoría', company?.settings?.pricing?.categoryDiscounts),
        exempt: isTaxExempt(buyer, todayRD()),
      } }),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
