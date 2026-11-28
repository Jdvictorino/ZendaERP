// Existencia por almacén (warehouse_stock). products.stock y product_variants.stock son totales que mantienen los
// disparadores de la base: el código nunca los escribe, todo movimiento pasa por aquí.
import { httpError } from './ncfService.js';
import { formatQty, unitOf, roundQty } from './units.js';

// Empresas creadas después de la migración (registro, importación) no traen sucursal ni almacenes: se crean al primer uso.
// El bloqueo por empresa (y los únicos parciales de la migración) evitan duplicados con dos peticiones a la vez.
export async function ensureWarehouses(tx, companyId) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouses:${companyId}`}))::text`;
  const [branch, principal, transit] = await Promise.all([
    tx.branch.findFirst({ where: { companyId, isDefault: true } }),
    tx.warehouse.findFirst({ where: { companyId, isDefault: true } }),
    tx.warehouse.findFirst({ where: { companyId, type: 'transito' } }),
  ]);
  const branchId = (branch || await tx.branch.create({ data: { companyId, name: 'Principal', isDefault: true } })).id;
  if (!principal) await tx.warehouse.create({ data: { companyId, branchId, name: 'Principal', type: 'normal', isDefault: true } });
  if (!transit) await tx.warehouse.create({ data: { companyId, branchId, name: 'En tránsito', type: 'transito' } });
}

async function findOrEnsure(tx, companyId, where) {
  const found = await tx.warehouse.findFirst({ where });
  if (found) return found;
  await ensureWarehouses(tx, companyId);
  return tx.warehouse.findFirst({ where });
}

export const defaultWarehouse = (tx, companyId) => findOrEnsure(tx, companyId, { companyId, isDefault: true });
export const transitWarehouse = (tx, companyId) => findOrEnsure(tx, companyId, { companyId, type: 'transito' });

function positiveQty(quantity) {
  const q = Number(quantity);
  if (!Number.isFinite(q) || q <= 0) throw httpError(400, 'La cantidad debe ser un número mayor que 0.');
  return q;
}

// El pedido (aunque esté inactivo: documentos ya creados y ventas en cola), si no el del usuario activo, si no el Principal.
export async function resolveWarehouse(tx, { companyId, user, requestedId }) {
  if (requestedId != null && requestedId !== '') {
    if (typeof requestedId !== 'string') throw httpError(400, 'Almacén no válido');
    const w = await tx.warehouse.findFirst({ where: { id: requestedId, companyId } });
    if (!w || w.type === 'transito') throw httpError(400, 'Almacén no válido');
    return w;
  }
  if (user?.warehouseId) {
    const w = await tx.warehouse.findFirst({ where: { id: user.warehouseId, companyId, isActive: true } });
    if (w && w.type !== 'transito') return w;
  }
  return defaultWarehouse(tx, companyId);
}

// Un solo INSERT … ON CONFLICT: los únicos son parciales (Prisma no hace upsert con ellos) y en Postgres un create que
// choca (P2002) aborta la transacción entera, así que "create y reintentar" no sirve dentro de un $transaction.
export async function addStock(tx, { warehouseId, productId, variantId = null, quantity: raw }) {
  const quantity = positiveQty(raw);
  if (variantId) {
    await tx.$executeRaw`INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
      VALUES (gen_random_uuid()::text, ${warehouseId}, ${productId}, ${variantId}, ${quantity}, now())
      ON CONFLICT ("warehouseId", "variantId") WHERE "variantId" IS NOT NULL
      DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now()`;
  } else {
    await tx.$executeRaw`INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "quantity", "updatedAt")
      VALUES (gen_random_uuid()::text, ${warehouseId}, ${productId}, NULL, ${quantity}, now())
      ON CONFLICT ("warehouseId", "productId") WHERE "variantId" IS NULL
      DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now()`;
  }
}

// Nunca deja negativo: la condición quantity >= cantidad va en el mismo UPDATE (vale con dos ventas a la vez).
export async function takeStock(tx, { warehouseId, productId, variantId = null, quantity: raw, label }) {
  const quantity = positiveQty(raw);
  const { count } = await tx.warehouseStock.updateMany({
    where: { warehouseId, productId, variantId, quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (count > 0) return;
  const [row, warehouse, product, variant] = await Promise.all([
    tx.warehouseStock.findFirst({ where: { warehouseId, productId, variantId }, select: { quantity: true } }),
    tx.warehouse.findFirst({ where: { id: warehouseId } }),
    tx.product.findFirst({ where: { id: productId }, select: { name: true, unit: true } }),
    variantId && !label ? tx.productVariant.findFirst({ where: { id: variantId }, select: { name: true } }) : null,
  ]);
  if (!product || !warehouse) throw httpError(409, 'Uno de los productos del pedido no existe.');
  const name = label || (variant ? `${product.name} (${variant.name})` : product.name);
  const unit = unitOf(product.unit).abbr;
  throw httpError(409, `Stock insuficiente para "${name}" en ${warehouse.name}. Disponible: ${formatQty(row?.quantity ?? 0, unit)}, pedido: ${formatQty(quantity, unit)} (en la unidad base del producto).`);
}

export async function moveStock(tx, { fromId, toId, productId, variantId = null, quantity, label }) {
  await takeStock(tx, { warehouseId: fromId, productId, variantId, quantity, label });
  await addStock(tx, { warehouseId: toId, productId, variantId, quantity });
}

// Ajuste manual: deja el total de la empresa en `target` moviendo la diferencia en un solo almacén (el de trabajo).
export async function setTotal(tx, { warehouseId, productId, variantId = null, current, target, label }) {
  const diff = roundQty(Number(target) - Number(current));
  if (diff > 0) await addStock(tx, { warehouseId, productId, variantId, quantity: diff });
  else if (diff < 0) await takeStock(tx, { warehouseId, productId, variantId, quantity: -diff, label });
}

const keyOf = (k) => `${k.productId}:${k.variantId || ''}`;

// Existencia en un almacén para varias claves { productId, variantId }; 0 si no hay fila.
export async function stockIn(tx, warehouseId, keys) {
  const rows = await tx.warehouseStock.findMany({
    where: { warehouseId, productId: { in: [...new Set(keys.map((k) => k.productId))] } },
    select: { productId: true, variantId: true, quantity: true },
  });
  const found = new Map(rows.map((r) => [keyOf(r), Number(r.quantity)]));
  return new Map(keys.map((k) => [keyOf(k), found.get(keyOf(k)) ?? 0]));
}
