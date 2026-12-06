import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { quantityError } from '../services/units.js';
import { resolveWarehouse, defaultWarehouse, addStock, takeStock, stockIn } from '../services/warehouseStock.js';
import { countLinesFor, keyOf, overlapError, maskCount, reviewLines, planApply, splitCounted } from '../services/inventoryCounts.js';
import { denyLimited, branchScope, scopeWhere, assertInScope } from '../services/branchScope.js';

const router = Router();
router.use(authenticate);

const bad = (error, status = 400) => Object.assign(new Error(error), { status });
const num = (v) => (v == null ? null : Number(v));
const STATE_LABEL = { abierto: 'abierto', en_revision: 'en revisión', aplicado: 'aplicado', cancelado: 'cancelado' };
const staff = ['admin', 'manager'];
const canSeeCosts = (role) => staff.includes(role);

const createSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(120),
  scope: z.discriminatedUnion('type', [
    z.object({ type: z.literal('todos') }),
    z.object({ type: z.literal('categoria'), categoryId: z.string().min(1) }),
    z.object({ type: z.literal('productos'), productIds: z.array(z.string().min(1)).min(1) })
  ]),
  warehouseId: z.string().optional().nullable()
});

const lineInclude = {
  product: { select: { name: true, code: true, barcode: true, unit: true, allowFractions: true, costPrice: true, tracksLots: true } },
  variant: { select: { name: true, barcode: true } },
  lot: { select: { code: true, expiresAt: true } }
};

// "Leche — Lote A1 (vence 05/01/2027)"; un producto con lotes sin lote queda "— Sin lote"
const lotSuffix = (l) => {
  if (l.lot) return ` — Lote ${l.lot.code}${l.lot.expiresAt ? ` (vence ${new Date(l.lot.expiresAt).toISOString().slice(0, 10).split('-').reverse().join('/')})` : ''}`;
  return l.product.tracksLots ? ' — Sin lote' : '';
};

// Línea plana para la app; las cantidades de Prisma (Decimal) pasan a Number
const flatLine = (l) => ({
  id: l.id, productId: l.productId, variantId: l.variantId, lotId: l.lotId,
  name: (l.variant ? `${l.product.name} – ${l.variant.name}` : l.product.name) + lotSuffix(l),
  productName: l.product.name, variantName: l.variant?.name || null,
  code: l.product.code, barcode: l.variant?.barcode || l.product.barcode, unit: l.product.unit,
  allowFractions: l.product.allowFractions,
  countedQty: num(l.countedQty), systemQty: num(l.systemQty), countedAt: l.countedAt,
  unitCost: num(l.unitCost), difference: num(l.difference)
});

const flatCount = (c, lines) => ({
  id: c.id, number: c.number, name: c.name, scope: c.scope, status: c.status,
  warehouseId: c.warehouseId, warehouseName: c.warehouse?.name ?? null,
  shortageValue: num(c.shortageValue), surplusValue: num(c.surplusValue),
  createdAt: c.createdAt, appliedAt: c.appliedAt, lines
});

// Bloquea el conteo y exige el estado esperado; devuelve el conteo
async function lockCount(tx, req, expected) {
  const rows = await tx.$queryRaw`SELECT id FROM inventory_counts WHERE id = ${req.params.id} AND "companyId" = ${req.companyId} FOR UPDATE`;
  if (!rows.length) throw bad('Conteo no encontrado', 404);
  const count = await tx.inventoryCount.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
  assertInScope(count, await branchScope(req, tx), 'Conteo no encontrado');
  if (!expected.includes(count.status)) {
    throw bad(`El conteo ya no está ${expected.map((s) => STATE_LABEL[s]).join(' ni ')}`, 409);
  }
  return count;
}

router.get('/', authorize(...rolesFor('inventory-counts')), async (req, res, next) => {
  try {
    const counts = await prisma.inventoryCount.findMany({
      where: { companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      select: { id: true, number: true, name: true, status: true, createdAt: true, appliedAt: true, warehouseId: true, warehouse: { select: { name: true } }, lines: { select: { countedQty: true } } },
      orderBy: { number: 'desc' }
    });
    res.json(counts.map(({ lines, warehouse, ...c }) => ({ ...c, warehouseName: warehouse?.name ?? null, totalLines: lines.length, countedLines: lines.filter((l) => l.countedQty != null).length })));
  } catch (error) { next(error); }
});

// Antes de /:id para que "applied" no se lea como un id
router.get('/applied', authorize(...rolesFor('finance-accounting', 'products')), denyLimited, async (req, res, next) => {
  try {
    const counts = await prisma.inventoryCount.findMany({
      where: { companyId: req.companyId, status: 'aplicado' },
      select: { id: true, number: true, name: true, appliedAt: true, shortageValue: true, surplusValue: true },
      orderBy: { appliedAt: 'desc' }
    });
    res.json(counts.map((c) => ({ ...c, shortageValue: num(c.shortageValue), surplusValue: num(c.surplusValue) })));
  } catch (error) { next(error); }
});

router.get('/:id', authorize(...rolesFor('inventory-counts')), async (req, res, next) => {
  try {
    const count = await prisma.inventoryCount.findFirst({
      where: { id: req.params.id, companyId: req.companyId },
      include: { lines: { include: lineInclude }, warehouse: { select: { name: true } } }
    });
    if (!count) throw bad('Conteo no encontrado', 404);
    assertInScope(count, await branchScope(req), 'Conteo no encontrado');
    const lines = count.lines.map(flatLine).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    let out = flatCount(count, lines);
    if (count.status === 'en_revision' && canSeeCosts(req.user.role)) {
      // El valor se calcula con el costo actual; al aplicar queda guardado el costo usado
      const cost = Object.fromEntries(count.lines.map((l) => [l.productId, Number(l.product.costPrice)]));
      out = { ...out, ...reviewLines(lines, cost) };
    }
    res.json(maskCount(out, req.user.role));
  } catch (error) { next(error); }
});

router.post('/', authorize(...rolesFor('inventory-counts')), async (req, res, next) => {
  try {
    const data = createSchema.parse(req.body);
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`inventoryCount:${req.companyId}`}))::text`;
      const products = await tx.product.findMany({
        where: { companyId: req.companyId, isKit: false },
        select: { id: true, isKit: true, status: true, categoryId: true, tracksLots: true, variants: { select: { id: true } } }
      });
      const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: data.warehouseId });
      const tracked = products.filter((p) => p.tracksLots).map((p) => p.id);
      const lotRows = tracked.length ? await tx.warehouseStock.findMany({ where: { warehouseId: warehouse.id, productId: { in: tracked }, quantity: { gt: 0 } }, select: { productId: true, variantId: true, lotId: true } }) : [];
      let newLines;
      try { newLines = countLinesFor(products, data.scope, lotRows); } catch (e) { throw bad(e.message); }
      // El solapamiento es por almacén: el mismo producto se puede contar en dos almacenes a la vez
      const open = await tx.inventoryCountLine.findMany({
        where: { count: { companyId: req.companyId, warehouseId: warehouse.id, status: { in: ['abierto', 'en_revision'] } } },
        select: { productId: true, variantId: true, lotId: true, count: { select: { number: true } } }
      });
      const overlap = overlapError(newLines, open.map((l) => ({ productId: l.productId, variantId: l.variantId, lotId: l.lotId, countNumber: l.count.number })));
      if (overlap) throw bad(overlap, 409);
      const { _max } = await tx.inventoryCount.aggregate({ where: { companyId: req.companyId }, _max: { number: true } });
      const made = await tx.inventoryCount.create({
        data: {
          companyId: req.companyId, number: (_max.number || 0) + 1, name: data.name, scope: data.scope, warehouseId: warehouse.id, branchId: warehouse.branchId, createdById: req.user.id,
        }
      });
      await tx.inventoryCountLine.createMany({ data: newLines.map((l) => ({ ...l, countId: made.id })) });
      return made;
    }, { timeout: 30000 });
    res.status(201).json({ id: created.id, number: created.number, name: created.name, status: created.status });
  } catch (error) { next(error); }
});

router.patch('/:id/lines/:lineId', authorize(...rolesFor('inventory-counts')), async (req, res, next) => {
  try {
    const { countedQty } = z.object({ countedQty: z.number().finite().min(0, 'La cantidad no puede ser negativa').max(99999999999, 'La cantidad es demasiado grande').nullable() }).parse(req.body);
    const line = await prisma.$transaction(async (tx) => {
      const count = await lockCount(tx, req, ['abierto']);
      const cur = await tx.inventoryCountLine.findFirst({ where: { id: req.params.lineId, countId: req.params.id }, include: lineInclude });
      if (!cur) throw bad('Línea no encontrada', 404);
      let data = { countedQty: null, systemQty: null, countedById: null, countedAt: null };
      if (countedQty !== null) {
        // 0 es un conteo válido; quantityError solo se aplica a cantidades positivas
        const err = countedQty > 0 ? quantityError({ quantity: countedQty, allowFractions: cur.product.allowFractions, hasPackaging: false }) : null;
        if (err) throw bad(err);
        // Lectura puntual de la existencia del almacén del conteo; al aplicar se vuelve a leer con bloqueo, por eso el ajuste final es correcto
        const owned = await tx.product.count({ where: { id: cur.productId, companyId: req.companyId } });
        if (!owned) throw bad('No se encontró la existencia del producto', 404);
        const warehouseId = count.warehouseId ?? (await defaultWarehouse(tx, req.companyId)).id;
        // Con lotes: la existencia de esa fila (lote o "Sin lote"); sin lotes, la de siempre
        const stock = (cur.lotId || cur.product.tracksLots)
          ? Number((await tx.warehouseStock.findFirst({ where: { warehouseId, productId: cur.productId, variantId: cur.variantId, lotId: cur.lotId }, select: { quantity: true } }))?.quantity ?? 0)
          : (await stockIn(tx, warehouseId, [{ productId: cur.productId, variantId: cur.variantId }])).get(keyOf(cur));
        data = { countedQty, systemQty: stock, countedById: req.user.id, countedAt: new Date() };
      }
      return tx.inventoryCountLine.update({ where: { id: cur.id }, data, include: lineInclude });
    });
    res.json(maskCount({ status: 'abierto', lines: [flatLine(line)] }, req.user.role).lines[0]);
  } catch (error) { next(error); }
});

const transition = (path, from, to, roles) => router.post(path, authorize(...roles), async (req, res, next) => {
  try {
    const out = await prisma.$transaction(async (tx) => {
      await lockCount(tx, req, from);
      return tx.inventoryCount.update({ where: { id: req.params.id }, data: { status: to }, select: { id: true, number: true, status: true } });
    });
    res.json(out);
  } catch (error) { next(error); }
});
transition('/:id/close', ['abierto'], 'en_revision', rolesFor('inventory-counts'));
transition('/:id/reopen', ['en_revision'], 'abierto', staff);
transition('/:id/cancel', ['abierto', 'en_revision'], 'cancelado', staff);

router.post('/:id/apply', authorize(...staff), async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const count = await lockCount(tx, req, ['en_revision']);
      const all = (await tx.inventoryCountLine.findMany({ where: { countId: count.id }, include: lineInclude })).map(flatLine);
      const { counted, changed } = splitCounted(all);
      // Solo se bloquea lo que cambia, en lote y por id: dos aplicaciones nunca se esperan entre sí
      const warehouseId = count.warehouseId ?? (await defaultWarehouse(tx, req.companyId)).id;
      const productIds = [...new Set(changed.filter((l) => !l.variantId).map((l) => l.productId))].sort();
      const variantIds = [...new Set(changed.filter((l) => l.variantId).map((l) => l.variantId))].sort();
      // Los productos del conteo son de la empresa: se revisa antes de tocar existencias
      const cost = {};
      for (const p of await tx.product.findMany({ where: { id: { in: [...new Set(counted.map((l) => l.productId))] }, companyId: req.companyId }, select: { id: true, costPrice: true } })) cost[p.id] = Number(p.costPrice);
      if (counted.some((l) => !(l.productId in cost))) throw bad('Uno de los productos del conteo ya no existe.', 409);
      // Una fila faltante equivale a 0; el bloqueo es sobre las filas de warehouse_stock del almacén
      const current = Object.fromEntries(changed.map((l) => [keyOf(l), 0]));
      const rows = await tx.$queryRaw`SELECT id, "productId", "variantId", "lotId", quantity FROM warehouse_stock
        WHERE "warehouseId" = ${warehouseId} AND (("variantId" IS NULL AND "productId" = ANY(${productIds}::text[])) OR "variantId" = ANY(${variantIds}::text[]))
        ORDER BY id FOR UPDATE`;
      for (const r of rows) current[keyOf(r)] = Number(r.quantity);
      const lines = changed;
      let plan;
      try { plan = planApply(lines, current, cost); } catch (e) { throw bad(e.message); }
      const byKey = Object.fromEntries(lines.map((l) => [keyOf(l), l]));
      for (const u of plan.updates) {
        const l = byKey[keyOf(u)];
        // lotId explícito (aunque sea null): suma o saca de esa fila, también de un lote vencido
        const move = { warehouseId, productId: u.productId, variantId: u.variantId, lotId: u.lotId ?? null, quantity: Math.abs(u.difference), label: l.name };
        if (u.difference > 0) await addStock(tx, move);
        else await takeStock(tx, move);
        await tx.inventoryLog.create({
          data: {
            productId: u.productId, userId: req.user.id, type: u.difference > 0 ? 'entrada' : 'salida',
            quantity: Math.abs(u.difference), previousStock: u.previous, newStock: u.next,
            reason: l.variantName ? `Conteo #${count.number} – ${l.variantName}` : `Conteo #${count.number}`,
            referenceId: count.id, referenceType: 'inventoryCount'
          }
        });
      }
      for (const l of counted) {
        await tx.inventoryCountLine.update({ where: { id: l.id }, data: { unitCost: cost[l.productId] ?? 0, difference: l.difference } });
      }
      return tx.inventoryCount.update({
        where: { id: count.id },
        data: { status: 'aplicado', shortageValue: plan.shortageValue, surplusValue: plan.surplusValue, appliedById: req.user.id, appliedAt: new Date() },
        select: { id: true, number: true, status: true, shortageValue: true, surplusValue: true, appliedAt: true }
      });
    }, { timeout: 60000 });
    res.json({ ...result, shortageValue: num(result.shortageValue), surplusValue: num(result.surplusValue) });
  } catch (error) { next(error); }
});

export default router;
