import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { rolesFor } from '../permissions.js';

const router = Router();
const text = z.string().max(256);
const date = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);
const amount = z.string().max(32).refine(value => value === '' || (Number.isFinite(Number(value)) && Number(value) >= 0));
const statusList = z.array(text).max(30);

const views = {
  products: z.object({ q: text, showInactive: z.boolean(), filterLowStock: z.boolean() }),
  customers: z.object({ q: text, typeFilter: text, showInactive: z.boolean() }),
  suppliers: z.object({ q: text, showInactive: z.boolean() }),
  invoices: z.object({
    q: text, fromDate: date, toDate: date, branchId: text,
    columnFilters: z.object({
      customer: text, invoiceStatuses: z.array(z.enum(['facturado', 'sin_facturar'])).max(2),
      orderStatuses: statusList, minTotal: amount, maxTotal: amount
    })
  }),
  purchases: z.object({
    statusFilter: z.enum(['', 'borrador', 'enviada', 'parcial', 'recibida', 'cancelada']),
    supplierFilter: text, branchId: text
  }),
  reports: z.object({
    reportMonth: z.number().int().min(0).max(11), reportYear: z.number().int().min(1).max(9999),
    fromDate: date, toDate: date, filterCustomer: text, filterProduct: text,
    filterCustomerCategory: text, minPrice: amount, maxPrice: amount, statusFilter: text,
    reportScope: z.enum(['sales', 'purchases', 'both']), branchId: text
  })
};
const roleViews = { purchases: 'purchases-view', reports: 'finance-sales-reports' };
const publicFields = { id: true, name: true, filters: true };
const nameSchema = z.string().trim().min(1, 'Escribe un nombre para el filtro.').max(80);

router.use('/:view', authenticate, (req, res, next) => {
  const { view } = req.params;
  if (!Object.hasOwn(views, view)) return res.status(404).json({ error: 'Listado no encontrado.' });
  return authorize(...rolesFor(roleViews[view] || view))(req, res, next);
});

const ownerFor = (req) => ({ companyId: req.companyId, userId: req.user.id, view: req.params.view });

router.get('/:view', async (req, res, next) => {
  try {
    const data = await prisma.savedListFilter.findMany({
      where: ownerFor(req), orderBy: { nameKey: 'asc' }, select: publicFields
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({ data });
  } catch (error) {
    next(error);
  }
});

router.post('/:view', async (req, res, next) => {
  try {
    const name = nameSchema.parse(req.body?.name).normalize('NFC');
    const filters = views[req.params.view].parse(req.body?.filters);
    const item = await prisma.savedListFilter.create({
      data: { ...ownerFor(req), name, nameKey: name.toLocaleLowerCase('es-DO'), filters },
      select: publicFields
    });
    res.status(201).json(item);
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'Ya tienes un filtro con ese nombre en este listado.' });
    next(error);
  }
});

router.delete('/:view/:id', async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const { count } = await prisma.savedListFilter.deleteMany({ where: { ...ownerFor(req), id } });
    if (!count) return res.status(404).json({ error: 'Filtro guardado no encontrado.' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
