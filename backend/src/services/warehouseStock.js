// Existencia por almacén (warehouse_stock). products.stock y product_variants.stock son totales que mantienen los
// disparadores de la base: el código nunca los escribe, todo movimiento pasa por aquí.
import { httpError } from './ncfService.js';
import { formatQty, unitOf, roundQty } from './units.js';
import { isLimited, workWarehouseForBranch } from './branchScope.js';
import { hoyRD, planLotTake } from './lots.js';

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
  // El bloqueo de ensureWarehouses dura lo que la transacción: con el cliente base se abre una
  if (tx.$transaction) await tx.$transaction((t) => ensureWarehouses(t, companyId));
  else await ensureWarehouses(tx, companyId);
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
  // Un usuario de sucursal solo opera con los almacenes de la suya
  const branchId = isLimited(user) ? user.branchId : null;
  if (branchId) {
    if (requestedId != null && requestedId !== '') {
      if (typeof requestedId !== 'string') throw httpError(400, 'Almacén no válido');
      const w = await tx.warehouse.findFirst({ where: { id: requestedId, companyId, branchId } });
      if (!w || w.type === 'transito') throw httpError(400, 'Almacén no válido');
      return w;
    }
    if (user.warehouseId) {
      const w = await tx.warehouse.findFirst({ where: { id: user.warehouseId, companyId, branchId, isActive: true } });
      if (w && w.type !== 'transito') return w;
    }
    const first = await workWarehouseForBranch(tx, companyId, branchId);
    if (!first) throw httpError(400, 'Tu sucursal no tiene un almacén activo');
    return first;
  }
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

// Para listas que solo muestran: una sucursal sin almacén activo da null en vez de 400 (un almacén pedido inválido sigue fallando)
export const resolveWarehouseOrNull = (tx, opts) =>
  resolveWarehouse(tx, opts).catch((e) => { if (e.status !== 400 || opts.requestedId) throw e; return null; });

// Un solo INSERT … ON CONFLICT contra el único NULLS NOT DISTINCT (warehouseId, productId, variantId, lotId): Prisma no
// hace upsert con él y en Postgres un create que choca (P2002) aborta la transacción entera. lotId null = "Sin lote".
export async function addStock(tx, { warehouseId, productId, variantId = null, lotId = null, quantity: raw }) {
  const quantity = positiveQty(raw);
  await tx.$executeRaw`INSERT INTO "warehouse_stock" ("id", "warehouseId", "productId", "variantId", "lotId", "quantity", "updatedAt")
    VALUES (gen_random_uuid()::text, ${warehouseId}, ${productId}, ${variantId}, ${lotId}, ${quantity}, now())
    ON CONFLICT ("warehouseId", "productId", "variantId", "lotId")
    DO UPDATE SET "quantity" = "warehouse_stock"."quantity" + EXCLUDED."quantity", "updatedAt" = now()`;
}

// Producto y variante se buscan dentro de la empresa del almacén: un id ajeno no revela nombres de otra empresa
async function shortage(tx, { warehouseId, productId, variantId, label, quantity, available, expiredQty = 0 }) {
  const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId } });
  const [product, variant] = await Promise.all([
    warehouse ? tx.product.findFirst({ where: { id: productId, companyId: warehouse.companyId }, select: { name: true, unit: true } }) : null,
    variantId && !label ? tx.productVariant.findFirst({ where: { id: variantId, productId }, select: { name: true } }) : null,
  ]);
  if (!product || !warehouse) return httpError(409, 'Uno de los productos del pedido no existe.');
  const name = label || (variant ? `${product.name} (${variant.name})` : product.name);
  if (expiredQty > 0) return httpError(409, `Stock insuficiente para "${name}" en ${warehouse.name}: hay ${formatQty(expiredQty)} vencidas que no se pueden vender`);
  const unit = unitOf(product.unit).abbr;
  return httpError(409, `Stock insuficiente para "${name}" en ${warehouse.name}. Disponible: ${formatQty(available, unit)}, pedido: ${formatQty(quantity, unit)} (en la unidad base del producto).`);
}

// Devuelve el reparto [{ lotId, quantity }]. lotId undefined: si el producto controla lotes reparte por vencimiento
// (planLotTake); null o un id: solo esa fila, aunque el lote esté vencido (un ajuste de salida que elige el lote).
// Nunca deja negativo: la condición quantity >= cantidad va en el mismo UPDATE (vale con dos ventas a la vez).
export async function takeStock(tx, { warehouseId, productId, variantId = null, lotId, quantity: raw, label, today = hoyRD() }) {
  const quantity = positiveQty(raw);
  if (lotId === undefined) {
    const product = await tx.product.findFirst({ where: { id: productId }, select: { tracksLots: true } });
    if (product?.tracksLots) return takeLots(tx, { warehouseId, productId, variantId, quantity, label, today });
    lotId = null;
  }
  const { count } = await tx.warehouseStock.updateMany({
    where: { warehouseId, productId, variantId, lotId, quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (count > 0) return [{ lotId, quantity }];
  const row = await tx.warehouseStock.findFirst({ where: { warehouseId, productId, variantId, lotId }, select: { quantity: true } });
  throw await shortage(tx, { warehouseId, productId, variantId, label, quantity, available: row?.quantity ?? 0 });
}

// Bloquea en orden por id todas las filas del almacén para ese producto o variante (dos ventas a la vez no se cruzan)
async function takeLots(tx, { warehouseId, productId, variantId, quantity, label, today }) {
  const rows = await tx.$queryRaw`SELECT s.id, s."lotId", s.quantity, l.code, l."expiresAt"
    FROM "warehouse_stock" s LEFT JOIN "lots" l ON l.id = s."lotId"
    WHERE s."warehouseId" = ${warehouseId} AND s."productId" = ${productId} AND s."variantId" IS NOT DISTINCT FROM ${variantId}
    ORDER BY s.id FOR UPDATE OF s`;
  let plan;
  try { plan = planLotTake(rows, quantity, today); } catch (e) {
    if (e.available === undefined) throw e;
    throw await shortage(tx, { warehouseId, productId, variantId, label, quantity, available: e.available, expiredQty: e.expiredQty });
  }
  const idOf = new Map(rows.map((r) => [r.lotId, r.id]));
  for (const t of plan.takes) await tx.warehouseStock.update({ where: { id: idOf.get(t.lotId) }, data: { quantity: { decrement: t.quantity } } });
  return plan.takes;
}

// Mueve lo que takeStock sacó del origen, lote por lote, y devuelve el reparto.
export async function moveStock(tx, { fromId, toId, productId, variantId = null, lotId, quantity, label, today }) {
  const takes = await takeStock(tx, { warehouseId: fromId, productId, variantId, lotId, quantity, label, today });
  for (const t of takes) await addStock(tx, { warehouseId: toId, productId, variantId, lotId: t.lotId, quantity: t.quantity });
  return takes;
}

// Ajuste manual: deja el total de la empresa en `target` moviendo la diferencia en un solo almacén (el de trabajo).
// Solo para productos sin lotes: el PUT del producto o la variante rechaza `stock` si controla lotes.
export async function setTotal(tx, { warehouseId, productId, variantId = null, current, target, label }) {
  const diff = roundQty(Number(target) - Number(current));
  if (diff > 0) await addStock(tx, { warehouseId, productId, variantId, quantity: diff });
  else if (diff < 0) await takeStock(tx, { warehouseId, productId, variantId, quantity: -diff, label });
}

// Bloquea en el orden de una venta (fila del almacén y luego el total, que su disparador toca) y devuelve el total de la
// empresa, que ya no cambia hasta el fin de la transacción. Bloquear el total primero cruzaba los bloqueos con una venta.
// shortcut: sin fila en el almacén no hay qué bloquear; si otra operación la crea a la vez, Postgres corta el cruce y el 409 pide reintentar.
export async function lockTotal(tx, { warehouseId, productId, variantId = null }) {
  if (variantId) {
    await tx.$queryRaw`SELECT id FROM "warehouse_stock" WHERE "warehouseId" = ${warehouseId} AND "variantId" = ${variantId} ORDER BY id FOR UPDATE`;
    const [v] = await tx.$queryRaw`SELECT stock FROM product_variants WHERE id = ${variantId} AND "productId" = ${productId} FOR UPDATE`;
    if (!v) throw httpError(404, 'Variante no encontrada');
    return Number(v.stock);
  }
  await tx.$queryRaw`SELECT id FROM "warehouse_stock" WHERE "warehouseId" = ${warehouseId} AND "productId" = ${productId} AND "variantId" IS NULL ORDER BY id FOR UPDATE`;
  const [p] = await tx.$queryRaw`SELECT stock FROM products WHERE id = ${productId} FOR UPDATE`;
  if (!p) throw httpError(404, 'Producto no encontrado');
  return Number(p.stock);
}

const keyOf = (k) => `${k.productId}:${k.variantId || ''}`;

// Existencia en un almacén para varias claves { productId, variantId } (suma de sus lotes); 0 si no hay fila.
// saleable: sin los lotes vencidos (lo que se puede vender hoy).
export async function stockIn(tx, warehouseId, keys, { saleable = false, today = hoyRD() } = {}) {
  const rows = await tx.warehouseStock.findMany({
    where: {
      warehouseId, productId: { in: [...new Set(keys.map((k) => k.productId))] },
      ...(saleable && { OR: [{ lotId: null }, { lot: { expiresAt: { gte: new Date(today) } } }] }),
    },
    select: { productId: true, variantId: true, quantity: true },
  });
  const found = new Map();
  for (const r of rows) found.set(keyOf(r), roundQty((found.get(keyOf(r)) ?? 0) + Number(r.quantity)));
  return new Map(keys.map((k) => [keyOf(k), found.get(keyOf(k)) ?? 0]));
}
