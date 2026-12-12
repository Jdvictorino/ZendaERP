import { auditedChange } from '../services/companyChange.js';
import { customFieldValuesSchema, customRecordPatch } from '../services/customFields.js';
import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { createAlert } from './alerts.js';
import { normalizeSupplierId, legacySupplierId, SUPPLIER_TYPES } from '../services/supplierId.js';
import { httpError } from '../services/ncfService.js';
import { isLimited } from '../services/branchScope.js';

const router = Router();
router.use(authenticate);

const supplierSchema = z.object({
  customFields: customFieldValuesSchema,
  name: z.string().min(1, 'Nombre requerido'),
  rnc: z.string().optional().nullable(),
  identificationNumber: z.string().optional().nullable(),
  supplierType: z.enum(SUPPLIER_TYPES).default('empresa'),
  contactName: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  address: z.string().optional().nullable(),
  website: z.string().optional().nullable(),
  logo: z.string().optional().nullable(),
  bankDetails: z.object({
    bankName: z.string().optional(),
    beneficiaryName: z.string().optional(),
    accountNumber: z.string().optional(),
    accountType: z.string().optional(),
    beneficiaryId: z.string().optional()
  }).optional().nullable(),
  status: z.enum(['active', 'inactive']).default('active')
});

/**
 * GET /api/suppliers
 */
router.get('/', async (req, res, next) => {
  try {
    const { status, search } = req.query;
    
    const where = { companyId: req.companyId };
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { rnc: { contains: search, mode: 'insensitive' } },
        { contactName: { contains: search, mode: 'insensitive' } }
      ];
    }

    const suppliers = await prisma.supplier.findMany({
      where,
      orderBy: { name: 'asc' }
    });

    res.json({ data: suppliers });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/suppliers/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const supplier = await prisma.supplier.findFirst({
      where: { id: req.params.id, companyId: req.companyId },
      include: {
        // stock es el total de la empresa: un limitado no lo recibe
        products: { select: { id: true, name: true, ...(isLimited(req.user) ? {} : { stock: true }) } },
        // Los gastos son información financiera: no se muestran a usuarios de sucursal
        ...(isLimited(req.user) ? {} : { expenses: { orderBy: { invoiceDate: 'desc' }, take: 20 } })
      }
    });

    if (!supplier) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }

    res.json(supplier);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/suppliers
 */
router.post('/', authorize(...rolesFor('suppliers')), async (req, res, next) => {
  try {
    const { customFields, ...data } = supplierSchema.parse(req.body);
    const raw = data.identificationNumber || data.rnc;
    if (req.body.supplierType === undefined) {
      // App 1.1.x: sin tipo, no se valida
      Object.assign(data, legacySupplierId(raw));
    } else {
      const id = normalizeSupplierId(data.supplierType, raw);
      if (id.error) throw httpError(400, id.error);
      data.identificationNumber = id.value;
    }
    
    const supplier = await auditedChange(prisma, req, async tx => {
      const custom = await customRecordPatch(tx, { companyId: req.companyId, entity: 'suppliers', changes: customFields });
      return tx.supplier.create({ data: { ...data, ...custom, companyId: req.companyId } });
    });

    // Crear alerta para admin/manager sobre nuevo proveedor
    try {
      await createAlert(req.companyId, {
        type: 'new_supplier',
        title: 'Nuevo Proveedor Registrado',
        message: `Se registró el proveedor: ${supplier.name}`,
        data: {
          supplierId: supplier.id,
          supplierName: supplier.name
        }
      });
    } catch (alertError) {
      console.error('Error creando alerta de proveedor:', alertError);
    }

    res.status(201).json(supplier);
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/suppliers/:id
 */
router.put('/:id', authorize(...rolesFor('suppliers')), async (req, res, next) => {
  try {
    const { customFields, ...data } = supplierSchema.partial().parse(req.body);
    
    const existing = await prisma.supplier.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }

    // Apps viejas no mandan tipo ni identificación: no se valida
    if (req.body.supplierType !== undefined) {
      const id = normalizeSupplierId(
        data.supplierType ?? existing.supplierType,
        data.identificationNumber !== undefined ? data.identificationNumber : (existing.identificationNumber || existing.rnc)
      );
      if (id.error) throw httpError(400, id.error);
      data.identificationNumber = id.value;
    }

    const supplier = await auditedChange(prisma, req, async tx => {
      const custom = await customRecordPatch(tx, { companyId: req.companyId, entity: 'suppliers', id: existing.id, changes: customFields });
      return tx.supplier.update({ where: { id: existing.id }, data: { ...data, ...custom } });
    });

    res.json(supplier);
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/suppliers/:id
 */
router.delete('/:id', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const existing = await prisma.supplier.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }

    await auditedChange(prisma, req, (tx) => tx.supplier.delete({ where: { id: req.params.id } }));
    res.json({ message: 'Proveedor eliminado' });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/suppliers/:id/status
 */
router.patch('/:id/status', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { status } = req.body;
    
    const supplier = await auditedChange(prisma, req, (tx) => tx.supplier.update({
      where: { id: req.params.id },
      data: { status }
    }));

    res.json(supplier);
  } catch (error) {
    next(error);
  }
});

export default router;
