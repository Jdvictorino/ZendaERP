import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { shouldBlockRequest } from '../middleware/auth.js';
import { createWindowCounter } from '../services/mailGuard.js';
import { httpError } from '../services/ncfService.js';
import { nextTicketNumber, snapshotServices } from '../services/salon.js';
import { estimateWaits, orderQueue, rdDayKey, ticketLabel } from '../services/salonQueue.js';

const router = Router();
const limit = createWindowCounter(20, 60000);
const publicToken = /^[0-9a-f]{48}$/;
const ticketId = z.string().uuid();
const openStatuses = ['waiting', 'in_service', 'done'];
const registration = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().max(30).transform((value) => value.replace(/[^0-9]/g, '').replace(/^1(?=[0-9]{10}$)/, ''))
    .pipe(z.string().regex(/^(809|829|849)[0-9]{7}$/)),
  barberId: z.string().uuid().nullable().optional(),
  services: z.array(z.string().uuid()).min(1).max(10).refine((ids) => new Set(ids).size === ids.length),
});

router.use('/:token', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!limit.hit(req.ip)) return res.status(429).json({ error: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' });
  if (!publicToken.test(req.params.token)) return res.status(404).json({ error: 'Código de sucursal no válido' });
  try {
    const branch = await prisma.branch.findFirst({
      where: { publicQueueToken: req.params.token, isActive: true },
      select: { id: true, name: true, companyId: true, company: {
        select: { settings: true, billingStatus: true, billingGraceUntil: true },
      } },
    });
    const settings = branch?.company.settings;
    if (!branch || !(settings?.salon?.enabled || ['salon', 'barberia'].includes(settings?.businessType))) {
      return res.status(404).json({ error: 'La fila de esta sucursal no está disponible' });
    }
    if (shouldBlockRequest(req, branch.company)) return res.status(403).json({ error: 'La fila de esta sucursal no está disponible' });
    req.publicSalon = branch;
    return next();
  } catch (error) {
    return next(error);
  }
});

const scopeOf = ({ id: branchId, companyId }) => ({ branchId, companyId });

const presentBarbers = (db, scope) => db.user.findMany({
  where: { companyId: scope.companyId, role: 'barber', status: 'active',
    staffPresence: { some: { ...scope, checkOutAt: null } } },
  select: { id: true, firstName: true, lastName: true, photoUrl: true },
  orderBy: { firstName: 'asc' },
});

function shortName(value) {
  const names = String(value || '').trim().split(/\s+/);
  return names[0] + (names.length > 1 ? ' ' + names.at(-1)[0] + '.' : '');
}

async function liveQueue(scope, now) {
  const [barbers, tickets] = await Promise.all([
    presentBarbers(prisma, scope),
    prisma.serviceTicket.findMany({
      where: { ...scope, OR: [{ status: 'waiting', dayKey: rdDayKey(now) }, { status: 'in_service' }] },
      select: { id: true, number: true, status: true, barberId: true, customerName: true, services: true,
        durationMinutes: true, scheduledAt: true, arrivedAt: true, startedAt: true },
    }),
  ]);
  return {
    tickets,
    lanes: barbers.map((barber) => {
      const current = tickets.find((t) => t.barberId === barber.id && t.status === 'in_service');
      const ordered = orderQueue(tickets, barber.id, now);
      return { barber, current, ordered, waits: estimateWaits(ordered, current, now) };
    }),
  };
}

const turnInfo = (ticket) => ({ number: ticketLabel(ticket.number), status: ticket.status });

router.get('/:token', async (req, res, next) => {
  try {
    const scope = scopeOf(req.publicSalon);
    const [barbers, services] = await Promise.all([
      presentBarbers(prisma, scope),
      prisma.product.findMany({
        where: { companyId: scope.companyId, isService: true, status: 'active' },
        select: { id: true, name: true, durationMinutes: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    res.json({
      branch: req.publicSalon.name,
      barbers: barbers.map((b) => ({ id: b.id, name: shortName([b.firstName, b.lastName].filter(Boolean).join(' ')) })),
      services,
    });
  } catch (error) { next(error); }
});

router.post('/:token/tickets', async (req, res, next) => {
  const parsed = registration.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Escribe tu nombre, un teléfono dominicano de 10 dígitos y elige tus servicios.' });
  try {
    const { name, phone, barberId, services } = parsed.data;
    const scope = scopeOf(req.publicSalon);
    const ticket = await prisma.$transaction(async (tx) => {
      // El límite por teléfono se conserva aunque dos altas coincidan a medianoche.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'salon-phone:' + scope.branchId + ':' + phone}))::text`;
      const [{ count }] = await tx.$queryRaw`
        SELECT count(*)::int AS count FROM service_tickets
        WHERE "companyId" = ${scope.companyId} AND "branchId" = ${scope.branchId}
          AND "status" IN ('waiting', 'in_service', 'done')
          AND regexp_replace(coalesce("customerPhone", ''), '[^0-9]', '', 'g') IN (${phone}, ${'1' + phone})`;
      if (count >= 2) throw httpError(409, 'Este teléfono ya tiene dos turnos abiertos');
      if (barberId && !(await presentBarbers(tx, scope)).some((barber) => barber.id === barberId)) {
        throw httpError(409, 'El barbero ya no está presente. Elige otro o primero libre.');
      }
      const snapshot = await snapshotServices(tx, scope.companyId, services.map((productId) => ({ productId })));
      const dayKey = rdDayKey(new Date());
      const number = await nextTicketNumber(tx, scope.branchId, dayKey);
      return tx.serviceTicket.create({
        data: { ...scope, ...snapshot, dayKey, number, customerName: name, customerPhone: phone, barberId, origin: 'puerta' },
        select: { id: true, number: true, status: true },
      });
    });
    res.status(201).json({ id: ticket.id, ...turnInfo(ticket) });
  } catch (error) { next(error); }
});

function guestTicket(req) {
  return { ...scopeOf(req.publicSalon), id: req.params.id, origin: 'puerta' };
}

router.get('/:token/tickets/:id', async (req, res, next) => {
  if (!ticketId.safeParse(req.params.id).success) return res.status(404).json({ error: 'Turno no encontrado' });
  try {
    const now = new Date();
    const ticket = await prisma.serviceTicket.findFirst({
      where: guestTicket(req), select: { id: true, number: true, status: true, dayKey: true },
    });
    if (!ticket) return res.status(404).json({ error: 'Turno no encontrado' });
    if (ticket.status !== 'waiting') return res.json(turnInfo(ticket));
    if (ticket.dayKey !== rdDayKey(now)) return res.json({ ...turnInfo(ticket), status: 'no_show' });
    const { lanes } = await liveQueue(scopeOf(req.publicSalon), now);
    const best = lanes.filter((lane) => lane.waits.has(ticket.id))
      .sort((a, b) => a.waits.get(ticket.id) - b.waits.get(ticket.id))[0];
    res.json({ ...turnInfo(ticket), position: best ? best.ordered.findIndex((t) => t.id === ticket.id) + 1 : null, wait: best?.waits.get(ticket.id) ?? null });
  } catch (error) { next(error); }
});

router.delete('/:token/tickets/:id', async (req, res, next) => {
  if (!ticketId.safeParse(req.params.id).success) return res.status(404).json({ error: 'Turno no encontrado' });
  try {
    const { count } = await prisma.serviceTicket.updateMany({
      where: { ...guestTicket(req), status: 'waiting', dayKey: rdDayKey(new Date()) },
      data: { status: 'cancelled' },
    });
    if (!count) return res.status(409).json({ error: 'El turno ya no se puede cancelar' });
    res.json({ status: 'cancelled' });
  } catch (error) { next(error); }
});

router.get('/:token/screen', async (req, res, next) => {
  try {
    const now = new Date();
    const scope = scopeOf(req.publicSalon);
    const { tickets, lanes } = await liveQueue(scope, now);
    const ids = [...new Set(lanes.map(({ current }) => current?.services?.[0]?.productId).filter(Boolean))];
    const images = ids.length ? await prisma.product.findMany({
      where: { companyId: scope.companyId, id: { in: ids }, isService: true },
      select: { id: true, imageUrl: true },
    }) : [];
    const imageById = new Map(images.map((image) => [image.id, image.imageUrl]));
    const item = (ticket, wait) => ({ number: ticketLabel(ticket.number), wait });
    res.json({
      branch: req.publicSalon.name,
      barbers: lanes.map(({ barber, current, ordered, waits }) => ({
        name: shortName([barber.firstName, barber.lastName].filter(Boolean).join(' ')),
        photo: barber.photoUrl,
        current: current ? {
          number: ticketLabel(current.number), client: shortName(current.customerName),
          service: current.services?.[0]?.name || '', image: imageById.get(current.services?.[0]?.productId) || null,
        } : null,
        next: ordered.slice(0, 4).map((ticket) => item(ticket, waits.get(ticket.id))),
      })),
      firstFree: orderQueue(tickets, null, now).slice(0, 4).map((ticket) => {
        const waits = lanes.map((lane) => lane.waits.get(ticket.id)).filter((wait) => wait !== undefined);
        return item(ticket, waits.length ? Math.min(...waits) : null);
      }),
    });
  } catch (error) { next(error); }
});

export default router;
