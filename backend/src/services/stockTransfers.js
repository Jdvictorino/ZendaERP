// Lógica pura de transferencias entre almacenes y de las reglas de desactivación (sin base de datos).
import { quantityError } from './units.js';

// warehousesById y productsById solo traen lo de la empresa: lo que falte se trata como ajeno.
export function validateTransfer({ fromId, toId, lines, productsById, warehousesById }) {
  if (!fromId || !toId || fromId === toId) return 'El origen y el destino deben ser almacenes distintos.';
  for (const id of [fromId, toId]) {
    const w = warehousesById[id];
    if (!w) return 'Almacén no válido';
    if (w.type === 'transito') return 'El almacén de tránsito no se puede usar como origen ni destino.';
    if (!w.isActive) return 'No se puede transferir con un almacén inactivo.';
  }
  if (!Array.isArray(lines) || !lines.length) return 'Agrega al menos un producto.';
  const seen = new Set();
  for (const l of lines) {
    const p = productsById[l.productId];
    if (!p) return 'Uno de los productos no existe.';
    if (p.isKit) return `"${p.name || 'El producto'}" es un kit: los kits no tienen existencia propia y no se transfieren.`;
    const hasVariants = p.variants?.length > 0;
    if (hasVariants && !l.variantId) return 'Elige la variante de cada producto que las tenga.';
    if (l.variantId && !p.variants?.some((v) => v.id === l.variantId)) return 'La variante no corresponde al producto.';
    const key = `${l.productId}:${l.variantId || ''}`;
    if (seen.has(key)) return 'Hay un producto repetido en la transferencia.';
    seen.add(key);
    const err = quantityError({ quantity: l.quantity, allowFractions: p.allowFractions, hasPackaging: false });
    if (err) return err;
  }
  return null;
}

// Motivos (en español) por los que un almacén no se puede desactivar; vacío = se puede.
export function warehouseBlockers({ isDefault, type, stockRows, sentTransfers, openCounts, openOrders, lastForUsers = false }) {
  const out = [];
  if (isDefault) out.push('El almacén Principal no se puede desactivar.');
  if (type === 'transito') out.push('El almacén de tránsito no se puede desactivar.');
  if (stockRows) out.push('Todavía tiene existencia; transfiérela o ajústala a cero primero.');
  if (sentTransfers) out.push('Tiene transferencias enviadas pendientes de recibir.');
  if (openCounts) out.push('Tiene un conteo de inventario abierto.');
  if (openOrders) out.push('Tiene órdenes de compra pendientes de recibir.');
  if (lastForUsers) out.push('La sucursal tiene usuarios asignados y este es su último almacén activo.');
  return out;
}

export function branchBlockers({ isDefault, activeWarehouses, users = 0, openShifts = 0, registers = 0 }) {
  const out = [];
  if (isDefault) out.push('La sucursal Principal no se puede desactivar.');
  if (activeWarehouses) out.push('La sucursal tiene almacenes activos; desactívalos primero.');
  if (users) out.push(`La sucursal tiene ${users} ${users === 1 ? 'usuario asignado' : 'usuarios asignados'}; cámbialos de sucursal primero.`);
  if (openShifts) out.push('La sucursal tiene turnos de caja abiertos; ciérralos primero.');
  if (registers) out.push('Hay cajas asignadas a esta sucursal; cámbialas en Ajustes primero.');
  return out;
}
