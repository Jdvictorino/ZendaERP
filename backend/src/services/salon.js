// Barberos: turno de caja propio y ajustes del salón (settings.salon).

// Caja propia del barbero: así no choca con la regla "un turno abierto por caja" (registerId nulo cuenta como una caja)
export const barberRegisterId = (userId) => 'barber:' + userId;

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
