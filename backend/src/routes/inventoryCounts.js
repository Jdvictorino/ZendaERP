import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { quantityError } from '../services/units.js';
import { countLinesFor, overlapError, maskCount, reviewLines, planApply, splitCounted } from '../services/inventoryCounts.js';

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
  ])
});

const lineInclude = {
  product: { select: { name: true, code: true, barcode: true, unit: true, allowFractions: true, costPrice: true } },
  variant: { select: { name: true, barcode: true } }
};

// Línea plana para la app; las cantidades de Prisma (Decimal) pasan a Number
const flatLine = (l) => ({
  id: l.id, productId: l.productId, variantId: l.variantId,
  name: l.variant ? `${l.product.name} – ${l.variant.name}` : l.product.name,
  productName: l.product.name, variantName: l.variant?.name || null,
  code: l.product.code, barcode: l.variant?.barcode || l.product.barcode, unit: l.product.unit,
  allowFractions: l.product.allowFractions,
  countedQty: num(l.countedQty), systemQty: num(l.systemQty), countedAt: l.countedAt,
  unitCost: num(l.unitCost), difference: num(l.difference)
});

const flatCount = (c, lines) => ({
  id: c.id, number: c.number, name: c.name, scope: c.scope, status: c.status,
  shortageValue: num(c.shortageValue), surplusValue: num(c.surplusValue),
  createdAt: c.createdAt, appliedAt: c.appliedAt, lines
});

// Bloquea el conteo y exige el estado esperado; devuelve el conteo
async function lockCount(tx, req, expected) {
  const rows = await tx.$queryRaw`SELECT id FROM inventory_counts WHERE id = ${req.params.id} AND "companyId" = ${req.companyId} FOR UPDATE`;
  if (!rows.length) throw bad('Conteo no encontrado', 404);
  const count = await tx.inventoryCount.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
  if (!expected.includes(count.status)) {
    throw bad(`El conteo ya no está ${expected.map((s) => STATE_LABEL[s]).join(' ni ')}`, 409);
  }
  return count;
}

router.get('/', authorize(...rolesFor('inventory-counts')), async (req, res, next) => {
  try {
    const counts = await prisma.inventoryCount.findMany({
      where: { companyId: req.companyId },
      select: { id: true, number: true, name: true, status: true, createdAt: true, appliedAt: true, lines: { select: { countedQty: true } } },
      orderBy: { number: 'desc' }
    });
    res.json(counts.map(({ lines, ...c }) => ({ ...c, totalLines: lines.length, countedLines: lines.filter((l) => l.countedQty != null).length })));
  } catch (error) { next(error); }
});

// Antes de /:id para que "applied" no se lea como un id
router.get('/applied', authorize(...rolesFor('finance-accounting', 'products')), async (req, res, next) => {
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
      include: { lines: { include: lineInclude } }
    });
    if (!count) throw bad('Conteo no encontrado', 404);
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
        select: { id: true, isKit: true, status: true, categoryId: true, variants: { select: { id: true } } }
      });
      let newLines;
      try { newLines = countLinesFor(products, data.scope); } catch (e) { throw bad(e.message); }
      const open = await tx.inventoryCountLine.findMany({
        where: { count: { companyId: req.companyId, status: { in: ['abierto', 'en_revision'] } } },
        select: { productId: true, variantId: true, count: { select: { number: true } } }
      });
      const overlap = overlapError(newLines, open.map((l) => ({ productId: l.productId, variantId: l.variantId, countNumber: l.count.number })));
      if (overlap) throw bad(overlap, 409);
      const { _max } = await tx.inventoryCount.aggregate({ where: { companyId: req.companyId }, _max: { number: true } });
      const made = await tx.inventoryCount.create({
        data: {
          companyId: req.companyId, number: (_max.number || 0) + 1, name: data.name, scope: data.scope, createdById: req.user.id,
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
      await lockCount(tx, req, ['abierto']);
      const cur = await tx.inventoryCountLine.findFirst({ where: { id: req.params.lineId, countId: req.params.id }, include: lineInclude });
      if (!cur) throw bad('Línea no encontrada', 404);
      let data = { countedQty: null, systemQty: null, countedById: null, countedAt: null };
      if (countedQty !== null) {
        // 0 es un conteo válido; quantityError solo se aplica a cantidades positivas
        const err = countedQty > 0 ? quantityError({ quantity: countedQty, allowFractions: cur.product.allowFractions, hasPackaging: false }) : null;
        if (err) throw bad(err);
        // Lectura puntual de la existencia; al aplicar se vuelve a leer con bloqueo, por eso el ajuste final es correcto
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${cur.productId} AND "companyId" = ${req.companyId} FOR UPDATE`;
        let stock;
        if (cur.variantId) {
          const v = await tx.productVariant.findFirst({ where: { id: cur.variantId, productId: cur.productId, product: { companyId: req.companyId } }, select: { stock: true } });
          stock = v?.stock;
        } else {
          const p = await tx.product.findFirst({ where: { id: cur.productId, companyId: req.companyId }, select: { stock: true } });
          stock = p?.stock;
        }
        if (stock == null) throw bad('No se encontró la existencia del producto', 404);
        data = { countedQty, systemQty: Number(stock), countedById: req.user.id, countedAt: new Date() };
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
      const productIds = [...new Set(changed.map((l) => l.productId))].sort();
      const variantIds = [...new Set(changed.filter((l) => l.variantId).map((l) => l.variantId))].sort();
      const current = {};
      const cost = {};
      if (productIds.length) {
        const rows = await tx.$queryRaw`SELECT id, stock, "costPrice" FROM products WHERE id = ANY(${productIds}) AND "companyId" = ${req.companyId} ORDER BY id FOR UPDATE`;
        for (const r of rows) { cost[r.id] = Number(r.costPrice); current[`${r.id}:`] = Number(r.stock); }
      }
      if (variantIds.length) {
        const rows = await tx.$queryRaw`SELECT v.id, v."productId", v.stock FROM product_variants v JOIN products p ON p.id = v."productId" WHERE v.id = ANY(${variantIds}) AND p."companyId" = ${req.companyId} ORDER BY v.id FOR UPDATE OF v`;
        for (const r of rows) current[`${r.productId}:${r.id}`] = Number(r.stock);
      }
      // Líneas sin diferencia: solo se guarda su costo, sin bloquear
      const rest = [...new Set(counted.map((l) => l.productId))].filter((id) => !(id in cost));
      if (rest.length) {
        for (const p of await tx.product.findMany({ where: { id: { in: rest }, companyId: req.companyId }, select: { id: true, costPrice: true } })) cost[p.id] = Number(p.costPrice);
      }
      const lines = changed;
      let plan;
      try { plan = planApply(lines, current, cost); } catch (e) { throw bad(e.message); }
      const byKey = Object.fromEntries(lines.map((l) => [`${l.productId}:${l.variantId || ''}`, l]));
      for (const u of plan.updates) {
        const l = byKey[`${u.productId}:${u.variantId || ''}`];
        if (u.variantId) {
          await tx.productVariant.updateMany({ where: { id: u.variantId, productId: u.productId, product: { companyId: req.companyId } }, data: { stock: u.next } });
        } else {
          await tx.product.updateMany({ where: { id: u.productId, companyId: req.companyId }, data: { stock: u.next } });
        }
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
