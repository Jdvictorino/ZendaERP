import { auditedChange } from '../services/companyChange.js';
import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { normalizeEmail } from '../services/authService.js';
import { nextEmployeeId } from '../services/employeeNumber.js';
import { hashPassword, newPasswordSchema } from '../services/password.js';
import { hashPin } from '../services/pin.js';
import { branchWarehouseDecision } from '../services/branchScope.js';

const router = Router();
router.use(authenticate);
router.use(authorize('admin')); // Solo admin puede gestionar usuarios

// Los mismos roles que ofrece la app (ROLE_OPTIONS en src/utils/permissions.js)
const ALLOWED_ROLES = ['admin', 'manager', 'supervisor', 'cashier', 'driver', 'accountant', 'viewer'];

const hasOtherActiveAdmin = async (companyId, userId) =>
  (await prisma.user.count({ where: { companyId, role: 'admin', status: 'active', id: { not: userId } } })) > 0;

// Helper para convertir strings vacíos a undefined
const emptyToUndefined = (val) => (val === '' || val === null) ? undefined : val;

const userSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.preprocess(emptyToUndefined, newPasswordSchema.optional()),
  firstName: z.preprocess(emptyToUndefined, z.string().optional()),
  lastName: z.preprocess(emptyToUndefined, z.string().optional()),
  // employeeId no se acepta del cliente: lo asigna el servidor al crear (EMP-00001)
  cargo: z.preprocess(emptyToUndefined, z.string().trim().max(60).optional()),
  commissionRate: z.number().min(0).max(100).multipleOf(0.01).optional(),
  role: z.enum(ALLOWED_ROLES).default('cashier'),
  phone: z.preprocess(emptyToUndefined, z.string().optional()),
  cellphone: z.preprocess(emptyToUndefined, z.string().optional()),
  photoURL: z.preprocess(emptyToUndefined, z.string().optional()),
  gender: z.preprocess(emptyToUndefined, z.string().optional()),
  idNumber: z.preprocess(emptyToUndefined, z.string().optional()),
  pin: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4,8}$/, 'El PIN debe tener de 4 a 8 dígitos').optional()),
  address: z.any().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
  warehouseId: z.string().min(1).nullable().optional(),
  branchId: z.string().min(1).nullable().optional()
});

// Almacén de trabajo: uno normal, activo y de la empresa (o null/ausente para usar el Principal)
const warehouseOk = async (companyId, id) => !id || !!(await prisma.warehouse.findFirst({ where: { id, companyId, type: 'normal', isActive: true } }));

// Sucursal: una activa de la empresa (o null). El almacén de trabajo debe ser de esa sucursal: si lo pide el cliente y
// es de otra, 400; si solo cambió la sucursal y el almacén que ya tenía es de otra, se quita.
// Devuelve { error } o { warehouseId } (undefined = no tocar).
async function branchRules(companyId, data, current = {}) {
  if (data.branchId && !(await prisma.branch.findFirst({ where: { id: data.branchId, companyId, isActive: true }, select: { id: true } }))) return { error: 'Sucursal no válida' };
  const branchId = data.branchId !== undefined ? data.branchId : current.branchId;
  const warehouseId = data.warehouseId !== undefined ? data.warehouseId : current.warehouseId;
  if (!branchId || !warehouseId) return {};
  const w = await prisma.warehouse.findFirst({ where: { id: warehouseId, companyId }, select: { branchId: true } });
  const d = branchWarehouseDecision({ branchId, warehouseId, warehouseBranchId: w?.branchId, warehouseRequested: !!data.warehouseId });
  return d === 'error' ? { error: 'Almacén no válido' } : d === 'clear' ? { warehouseId: null } : {};
}

/**
 * GET /api/users
 * Listar usuarios del equipo
 */
router.get('/', async (req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      where: { companyId: req.companyId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        employeeId: true,
        commissionRate: true,
        cargo: true,
        role: true,
        phone: true,
        cellphone: true,
        photoUrl: true,
        gender: true,
        idNumber: true,
        address: true,
        isAdmin: true,
        warehouseId: true,
        branchId: true,
        status: true,
        lastLogin: true,
        createdAt: true
      },
      orderBy: [
        { isAdmin: 'desc' },
        { firstName: 'asc' }
      ]
    });

    // Mapear photoUrl -> photoURL para el frontend
    const mappedUsers = users.map(u => ({ ...u, photoURL: u.photoUrl }));
    res.json({ data: mappedUsers });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/users/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, companyId: req.companyId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        employeeId: true,
        commissionRate: true,
        cargo: true,
        role: true,
        phone: true,
        cellphone: true,
        photoUrl: true,
        gender: true,
        idNumber: true,
        address: true,
        isAdmin: true,
        status: true,
        branchId: true,
        warehouseId: true,
        lastLogin: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Mapear photoUrl -> photoURL para el frontend
    res.json({ ...user, photoURL: user.photoUrl });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/users
 * Crear nuevo empleado
 */
router.post('/', async (req, res, next) => {
  try {
    const data = userSchema.extend({ password: newPasswordSchema }).parse(req.body);
    if (!(await warehouseOk(req.companyId, data.warehouseId))) return res.status(400).json({ error: 'Almacén no válido' });
    const rules = await branchRules(req.companyId, data);
    if (rules.error) return res.status(400).json({ error: rules.error });
    const normalizedEmail = normalizeEmail(data.email);
    
    // Verificar si el email ya existe
    const existing = await prisma.user.findFirst({
      where: {
        email: {
          equals: normalizedEmail,
          mode: 'insensitive'
        }
      }
    });
    if (existing) {
      return res.status(409).json({ error: 'El correo electrónico ya está registrado' });
    }

    const hashedPassword = await hashPassword(data.password);

    // Preparar datos para Prisma (mapear photoURL -> photoUrl)
    const { password: _, pin, photoURL, ...rest } = data;
    const createData = {
      ...rest,
      email: normalizedEmail,
      photoUrl: photoURL, // DB usa photoUrl (lowercase)
      passwordHash: hashedPassword,
      ...(pin ? { pinHash: await hashPin(pin) } : {}),
      companyId: req.companyId
    };

    const user = await auditedChange(prisma, req, async (tx) => {
      const created = await tx.user.create({
        data: { ...createData, employeeId: await nextEmployeeId(tx, req.companyId) },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          employeeId: true,
          commissionRate: true,
          cargo: true,
          role: true,
          status: true
        }
      });
      return created;
    });

    res.status(201).json({
      user,
      temporaryPassword: data.password ? undefined : password,
      message: data.password 
        ? 'Usuario creado exitosamente' 
        : `Usuario creado. Contraseña temporal: ${password}`
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/users/:id
 */
router.put('/:id', async (req, res, next) => {
  try {
    const data = userSchema.partial().parse(req.body);
    
    const existing = await prisma.user.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Un administrador solo deja de serlo (o se desactiva) si queda otro administrador activo
    const losesAdmin = existing.role === 'admin' && ((data.role && data.role !== 'admin') || data.status === 'inactive');
    if (losesAdmin && !(await hasOtherActiveAdmin(req.companyId, existing.id))) {
      return res.status(400).json({ error: 'Es el único administrador. Asigna otro administrador antes de cambiar su rol.' });
    }

    // Mapear campos del frontend a la base de datos
    const updateData = {
      firstName: data.firstName,
      lastName: data.lastName,
      phone: data.phone,
      cellphone: data.cellphone,
      cargo: data.cargo,
      role: data.role,
      commissionRate: data.commissionRate,
      status: data.status,
      gender: data.gender,
      idNumber: data.idNumber,
      address: data.address,
      warehouseId: data.warehouseId,
      branchId: data.branchId,
    };

    // Almacén de trabajo: uno normal, activo y de la empresa (o null para volver al Principal)
    if (!(await warehouseOk(req.companyId, data.warehouseId))) return res.status(400).json({ error: 'Almacén no válido' });
    const rules = await branchRules(req.companyId, data, existing);
    if (rules.error) return res.status(400).json({ error: rules.error });
    if (rules.warehouseId !== undefined) updateData.warehouseId = rules.warehouseId;

    // Mapear photoURL -> photoUrl
    if (data.photoURL !== undefined) {
      updateData.photoUrl = data.photoURL;
    }

    if (data.pin !== undefined) {
      updateData.pinHash = await hashPin(data.pin);
    }

    // Eliminar campos undefined
    Object.keys(updateData).forEach(key => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    // Sin esto conservaría el acceso total del administrador principal aunque cambie de rol
    if (existing.isAdmin && data.role && data.role !== 'admin') updateData.isAdmin = false;

    // Si hay nueva contraseña, hashearla
    if (data.password) {
      updateData.passwordHash = await hashPassword(data.password);
    }

    const user = await auditedChange(prisma, req, (tx) => tx.user.update({
      where: { id: req.params.id },
      data: updateData,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        employeeId: true,
        commissionRate: true,
        cargo: true,
        role: true,
        phone: true,
        cellphone: true,
        photoUrl: true,
        gender: true,
        idNumber: true,
        address: true,
        status: true,
        isAdmin: true,
        warehouseId: true,
        branchId: true
      }
    }));

    // Mapear photoUrl -> photoURL para el frontend
    res.json({
      ...user,
      photoURL: user.photoUrl
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/users/:id
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    if (user.isAdmin) {
      return res.status(400).json({ error: 'No se puede eliminar al administrador principal' });
    }
    if (user.role === 'admin' && !(await hasOtherActiveAdmin(req.companyId, user.id))) {
      return res.status(400).json({ error: 'Es el único administrador. Asigna otro administrador antes de eliminarlo.' });
    }

    if (user.id === req.user.id) {
      return res.status(400).json({ error: 'No puedes eliminarte a ti mismo' });
    }

    await auditedChange(prisma, req, (tx) => tx.user.delete({ where: { id: req.params.id } }));
    res.json({ message: 'Usuario eliminado' });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/users/:id/status
 */
router.patch('/:id/status', async (req, res, next) => {
  try {
    const { status } = req.body;
    
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    if (user.isAdmin) {
      return res.status(400).json({ error: 'No se puede desactivar al administrador principal' });
    }
    if (user.role === 'admin' && status === 'inactive' && !(await hasOtherActiveAdmin(req.companyId, user.id))) {
      return res.status(400).json({ error: 'Es el único administrador. Asigna otro administrador antes de desactivarlo.' });
    }

    const updated = await auditedChange(prisma, req, (tx) => tx.user.update({
      where: { id: req.params.id },
      data: { status },
      select: { id: true, email: true, status: true }
    }));

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

export default router;
