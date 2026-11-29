// Sucursal de una caja: la de su registro en settings.cash.registers; sin branchId, la Principal. Caja desconocida: null.
export function registerBranch(settings, registerId, defaultBranchId) {
  const reg = registerId ? (settings?.cash?.registers || []).find((r) => r.id === registerId) : null;
  return reg ? (reg.branchId || defaultBranchId || null) : null;
}

// Sucursal de un turno nuevo: la de su caja; sin caja, la del usuario o la Principal.
export const shiftBranch = ({ settings, registerId, userBranchId, defaultBranchId }) =>
  registerBranch(settings, registerId, defaultBranchId) ?? userBranchId ?? defaultBranchId ?? null;
