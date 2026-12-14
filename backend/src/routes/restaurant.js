import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { rolesFor } from '../permissions.js';
import { branchScope, scopeWhere } from '../services/branchScope.js';
import { diningLine, kitchenNext, lockDiningTable, restaurantEnabled } from '../services/restaurant.js';
import { httpError } from '../services/ncfService.js';

const router = Router();
router.use(authenticate);
router.use(async (req, res, next) => {
  try { await restaurantEnabled(prisma, req.companyId); next(); } catch (error) { next(error); }
});

const tableRoles = rolesFor('restaurant-tables');
const kitchenRoles = rolesFor('restaurant-kitchen');
const tableScope = async (req) => ({ companyId: req.companyId, ...scopeWhere(await branchScope(req)) });
const ticketInput = z.object({
  requestId: z.string().uuid(),
  tabId: z.string().uuid().optional(),
  items: z.array(z.object({
    productId: z.string().uuid(), variantId: z.string().uuid().nullable().optional(), packagingId: z.string().uuid().nullable().optional(),
    quantity: z.number().positive().max(10000), notes: z.string().trim().max(200).optional(),
  })).min(1).max(100),
});

router.get('/tables', authorize(...tableRoles), async (req, res, next) => {
  try {
    const where = await tableScope(req);
    const [tables, branches] = await Promise.all([
      prisma.diningTable.findMany({ where, include: {
        branch: { select: { name: true } },
        tabs: { where: { status: 'open' }, include: { tickets: { orderBy: { createdAt: 'asc' } } } },
      }, orderBy: { name: 'asc' } }),
      prisma.branch.findMany({
        where: { companyId: req.companyId, isActive: true, ...(where.branchId && { id: where.branchId }) },
        select: { id: true, name: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
    ]);
    res.json({ tables, branches });
  } catch (error) { next(error); }
});

router.post('/tables', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().trim().min(1).max(60), branchId: z.string().uuid() }).parse(req.body);
    const scope = await tableScope(req);
    const branch = await prisma.branch.findFirst({ where: { id: data.branchId, companyId: req.companyId, isActive: true } });
    if (!branch || (scope.branchId && scope.branchId !== branch.id)) throw httpError(404, 'Sucursal no disponible');
    const table = await prisma.diningTable.create({ data: { companyId: req.companyId, ...data } });
    res.status(201).json(table);
  } catch (error) {
    if (error.code === 'P2002') return next(httpError(409, 'Ya existe una mesa con ese nombre en la sucursal'));
    next(error);
  }
});

router.post('/tables/:id/tickets', authorize(...tableRoles), async (req, res, next) => {
  try {
    const data = ticketInput.parse(req.body);
    const scope = await tableScope(req);
    const ticket = await prisma.$transaction(async (tx) => {
      const table = await tx.diningTable.findFirst({ where: { id: req.params.id, ...scope } });
      if (!table) throw httpError(404, 'Mesa no encontrada');
      await lockDiningTable(tx, table.id);
      const previous = await tx.diningTicket.findFirst({ where: { id: data.requestId, tab: { tableId: table.id } } });
      if (previous) return { ...previous, tableName: table.name };
      const products = await tx.product.findMany({ where: { companyId: req.companyId, id: { in: data.items.map((item) => item.productId) } },
        include: { variants: true, packagings: true } });
      const catalog = new Map(products.map((product) => [product.id, product]));
      const items = data.items.map((item) => diningLine(item, catalog.get(item.productId)));
      const active = await tx.diningTab.findFirst({ where: { tableId: table.id, status: 'open' } });
      if (data.tabId && active?.id !== data.tabId) throw httpError(409, 'La cuenta se cerró. Vuelve a cargar la mesa');
      const tab = active || await tx.diningTab.create({ data: { tableId: table.id } });
      await tx.diningTab.update({ where: { id: tab.id }, data: { version: { increment: 1 } } });
      const created = await tx.diningTicket.create({ data: { id: data.requestId, tabId: tab.id, items } });
      return { ...created, tableName: table.name };
    });
    res.status(201).json(ticket);
  } catch (error) { next(error); }
});

router.get('/kitchen', authorize(...kitchenRoles), async (req, res, next) => {
  try {
    const tickets = await prisma.diningTicket.findMany({
      where: { tab: { table: await tableScope(req) },
        OR: [{ status: { not: 'ready' }, tab: { status: { not: 'cancelled' } } }, { createdAt: { gte: new Date(Date.now() - 86400000) } }] },
      include: { tab: { select: { status: true, table: { select: { name: true, branch: { select: { name: true } } } } } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json(tickets.map(({ tab, ...ticket }) => ({ ...ticket, status: tab.status === 'cancelled' ? 'cancelled' : ticket.status, tableName: tab.table.name, branchName: tab.table.branch.name })));
  } catch (error) { next(error); }
});

router.patch('/kitchen/:id', authorize(...kitchenRoles), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(['preparing', 'ready']) }).parse(req.body);
    const where = { id: req.params.id, tab: { status: { not: 'cancelled' }, table: await tableScope(req) } };
    const ticket = await prisma.diningTicket.findFirst({ where });
    if (!ticket) throw httpError(404, 'Comanda no encontrada');
    if (ticket.status === status) return res.json(ticket);
    if (kitchenNext[ticket.status] !== status) throw httpError(409, 'La comanda cambió en cocina');
    const claim = await prisma.diningTicket.updateMany({ where: { ...where, status: ticket.status }, data: { status } });
    if (!claim.count) throw httpError(409, 'La comanda cambió en cocina');
    res.json({ ...ticket, status });
  } catch (error) { next(error); }
});

router.post('/tabs/:id/cancel', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const scope = await tableScope(req);
    const cancelled = await prisma.$transaction(async (tx) => {
      const tab = await tx.diningTab.findFirst({ where: { id: req.params.id, table: scope }, include: { table: true, tickets: true } });
      if (!tab) throw httpError(404, 'Cuenta no encontrada');
      await lockDiningTable(tx, tab.tableId);
      const claim = await tx.diningTab.updateMany({ where: { id: tab.id, status: 'open' }, data: { status: 'cancelled' } });
      if (!claim.count) throw httpError(409, 'La cuenta ya fue cerrada');
      return tab.tickets.map((ticket) => ({ ...ticket, status: 'cancelled', tableName: tab.table.name }));
    });
    res.json(cancelled);
  } catch (error) { next(error); }
});

export default router;
