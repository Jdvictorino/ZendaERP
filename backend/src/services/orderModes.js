// Modo de pedidos: la licencia (availableOrderModes) decide cuáles puede elegir la empresa.
// El modo ya guardado siempre se acepta (el perfil de empresa lo reenvía sin cambios).
export const orderModeError = (settings, orderMode) => {
  const allowed = Array.isArray(settings?.availableOrderModes) ? settings.availableOrderModes : ['craft'];
  const current = settings?.orderMode || 'craft';
  return orderMode === current || allowed.includes(orderMode) ? null : 'Ese modo de pedidos no está habilitado para tu licencia';
};
