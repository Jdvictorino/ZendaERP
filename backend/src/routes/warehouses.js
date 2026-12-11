import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { ensureWarehouses, resolveWarehouseOrNull } from '../services/warehouseStock.js';
import { warehouseBlockers, branchBlockers } from '../services/stockTransfers.js';
import { isLimited, denyLimited } from '../services/branchScope.js';

const router = Router();
router.use(authenticate);

const bad = (error, status = 400) => Object.assign(new Error(error), { status });
const staff = ['admin', 'manager'];

const branchSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(120),
  address: z.any().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  isActive: z.boolean().optional()
});
const warehouseSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(120),
  branchId: z.string().min(1, 'Elige la sucursal'),
  isActive: z.boolean().optional()
});

// El almacén de tránsito es interno: nunca sale en las listas
router.get('/', authorize(...rolesFor('products', 'orders')), async (req, res, next) => {
  try {
    const out = await prisma.$transaction(async (tx) => {
      await ensureWarehouses(tx, req.companyId);
      // Un usuario de sucursal solo ve la suya; allWarehouses le sirve para elegir el destino de una transferencia
      const own = isLimited(req.user) ? req.user.branchId : null;
      const [branches, warehouses, work, all, activeBranchCount] = await Promise.all([
        tx.branch.findMany({ where: { companyId: req.companyId, ...(own && { id: own }) }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
        tx.warehouse.findMany({ where: { companyId: req.companyId, type: 'normal', ...(own && { branchId: own }) }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
        // Una sucursal sin almacén activo no rompe la lista: workWarehouseId queda null
        resolveWarehouseOrNull(tx, { companyId: req.companyId, user: req.user }),
        own ? tx.warehouse.findMany({ where: { companyId: req.companyId, type: 'normal', isActive: true }, select: { id: true, name: true, branch: { select: { name: true } } }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }) : null,
        tx.branch.count({ where: { companyId: req.companyId, isActive: true } })
      ]);
      // El QR de entrada del salón solo lo ven quienes lo administran
      const seeQr = staff.includes(req.user.role);
      return {
        branches: seeQr ? branches : branches.map(({ staffQrToken, publicQueueToken, ...b }) => b), warehouses, workWarehouseId: work?.id ?? null, activeBranchCount,
        ...(all && { allWarehouses: all.map((w) => ({ id: w.id, name: w.name, branchName: w.branch.name })) })
      };
    });
    res.json(out);
  } catch (error) { next(error); }
});

// Bloquea la fila: dos cambios a la misma sucursal o almacén (p. ej. dos desactivaciones) se serializan; no frena los movimientos de existencia
const lockRow = async (tx, table, id, companyId, label) => {
  const rows = await tx.$queryRawUnsafe(`SELECT id FROM ${table} WHERE id = $1 AND "companyId" = $2 FOR UPDATE`, id, companyId);
  if (!rows.length) throw bad(`${label} no encontrado`, 404);
};

router.post('/branches', authorize(...staff), denyLimited, async (req, res, next) => {
  try {
    const { name, address, phone } = branchSchema.parse(req.body);
    res.status(201).json(await prisma.branch.create({ data: { companyId: req.companyId, name, address: address ?? undefined, phone: phone ?? null } }));
  } catch (error) { next(error); }
});

router.put('/branches/:id', authorize(...staff), denyLimited, async (req, res, next) => {
  try {
    const data = branchSchema.partial().parse(req.body);
    const out = await prisma.$transaction(async (tx) => {
      await lockRow(tx, 'branches', req.params.id, req.companyId, 'Sucursal');
      const cur = await tx.branch.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
      if (data.isActive === false && cur.isActive) {
        const [activeWarehouses, users, openShifts, company] = await Promise.all([
          tx.warehouse.count({ where: { branchId: cur.id, isActive: true } }),
          tx.user.count({ where: { branchId: cur.id } }),
          tx.cashShift.count({ where: { branchId: cur.id, status: 'open' } }),
          tx.company.findUnique({ where: { id: req.companyId }, select: { settings: true } })
        ]);
        // shortcut: las cajas viven en el JSON de ajustes (no hay tabla); se cuentan leyéndolo
        const registers = (company?.settings?.cash?.registers || []).filter((r) => r?.branchId === cur.id).length;
        const blockers = branchBlockers({ isDefault: cur.isDefault, activeWarehouses, users, openShifts, registers });
        if (blockers.length) throw bad(blockers.join(' '), 409);
      }
      return tx.branch.update({ where: { id: cur.id }, data: { name: data.name, address: data.address === null ? Prisma.JsonNull : data.address, phone: data.phone, isActive: data.isActive } });
    });
    res.json(out);
  } catch (error) { next(error); }
});

router.post('/', authorize(...staff), denyLimited, async (req, res, next) => {
  try {
    const { name, branchId } = warehouseSchema.parse(req.body);
    const branch = await prisma.branch.findFirst({ where: { id: branchId, companyId: req.companyId, isActive: true } });
    if (!branch) throw bad('Sucursal no válida');
    res.status(201).json(await prisma.warehouse.create({ data: { companyId: req.companyId, branchId, name, type: 'normal' } }));
  } catch (error) { next(error); }
});

router.put('/:id', authorize(...staff), denyLimited, async (req, res, next) => {
  try {
    const data = warehouseSchema.partial().parse(req.body);
    const out = await prisma.$transaction(async (tx) => {
      await lockRow(tx, 'warehouses', req.params.id, req.companyId, 'Almacén');
      const cur = await tx.warehouse.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
      if (cur.type === 'transito') throw bad('El almacén de tránsito es interno y no se edita.', 409);
      const branchId = data.branchId ?? cur.branchId;
      if ((data.branchId && data.branchId !== cur.branchId) || data.isActive === true) {
        const branch = await tx.branch.findFirst({ where: { id: branchId, companyId: req.companyId, isActive: true } });
        if (!branch) throw bad('Sucursal no válida o inactiva');
      }
      if (data.isActive === false && cur.isActive) {
        const [stockRows, sentTransfers, openCounts, openOrders, otherActive, branchUsers] = await Promise.all([
          tx.warehouseStock.count({ where: { warehouseId: cur.id, quantity: { not: 0 } } }),
          tx.stockTransfer.count({ where: { companyId: req.companyId, status: 'enviada', OR: [{ fromWarehouseId: cur.id }, { toWarehouseId: cur.id }] } }),
          tx.inventoryCount.count({ where: { companyId: req.companyId, warehouseId: cur.id, status: { in: ['abierto', 'en_revision'] } } }),
          tx.purchaseOrder.count({ where: { companyId: req.companyId, warehouseId: cur.id, status: { in: ['enviada', 'parcial'] } } }),
          tx.warehouse.count({ where: { companyId: req.companyId, branchId: cur.branchId, type: 'normal', isActive: true, id: { not: cur.id } } }),
          tx.user.count({ where: { branchId: cur.branchId } })
        ]);
        // Sus usuarios se quedarían sin almacén de trabajo
        const lastForUsers = cur.type === 'normal' && otherActive === 0 && branchUsers > 0;
        const blockers = warehouseBlockers({ isDefault: cur.isDefault, type: cur.type, stockRows, sentTransfers, openCounts, openOrders, lastForUsers });
        if (blockers.length) throw bad(`No se puede desactivar "${cur.name}". ${blockers.join(' ')}`, 409);
      }
      return tx.warehouse.update({ where: { id: cur.id }, data: { name: data.name, branchId, isActive: data.isActive } });
    });
    res.json(out);
  } catch (error) { next(error); }
});

export default router;
