// Modo de pedidos: la licencia (availableOrderModes) decide cuáles puede elegir la empresa
export const orderModeError = (settings, orderMode) => {
  const allowed = Array.isArray(settings?.availableOrderModes) ? settings.availableOrderModes : ['craft'];
  return allowed.includes(orderMode) ? null : 'Ese modo de pedidos no está habilitado para tu licencia';
};
