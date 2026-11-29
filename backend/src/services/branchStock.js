// Existencia y permisos por sucursal (funciones puras).
import { isLimited } from './branchScope.js';

// Suma la existencia por producto/variante solo en los almacenes dados (los normales de la sucursal: el tránsito no entra).
// Devuelve Map "productId:variantId" (variantId vacío si no hay) -> cantidad.
export function branchStock(rows, warehouseIds) {
  const ids = new Set(warehouseIds);
  const out = new Map();
  for (const r of rows) {
    if (!ids.has(r.warehouseId)) continue;
    const key = `${r.productId}:${r.variantId || ''}`;
    out.set(key, (out.get(key) || 0) + Number(r.quantity));
  }
  return out;
}

// view: origen o destino propio; create/send/cancel: origen propio; receive: destino propio. Quien ve todo puede todo.
export function canTransferAction(user, transfer, action, branchOf) {
  if (!isLimited(user)) return true;
  const mineFrom = branchOf[transfer.fromWarehouseId] === user.branchId;
  const mineTo = branchOf[transfer.toWarehouseId] === user.branchId;
  if (action === 'view') return mineFrom || mineTo;
  if (action === 'receive') return mineTo;
  return mineFrom;
}
