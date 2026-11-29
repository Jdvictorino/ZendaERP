// Alcance por sucursal: un usuario limitado (con sucursal y sin acceso total) solo ve y opera lo de su sucursal.
import prisma from '../db.js';
import { httpError } from './ncfService.js';

export const isLimited = (user) => !!user && user.branchId != null && user.role !== 'admin' && !user.isAdmin;

// Limitado: su sucursal (la query se ignora). Quien ve todo: el ?branchId= si es una sucursal de la empresa, si no null.
export async function branchScope(req, tx = prisma) {
  if (isLimited(req.user)) return req.user.branchId;
  const id = req.query?.branchId;
  if (typeof id !== 'string' || !id) return null;
  const branch = await tx.branch.findFirst({ where: { id, companyId: req.companyId }, select: { id: true } });
  return branch ? branch.id : null;
}

export const scopeWhere = (scope, field = 'branchId') => (scope ? { [field]: scope } : {});

// Otra sucursal se trata como inexistente (mismo 404 que "no encontrado")
export function assertInScope(doc, scope, message = 'No encontrado') {
  if (scope && doc.branchId !== scope) throw httpError(404, message);
}

export function denyLimited(req, res, next) {
  if (isLimited(req.user)) return res.status(403).json({ error: 'Esta sección no está disponible para usuarios de sucursal' });
  next();
}

// Regla de sucursal de un usuario: 'error' (el cliente pidió un almacén de otra sucursal), 'clear' (cambió la sucursal y su
// almacén ya no corresponde) o 'keep'. warehouseBranchId es la sucursal del almacén (undefined si no existe).
export function branchWarehouseDecision({ branchId, warehouseId, warehouseBranchId, warehouseRequested }) {
  if (!branchId || !warehouseId || warehouseBranchId === branchId) return 'keep';
  return warehouseRequested ? 'error' : 'clear';
}

export async function branchOfWarehouse(tx, warehouseId) {
  if (!warehouseId) return null;
  const w = await tx.warehouse.findFirst({ where: { id: warehouseId }, select: { branchId: true } });
  return w?.branchId ?? null;
}

// Primer almacén normal activo de la sucursal (por nombre)
export const workWarehouseForBranch = (tx, companyId, branchId) =>
  tx.warehouse.findFirst({ where: { companyId, branchId, type: 'normal', isActive: true }, orderBy: { name: 'asc' } });
