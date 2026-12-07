// Lógica pura de la fila del salón (sin Prisma): orden, espera, atraso y choques de agenda.
import { todayRD } from './tax.js';

const MIN = 60000;
const LATE_MINUTES = 15;
const t = (d) => new Date(d).getTime();

export const rdDayKey = (date) => todayRD(date);

export const ticketLabel = (number) => `A-${String(number).padStart(3, '0')}`;

// Fila de un barbero: sus citas ya vencidas primero; luego los que esperan por él y los de primero libre, por llegada.
export function orderQueue(tickets, barberId, now = new Date()) {
  const mine = tickets.filter((x) => x.status === 'waiting' && (x.barberId === barberId || x.barberId === null)
    && (!x.scheduledAt || t(x.scheduledAt) <= t(now)));
  const appts = mine.filter((x) => x.scheduledAt && x.barberId === barberId).sort((a, b) => t(a.scheduledAt) - t(b.scheduledAt));
  // Una cita "Cualquiera" llega a su hora: scheduledAt hace de arrivedAt.
  const arrival = (x) => t(x.scheduledAt && x.barberId === null ? x.scheduledAt : x.arrivedAt);
  const rest = mine.filter((x) => !(x.scheduledAt && x.barberId === barberId)).sort((a, b) => arrival(a) - arrival(b));
  return [...appts, ...rest];
}

// Minutos de espera por turno: lo que le queda al servicio en curso más las duraciones de los de adelante.
export function estimateWaits(ordered, inService, now = new Date()) {
  const waits = new Map();
  let acc = inService ? Math.max(0, inService.durationMinutes - Math.floor((t(now) - t(inService.startedAt)) / MIN)) : 0;
  for (const x of ordered) {
    waits.set(x.id, acc);
    acc += x.durationMinutes;
  }
  return waits;
}

export const isLate = (ticket, now = new Date()) =>
  !!ticket.scheduledAt && ticket.status === 'waiting' && t(now) - t(ticket.scheduledAt) > LATE_MINUTES * MIN;

// Intervalos medio abiertos [inicio, fin): terminar justo cuando otra empieza no choca.
export const overlaps = (aStart, aMinutes, bStart, bMinutes) =>
  t(aStart) < t(bStart) + bMinutes * MIN && t(bStart) < t(aStart) + aMinutes * MIN;
