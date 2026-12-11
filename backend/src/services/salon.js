// Barberos: turno de caja propio y ajustes del salón (settings.salon).
import prisma from '../db.js';
import { httpError } from './ncfService.js';
import { overlaps, ticketLabel } from './salonQueue.js';
import { customerIdError } from './customerTax.js';
import { suggestedVoucher } from './tax.js';

export function requireSalonBuyer(customer) {
  if (!customer || customer.status === 'inactive' || customerIdError(customer.taxpayerType, customer.rnc)) {
    throw httpError(409, 'Revisa los datos del cliente registrado en caja antes de cobrar este turno');
  }
  return customer;
}

export function salonVoucherMatches(customer, voucher, { ecf, exempt }) {
  return voucher === suggestedVoucher(customer, { ecf, exempt })
    || (voucher === 'NoFiscal' && customer.taxpayerType === 'consumidor_final' && !exempt);
}

// Caja propia del barbero: así no choca con la regla "un turno abierto por caja" (registerId nulo cuenta como una caja)
export const barberRegisterId = (userId) => 'barber:' + userId;
export const isBarberRegister = (registerId) => typeof registerId === 'string' && registerId.startsWith('barber:');
// Oculta los turnos de barbero: el POS 1.1.26 toma el primer turno abierto de GET /shifts como el de la caja.
// Un NOT startsWith solo descartaría también las filas con registerId nulo (la caja sin configurar).
export const notBarberShift = { OR: [{ registerId: null }, { NOT: { registerId: { startsWith: 'barber:' } } }] };

// Se enciende solo una vez, al llegar al segundo barbero, y solo si nadie tocó la clave; nunca se apaga solo
export const shouldAutoEnableOwnShift = (salon, barberCount) => !('barberOwnShift' in (salon || {})) && barberCount >= 2;

// Guarda solo los valores que cambian: devolver el perfil completo (con los valores por defecto) no crea la clave
// barberOwnShift, y así el encendido automático sigue disponible.
export function mergeSalon(current, incoming) {
  const cur = current || {};
  const out = { ...cur };
  for (const k of ['enabled', 'barberOwnShift']) {
    if (typeof incoming?.[k] === 'boolean' && incoming[k] !== !!cur[k]) out[k] = incoming[k];
  }
  return out;
}

// Al crear un barbero: cuenta los activos y, si toca, enciende el turno propio. Mismo bloqueo por empresa que
// la emisión de NCF y que Configuración (settings.js), y relee los ajustes dentro de él para no pisar nada.
export async function autoEnableOwnShift(tx, companyId) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`ncf:${companyId}`}))::text`;
  const count = await tx.user.count({ where: { companyId, role: 'barber', status: 'active' } });
  const settings = (await tx.company.findUnique({ where: { id: companyId }, select: { settings: true } }))?.settings || {};
  if (!shouldAutoEnableOwnShift(settings.salon, count)) return;
  await tx.company.update({ where: { id: companyId }, data: { settings: { ...settings, salon: { ...settings.salon, barberOwnShift: true } } } });
}

// ---- Fila del salón: helpers de base de datos (las reglas puras viven en salonQueue.js) ----

// Número del día por sucursal. El bloqueo por sucursal y día serializa dos altas (o movidas de cita) simultáneas.
export const lockTicketDay = (tx, branchId, dayKey) =>
  tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'salon-ticket:' + branchId + dayKey}))::text`;

export async function nextTicketNumber(tx, branchId, dayKey) {
  await lockTicketDay(tx, branchId, dayKey);
  const { _max } = await tx.serviceTicket.aggregate({ where: { branchId, dayKey }, _max: { number: true } });
  return (_max.number ?? 0) + 1;
}

// Foto de los servicios: solo servicios activos de la empresa. La duración del turno es la suma por cantidad.
export async function snapshotServices(tx, companyId, lines) {
  if (!Array.isArray(lines) || !lines.length) throw httpError(400, 'Elige al menos un servicio');
  const ids = lines.map((l) => l?.productId).filter((x) => typeof x === 'string');
  const products = await tx.product.findMany({
    where: { companyId, id: { in: ids }, isService: true, status: 'active' }, select: { id: true, name: true, durationMinutes: true }
  });
  const services = lines.map((l) => {
    const p = products.find((x) => x.id === l?.productId);
    const quantity = l?.quantity ?? 1;
    if (!p || !Number.isInteger(quantity) || quantity < 1) throw httpError(400, 'Servicio no válido');
    return { productId: p.id, name: p.name, durationMinutes: p.durationMinutes ?? 0, quantity, barberId: l.barberId || null };
  });
  return { services, durationMinutes: services.reduce((s, x) => s + x.durationMinutes * x.quantity, 0) };
}

// Los barberos que manda el cliente deben ser barberos activos de la empresa y de la sucursal del turno: por su
// sucursal fija o por una presencia abierta en ella (si no, su fila nunca mostraría el turno).
export async function assertBarbers(tx, companyId, ids, branchId) {
  const set = [...new Set(ids.filter((x) => x != null))];
  if (set.some((x) => typeof x !== 'string')) throw httpError(400, 'Barbero no encontrado');
  if (!set.length) return;
  const [users, presence] = await Promise.all([
    tx.user.findMany({ where: { companyId, role: 'barber', status: 'active', id: { in: set } }, select: { id: true, branchId: true } }),
    tx.staffPresence.findMany({ where: { companyId, branchId, checkOutAt: null, userId: { in: set } }, select: { userId: true } }),
  ]);
  if (users.length !== set.length) throw httpError(400, 'Barbero no encontrado');
  const here = new Set(presence.map((p) => p.userId));
  if (users.some((u) => u.branchId !== branchId && !here.has(u.id))) throw httpError(400, 'Ese barbero no es de esta sucursal');
}

// Una cita no puede pisar otra cita pendiente o en curso del mismo barbero
export async function assertNoClash(tx, { companyId, barberId, scheduledAt, durationMinutes, excludeId }) {
  if (!barberId || !scheduledAt) return;
  const others = await tx.serviceTicket.findMany({
    where: { companyId, barberId, status: { in: ['waiting', 'in_service'] }, scheduledAt: { not: null }, ...(excludeId && { id: { not: excludeId } }) }
  });
  const hit = others.find((o) => overlaps(scheduledAt, durationMinutes, o.scheduledAt, o.durationMinutes));
  if (hit) throw httpError(409, `El barbero ya tiene una cita a esa hora (${ticketLabel(hit.number)})`);
}

// Al salir el barbero, sus clientes sin cita pasan a primero libre; sus citas se quedan (salen como "Barbero ausente")
export const releaseWalkIns = (tx, companyId, barberId) =>
  tx.serviceTicket.updateMany({ where: { companyId, barberId, status: 'waiting', scheduledAt: null }, data: { barberId: null } });

// ---- Cobro del turno (routes/invoices.js) ----

export const CHARGE_DENIED = 'Solo puedes cobrar tus turnos terminados';

// El barbero cobra exactamente los servicios del turno (producto y cantidad); lo demás solo pueden ser productos
export function barberLinesOk(items, byId, ticket) {
  const want = {};
  const got = {};
  for (const s of Array.isArray(ticket.services) ? ticket.services : []) want[s.productId] = (want[s.productId] || 0) + (s.quantity ?? 1);
  for (const i of items) {
    const p = i.productId && byId.get(i.productId);
    if (!p) return false;
    if (p.isService) got[p.id] = (got[p.id] || 0) + i.quantity;
  }
  // Con tolerancia: las cantidades fraccionarias sumadas no dan exacto en punto flotante
  return Object.keys({ ...want, ...got }).every((k) => Math.abs((want[k] || 0) - (got[k] || 0)) < 0.001);
}

// Quién hizo cada línea de servicio: el de la línea (no si cobra un barbero), el del servicio en el turno, el del
// turno o el barbero que cobra. Los productos no llevan barbero.
export function lineBarberId(item, product, ticket, user) {
  if (!product?.isService) return null;
  const barber = user.role === 'barber';
  return (!barber && item.barberId) || ticket?.services?.find?.((s) => s.productId === product.id)?.barberId || ticket?.barberId || (barber ? user.id : null);
}

// Turno de caja al que va un cobro: el abierto de quien cobra; el barbero, su turno propio (si el ajuste está encendido)
// o la caja abierta de la sucursal del turno que cobra (branchId), la más reciente
export async function resolvePaymentShift(req, branchId) {
  const open = { companyId: req.companyId, status: 'open' };
  const first = (where) => prisma.cashShift.findFirst({ where: { ...open, ...where }, orderBy: { openedAt: 'desc' }, select: { id: true } });
  if (req.user.role !== 'barber') return (await first({ userId: req.user.id }))?.id || null;
  const settings = (await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }))?.settings;
  // Sin su turno propio abierto (no marcó entrada) cae a la caja de la sucursal
  const own = settings?.salon?.barberOwnShift && await first({ userId: req.user.id, registerId: barberRegisterId(req.user.id) });
  if (own) return own.id;
  const main = branchId && await first({ branchId, ...notBarberShift });
  if (!main) throw httpError(409, 'La caja no está abierta; pide que la abran o cobra en caja');
  return main.id;
}
