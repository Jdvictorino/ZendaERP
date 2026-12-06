import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { moveStock, transitWarehouse } from '../services/warehouseStock.js';
import { validateTransfer } from '../services/stockTransfers.js';
import { isLimited, branchScope } from '../services/branchScope.js';
import { canTransferAction } from '../services/branchStock.js';

const router = Router();
router.use(authenticate);

const bad = (error, status = 400) => Object.assign(new Error(error), { status });
const num = (v) => (v == null ? null : Number(v));
const STATE_LABEL = { borrador: 'en borrador', enviada: 'enviada', recibida: 'recibida', cancelada: 'cancelada' };
const staff = ['admin', 'manager'];
const roles = rolesFor('stock-transfers');

const bodySchema = z.object({
  fromWarehouseId: z.string().min(1, 'Elige el almacén de origen'),
  toWarehouseId: z.string().min(1, 'Elige el almacén de destino'),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z.array(z.object({
    productId: z.string().min(1),
    variantId: z.string().min(1).nullable().optional(),
    quantity: z.number().finite()
  })).max(500)
});

const include = {
  fromWarehouse: { select: { name: true, branchId: true } },
  toWarehouse: { select: { name: true, branchId: true } },
  lines: { include: { product: { select: { name: true, code: true, unit: true, allowFractions: true } }, variant: { select: { name: true } } } }
};

const flat = (t) => ({
  id: t.id, number: t.number, status: t.status, notes: t.notes,
  fromWarehouseId: t.fromWarehouseId, fromWarehouseName: t.fromWarehouse?.name ?? null,
  toWarehouseId: t.toWarehouseId, toWarehouseName: t.toWarehouse?.name ?? null,
  createdAt: t.createdAt, sentAt: t.sentAt, receivedAt: t.receivedAt,
  lines: t.lines.map((l) => ({
    id: l.id, productId: l.productId, variantId: l.variantId, quantity: num(l.quantity),
    name: l.variant ? `${l.product.name} – ${l.variant.name}` : l.product.name,
    code: l.product.code, unit: l.product.unit, allowFractions: l.product.allowFractions
  }))
});

// Almacenes y productos de ESTA empresa: lo que no aparezca aquí es ajeno para validateTransfer
async function validateBody(tx, companyId, body) {
  const [warehouses, products] = await Promise.all([
    tx.warehouse.findMany({ where: { companyId, id: { in: [body.fromWarehouseId, body.toWarehouseId] } } }),
    tx.product.findMany({
      where: { companyId, id: { in: [...new Set(body.lines.map((l) => l.productId))] } },
      select: { id: true, name: true, isKit: true, allowFractions: true, variants: { select: { id: true } } }
    })
  ]);
  const err = validateTransfer({
    fromId: body.fromWarehouseId, toId: body.toWarehouseId, lines: body.lines,
    productsById: Object.fromEntries(products.map((p) => [p.id, p])),
    warehousesById: Object.fromEntries(warehouses.map((w) => [w.id, w]))
  });
  if (err) throw bad(err);
}

// Un limitado solo crea o edita desde un almacén de su sucursal (el destino es libre)
async function assertOwnOrigin(tx, req, body) {
  if (!isLimited(req.user)) return;
  const branchOf = await branchesOf(tx, req.companyId, [body.fromWarehouseId, body.toWarehouseId]);
  if (!canTransferAction(req.user, body, 'create', branchOf)) throw bad('Solo puedes transferir desde un almacén de tu sucursal', 403);
}

const lineData = (lines) => lines.map((l) => ({ productId: l.productId, variantId: l.variantId || null, quantity: l.quantity }));

// Sucursal de cada almacén por id (para las reglas de un usuario de sucursal)
async function branchesOf(tx, companyId, ids) {
  const ws = await tx.warehouse.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, branchId: true } });
  return Object.fromEntries(ws.map((w) => [w.id, w.branchId]));
}
const branchesOfTransfer = (t) => ({ [t.fromWarehouseId]: t.fromWarehouse?.branchId, [t.toWarehouseId]: t.toWarehouse?.branchId });

// Un limitado no ve (404) las transferencias ajenas y recibe 403 en acciones que no le tocan
function assertTransfer(req, t, action) {
  const branchOf = branchesOfTransfer(t);
  if (!canTransferAction(req.user, t, 'view', branchOf)) throw bad('Transferencia no encontrada', 404);
  if (!canTransferAction(req.user, t, action, branchOf)) throw bad('Tu sucursal no puede realizar esta acción en esta transferencia', 403);
}

// Bloquea la transferencia y exige el estado esperado; devuelve la transferencia con sus líneas
async function lockTransfer(tx, req, expected, action) {
  const rows = await tx.$queryRaw`SELECT id FROM stock_transfers WHERE id = ${req.params.id} AND "companyId" = ${req.companyId} FOR UPDATE`;
  if (!rows.length) throw bad('Transferencia no encontrada', 404);
  const t = await tx.stockTransfer.findFirst({ where: { id: req.params.id, companyId: req.companyId }, include });
  assertTransfer(req, t, action);
  if (!expected.includes(t.status)) throw bad(`La transferencia ya no está ${expected.map((s) => STATE_LABEL[s]).join(' ni ')}`, 409);
  return t;
}

router.get('/', authorize(...roles), async (req, res, next) => {
  try {
    const where = { companyId: req.companyId };
    const scope = await branchScope(req);
    if (scope) where.OR = [{ fromWarehouse: { branchId: scope } }, { toWarehouse: { branchId: scope } }];
    const list = await prisma.stockTransfer.findMany({ where, include, orderBy: { number: 'desc' } });
    res.json(list.map((t) => ({ ...flat(t), lines: undefined, totalLines: t.lines.length })));
  } catch (error) { next(error); }
});

router.get('/:id', authorize(...roles), async (req, res, next) => {
  try {
    const t = await prisma.stockTransfer.findFirst({ where: { id: req.params.id, companyId: req.companyId }, include });
    if (!t) throw bad('Transferencia no encontrada', 404);
    assertTransfer(req, t, 'view');
    res.json(flat(t));
  } catch (error) { next(error); }
});

router.post('/', authorize(...roles), async (req, res, next) => {
  try {
    const body = bodySchema.parse(req.body);
    const created = await prisma.$transaction(async (tx) => {
      await validateBody(tx, req.companyId, body);
      await assertOwnOrigin(tx, req, body);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`stockTransfer:${req.companyId}`}))::text`;
      const { _max } = await tx.stockTransfer.aggregate({ where: { companyId: req.companyId }, _max: { number: true } });
      return tx.stockTransfer.create({
        data: {
          companyId: req.companyId, number: (_max.number || 0) + 1, fromWarehouseId: body.fromWarehouseId, toWarehouseId: body.toWarehouseId,
          notes: body.notes || null, createdById: req.user.id, lines: { create: lineData(body.lines) }
        },
        include
      });
    });
    res.status(201).json(flat(created));
  } catch (error) { next(error); }
});

router.put('/:id', authorize(...roles), async (req, res, next) => {
  try {
    const body = bodySchema.parse(req.body);
    const out = await prisma.$transaction(async (tx) => {
      await lockTransfer(tx, req, ['borrador'], 'send');
      await validateBody(tx, req.companyId, body);
      await assertOwnOrigin(tx, req, body);
      await tx.stockTransferLine.deleteMany({ where: { transferId: req.params.id } });
      return tx.stockTransfer.update({
        where: { id: req.params.id },
        data: { fromWarehouseId: body.fromWarehouseId, toWarehouseId: body.toWarehouseId, notes: body.notes || null, lines: { create: lineData(body.lines) } },
        include
      });
    });
    res.json(flat(out));
  } catch (error) { next(error); }
});

// Mueve todas las líneas de `fromId` a `toId` y deja un registro por línea; si una falla, la transacción entera se deshace
async function moveLines(tx, req, t, { fromId, toId, type }) {
  const owned = await tx.product.findMany({ where: { companyId: req.companyId, id: { in: t.lines.map((l) => l.productId) } }, select: { id: true } });
  const ok = new Set(owned.map((p) => p.id));
  if (t.lines.some((l) => !ok.has(l.productId))) throw bad('Uno de los productos de la transferencia ya no existe.', 409);
  // Orden fijo: dos transferencias a la vez toman las filas de existencia en el mismo orden
  const lines = [...t.lines].sort((a, b) => `${a.productId}:${a.variantId || ''}`.localeCompare(`${b.productId}:${b.variantId || ''}`));
  for (const l of lines) {
    const label = l.variant ? `${l.product.name} (${l.variant.name})` : l.product.name;
    const entries = type === 'entrada' && Array.isArray(l.lots) && l.lots.length ? l.lots : null;
    if (entries) {
      // Recibir: cada entrada va al mismo lote (lotId explícito: llega aunque el lote venciera en el tránsito)
      for (const e of entries) await moveStock(tx, { fromId, toId, productId: l.productId, variantId: l.variantId, lotId: e.lotId ?? null, quantity: Number(e.quantity), label });
    } else {
      const takes = await moveStock(tx, { fromId, toId, productId: l.productId, variantId: l.variantId, quantity: Number(l.quantity), label });
      // Enviar: el reparto por lotes (sin vencidos) queda en la línea; sin lotes no se toca
      if (type === 'salida' && takes?.some((t) => t.lotId)) {
        await tx.stockTransferLine.update({ where: { id: l.id }, data: { lots: takes.map((t) => ({ productId: l.productId, variantId: l.variantId ?? null, lotId: t.lotId, quantity: t.quantity })) } });
      }
    }
    await tx.inventoryLog.create({
      data: {
        productId: l.productId, userId: req.user.id, type, quantity: Number(l.quantity),
        reason: `Transferencia #${t.number}`, referenceId: t.id, referenceType: 'stockTransfer'
      }
    });
  }
}

router.post('/:id/send', authorize(...roles), async (req, res, next) => {
  try {
    const out = await prisma.$transaction(async (tx) => {
      const t = await lockTransfer(tx, req, ['borrador'], 'send');
      // Desde el borrador pudo cambiar algo (almacén desactivado, producto vuelto kit o con variantes): se valida otra vez
      await validateBody(tx, req.companyId, { fromWarehouseId: t.fromWarehouseId, toWarehouseId: t.toWarehouseId, lines: t.lines.map((l) => ({ ...l, quantity: Number(l.quantity) })) });
      const transit = await transitWarehouse(tx, req.companyId);
      await moveLines(tx, req, t, { fromId: t.fromWarehouseId, toId: transit.id, type: 'salida' });
      return tx.stockTransfer.update({ where: { id: t.id }, data: { status: 'enviada', sentById: req.user.id, sentAt: new Date() }, include });
    }, { timeout: 60000 });
    res.json(flat(out));
  } catch (error) { next(error); }
});

router.post('/:id/receive', authorize(...roles), async (req, res, next) => {
  try {
    const out = await prisma.$transaction(async (tx) => {
      const t = await lockTransfer(tx, req, ['enviada'], 'receive');
      const transit = await transitWarehouse(tx, req.companyId);
      const dest = await tx.warehouse.count({ where: { id: t.toWarehouseId, companyId: req.companyId } });
      if (!dest) throw bad('Almacén no válido');
      await moveLines(tx, req, t, { fromId: transit.id, toId: t.toWarehouseId, type: 'entrada' });
      return tx.stockTransfer.update({ where: { id: t.id }, data: { status: 'recibida', receivedById: req.user.id, receivedAt: new Date() }, include });
    }, { timeout: 60000 });
    res.json(flat(out));
  } catch (error) { next(error); }
});

// Solo en borrador: lo enviado ya movió existencia y se cierra recibiéndolo
router.post('/:id/cancel', authorize(...staff), async (req, res, next) => {
  try {
    const out = await prisma.$transaction(async (tx) => {
      await lockTransfer(tx, req, ['borrador'], 'cancel');
      return tx.stockTransfer.update({ where: { id: req.params.id }, data: { status: 'cancelada' }, include });
    });
    res.json(flat(out));
  } catch (error) { next(error); }
});

export default router;
