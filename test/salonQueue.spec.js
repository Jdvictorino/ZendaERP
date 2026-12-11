// @vitest-environment node
// Lógica pura de la fila del salón: orden, espera, atraso, choques y numeración.
import { rdDayKey, ticketLabel, orderQueue, estimateWaits, isLate, overlaps } from '../backend/src/services/salonQueue.js';

const T = (s) => new Date(`2026-12-07T${s}:00Z`);
const mk = (id, o) => ({ id, status: 'waiting', barberId: null, scheduledAt: null, arrivedAt: T('09:00'), durationMinutes: 30, ...o });

describe('orderQueue', () => {
  const now = T('10:05');
  it('cita vencida, primero libre y suyos, con la cita Cualquiera por su hora', () => {
    const q = [
      mk('suyo', { barberId: 'b1', arrivedAt: T('09:50') }),
      mk('libre', { arrivedAt: T('09:40') }),
      mk('cita', { barberId: 'b1', scheduledAt: T('10:00'), arrivedAt: T('09:00') }),
      mk('cualquiera', { scheduledAt: T('09:45'), arrivedAt: T('08:00') }),
    ];
    expect(orderQueue(q, 'b1', now).map((t) => t.id)).toEqual(['cita', 'libre', 'cualquiera', 'suyo']);
  });
  it('no incluye citas futuras ni turnos de otro barbero ni los que no esperan', () => {
    const q = [
      mk('futura', { barberId: 'b1', scheduledAt: T('11:00') }),
      mk('futuraLibre', { scheduledAt: T('11:00') }),
      mk('otro', { barberId: 'b2' }),
      mk('enServicio', { barberId: 'b1', status: 'in_service' }),
      mk('ok', { barberId: 'b1' }),
    ];
    expect(orderQueue(q, 'b1', now).map((t) => t.id)).toEqual(['ok']);
  });
});

describe('estimateWaits', () => {
  it('suma lo que queda del servicio en curso y las duraciones de los de adelante', () => {
    const w = estimateWaits([mk('a', { durationMinutes: 20 }), mk('b', { durationMinutes: 15 })], { durationMinutes: 30, startedAt: T('09:55') }, T('10:05'));
    expect([...w]).toEqual([['a', 20], ['b', 40]]);
  });
  it('nunca menos de 0 si el servicio ya pasó de su duración', () => {
    const w = estimateWaits([mk('a')], { durationMinutes: 30, startedAt: T('09:00') }, T('10:05'));
    expect(w.get('a')).toBe(0);
  });
  it('sin servicio en curso el primero espera 0', () => {
    expect(estimateWaits([mk('a')], null, T('10:05')).get('a')).toBe(0);
  });
});

describe('isLate', () => {
  const c = mk('c', { scheduledAt: T('10:00') });
  it('falso a los 15 min exactos y verdadero a los 16', () => {
    expect(isLate(c, T('10:15'))).toBe(false);
    expect(isLate(c, T('10:16'))).toBe(true);
  });
  it('falso si no es cita o ya no espera', () => {
    expect(isLate(mk('x'), T('12:00'))).toBe(false);
    expect(isLate({ ...c, status: 'in_service' }, T('12:00'))).toBe(false);
  });
});

describe('overlaps', () => {
  it('intervalos medio abiertos', () => {
    expect(overlaps(T('10:00'), 30, T('10:30'), 15)).toBe(false);
    expect(overlaps(T('10:00'), 30, T('10:29'), 15)).toBe(true);
  });
  it('cruza la medianoche', () => {
    expect(overlaps(T('23:45'), 30, new Date('2026-12-08T00:10:00Z'), 15)).toBe(true);
  });
});

describe('etiquetas y día', () => {
  it('ticketLabel', () => {
    expect(ticketLabel(7)).toBe('A-007');
    expect(ticketLabel(123)).toBe('A-123');
  });
  it('rdDayKey usa la hora de RD', () => {
    expect(rdDayKey(new Date('2026-12-07T03:30:00Z'))).toBe('2026-12-06');
  });
});
