// Vencimientos: lotes con existencia por almacén, resumen para el tablero, corrección y baja por vencido.
import { Router } from 'express';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { branchScope, denyLimited } from '../services/branchScope.js';
import { resolveWarehouse, takeStock } from '../services/warehouseStock.js';
import { hoyRD, daysLeft, expiryWarningDays, validDate } from '../services/lots.js';
import { quantityError, roundQty } from '../services/units.js';
import { httpError } from '../services/ncfService.js';

const router = Router();
router.use(authenticate);

const dayAfter = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000);

// Filas lote × almacén con existencia, en los almacenes que ve la petición (los de su sucursal si es limitado)
async function lotRows(req, status) {
  const [scope, company] = await Promise.all([
    branchScope(req),
    prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } })
  ]);
  const today = hoyRD();
  const days = expiryWarningDays(company?.settings);
  const expiresAt = status === 'vencidos' ? { lt: new Date(today) }
    : status === 'por-vencer' ? { gte: new Date(today), lte: dayAfter(today, days) }
    : undefined;
  const rows = await prisma.warehouseStock.findMany({
    where: {
      quantity: { gt: 0 }, lotId: { not: null },
      lot: { companyId: req.companyId, ...(expiresAt && { expiresAt }) },
      warehouse: { companyId: req.companyId, type: 'normal', ...(scope && { branchId: scope }) }
    },
    select: {
      lotId: true, productId: true, quantity: true,
      lot: { select: { code: true, expiresAt: true, variant: { select: { name: true } }, product: { select: { name: true, unit: true } } } },
      warehouse: { select: { id: true, name: true } }
    },
    orderBy: [{ lot: { expiresAt: 'asc' } }, { lot: { code: 'asc' } }]
  });
  return { rows, today, days };
}

router.get('/', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    const status = ['vencidos', 'por-vencer'].includes(req.query.status) ? req.query.status : 'todos';
    const { rows, today, days } = await lotRows(req, status);
    res.json(rows.map((r) => ({
      lotId: r.lotId, productId: r.productId, productName: r.lot.product.name, unit: r.lot.product.unit, variantName: r.lot.variant?.name ?? null,
      code: r.lot.code, expiresAt: r.lot.expiresAt, daysLeft: daysLeft(r.lot.expiresAt, today), expiringSoon: daysLeft(r.lot.expiresAt, today) >= 0 && daysLeft(r.lot.expiresAt, today) <= days,
      warehouseId: r.warehouse.id, warehouseName: r.warehouse.name, quantity: Number(r.quantity)
    })));
  } catch (error) { next(error); }
});

// Productos distintos con algo vencido y con algo por vencer (para el tablero)
router.get('/summary', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    const { rows, today, days } = await lotRows(req, 'todos');
    const limit = dayAfter(today, days).toISOString().slice(0, 10);
    const expired = new Set();
    const soon = new Set();
    for (const r of rows) {
      const d = r.lot.expiresAt.toISOString().slice(0, 10);
      if (d < today) expired.add(r.productId);
      else if (d <= limit) soon.add(r.productId);
    }
    res.json({ expired: expired.size, expiringSoon: soon.size });
  } catch (error) { next(error); }
});

// Corrige el código o el vencimiento de un lote (único por producto y variante)
router.put('/:id', authorize('admin', 'manager'), denyLimited, async (req, res, next) => {
  try {
    const lot = await prisma.lot.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
    if (!lot) throw httpError(404, 'Lote no encontrado');
    const { code, expiresAt } = req.body;
    const data = {};
    if (code !== undefined) {
      if (typeof code !== 'string' || !code.trim()) throw httpError(400, 'El lote necesita un código');
      data.code = code.trim();
    }
    if (expiresAt !== undefined) {
      if (!validDate(expiresAt)) throw httpError(400, 'Fecha de vencimiento no válida');
      data.expiresAt = new Date(expiresAt);
    }
    const clash = async () => {
      const other = await prisma.lot.findFirst({ where: { productId: lot.productId, variantId: lot.variantId, code: data.code, id: { not: lot.id } } });
      return other && httpError(409, `El lote ${data.code} ya existe con vencimiento ${other.expiresAt.toISOString().slice(0, 10).split('-').reverse().join('/')}`);
    };
    if (data.code && data.code !== lot.code) { const e = await clash(); if (e) throw e; }
    try {
      res.json(await prisma.lot.update({ where: { id: lot.id }, data }));
    } catch (e) {
      // El global convierte P2002 en "El registro ya existe"; aquí va el mensaje exacto
      if (e.code === 'P2002' && data.code) throw (await clash()) ?? e;
      throw e;
    }
  } catch (error) { next(error); }
});

// Baja de lo que quedó en un almacén: salida de ese lote (aunque esté vencido) con el motivo "Vencido"
router.post('/:id/write-off', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { warehouseId, quantity } = req.body;
    const qty = Number(quantity);
    if (typeof warehouseId !== 'string' || !warehouseId) throw httpError(400, 'Indica el almacén');
    if (!(qty > 0)) throw httpError(400, 'La cantidad debe ser un número mayor que 0.');
    const result = await prisma.$transaction(async (tx) => {
      const lot = await tx.lot.findFirst({ where: { id: req.params.id, companyId: req.companyId }, include: { product: { select: { name: true, allowFractions: true } } } });
      if (!lot) throw httpError(404, 'Lote no encontrado');
      const qtyError = quantityError({ quantity: qty, allowFractions: lot.product.allowFractions, hasPackaging: false });
      if (qtyError) throw httpError(400, qtyError);
      // resolveWarehouse deja a un usuario de sucursal solo en los almacenes de la suya
      const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: warehouseId });
      const label = lot.variantId ? `${lot.product.name} (lote ${lot.code})` : undefined;
      await takeStock(tx, { warehouseId: warehouse.id, productId: lot.productId, variantId: lot.variantId, lotId: lot.id, quantity: qty, label });
      const product = await tx.product.findUnique({ where: { id: lot.productId }, select: { stock: true } });
      const newStock = roundQty(Number(product.stock));
      await tx.inventoryLog.create({
        data: {
          productId: lot.productId, userId: req.user.id, type: 'salida', quantity: qty,
          previousStock: lot.variantId ? null : roundQty(newStock + qty), newStock: lot.variantId ? null : newStock,
          reason: 'Vencido', referenceType: 'lot', referenceId: lot.id
        }
      });
      return { lotId: lot.id, warehouseId: warehouse.id, quantity: qty };
    });
    res.json(result);
  } catch (error) { next(error); }
});

export default router;
