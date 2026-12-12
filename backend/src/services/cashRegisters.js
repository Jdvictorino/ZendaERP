// Los turnos de cajas retiradas siguen disponibles para consulta y cierre.
const ARCHIVED_REGISTER_PREFIX = 'barber:';

export const isArchivedRegister = (id) =>
  typeof id === 'string' && id.startsWith(ARCHIVED_REGISTER_PREFIX);

export const activeRegisterWhere = {
  OR: [{ registerId: null }, { NOT: { registerId: { startsWith: ARCHIVED_REGISTER_PREFIX } } }],
};
