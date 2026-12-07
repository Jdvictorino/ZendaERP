import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { requireApproval } from '../services/approvals.js';
import { branchScope, scopeWhere, isLimited } from '../services/branchScope.js';
import { shiftBranch } from '../services/branchDocs.js';
import { isBarberRegister, notBarberShift } from '../services/salon.js';

const router = Router();
router.use(authenticate);

// Cobros hechos dentro del turno, del desglose de pagos de cada factura (el POS crea la factura con
// amountPaid 0 y el cobro llega luego en payments). Misma regla que src/utils/shiftCash.js.
const VOID_STATUSES = ['Anulado', 'Cancelado'];
const round2 = (n) => Math.round(n * 100) / 100;
// Un cobro con shiftId cuenta solo en ese turno; los anteriores a ese dato, por fecha.
// ownOnly (turno de barbero): solo sus propios cobros; uno sin shiftId es de la caja, aunque caiga en su horario.
function shiftPayments(invoices, from, shiftId, to = new Date(), ownOnly = false) {
  const totals = { efectivo: 0, tarjeta: 0, chequeTransferencia: 0, credito: 0 };
  for (const inv of invoices) {
    if (VOID_STATUSES.includes(inv.status)) continue;
    for (const p of Array.isArray(inv.payments) ? inv.payments : []) {
      const t = new Date(p?.date || inv.billedDate || inv.date);
      if (p?.shiftId || ownOnly ? p?.shiftId !== shiftId : !(t >= from && t <= to)) continue;
      for (const k in totals) totals[k] += Number(p[k]) || 0;
    }
  }
  return totals;
}
// Un cobro dentro del turno actualiza la factura, así que basta con las tocadas desde la apertura.
// Sin alcance de sucursal: los cobros ya van atados al turno por shiftId, y la factura puede ser de otra sucursal.
const shiftInvoices = (companyId, from) => prisma.invoice.findMany({
  where: { companyId, updatedAt: { gte: from }, status: { notIn: VOID_STATUSES } },
  select: { id: true, orderNumber: true, invoiceNumber: true, customerName: true, total: true, paymentMethod: true, amountPaid: true, status: true, date: true, billedDate: true, branchId: true, payments: true }
});

/**
 * GET /api/shifts
 * Listar turnos de caja
 */
router.get('/', async (req, res, next) => {
  try {
    const { status, registerId, from, to, includeBarbers } = req.query;
    
    const where = { companyId: req.companyId, ...scopeWhere(await branchScope(req)) };
    if (status) where.status = status;
    if (registerId) where.registerId = registerId;
    else if (includeBarbers !== '1') Object.assign(where, notBarberShift); // Turnos de caja manda includeBarbers=1
    if (from || to) {
      where.openedAt = {};
      if (from) where.openedAt.gte = new Date(from);
      if (to) where.openedAt.lte = new Date(to);
    }

    const shifts = await prisma.cashShift.findMany({
      where,
      include: {
        user: { select: { firstName: true, lastName: true } },
        movements: true
      },
      orderBy: { openedAt: 'desc' }
    });

    res.json({ data: shifts });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/shifts/current
 * Obtener turno abierto actual
 */
router.get('/current', async (req, res, next) => {
  try {
    const { registerId } = req.query;
    
    const where = { 
      companyId: req.companyId,
      status: 'open',
      ...scopeWhere(await branchScope(req))
    };
    if (registerId) where.registerId = registerId;
    else Object.assign(where, notBarberShift);

    const shift = await prisma.cashShift.findFirst({
      where,
      include: {
        user: { select: { firstName: true, lastName: true } },
        movements: true
      }
    });

    res.json(shift);
  } catch (error) {
    next(error);
  }
});

// Deja en las notas quién autorizó con su PIN
async function withApprover(notes, approverId) {
  if (!approverId) return notes;
  const u = await prisma.user.findUnique({ where: { id: approverId }, select: { firstName: true, lastName: true } });
  return `${notes || ''}
Autorizado por: ${`${u?.firstName || ''} ${u?.lastName || ''}`.trim()}`.trim();
}

/**
 * POST /api/shifts/open
 * Abrir nuevo turno
 */
router.post('/open', authorize(...rolesFor('orders', 'finance-cash-shifts')), async (req, res, next) => {
  try {
    const { openingAmount, registerId, notes } = req.body;
    // Las cajas 'barber:<id>' son los turnos propios de los barberos: solo los abre su entrada (routes/salon.js)
    if (isBarberRegister(registerId)) {
      return res.status(400).json({ error: 'Esa caja es de un barbero' });
    }

    const approverId = await requireApproval(req, res, 'shift_open');
    if (approverId === false) return;

    const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } });
    const defaultBranchId = (await prisma.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id ?? null;
    const branchId = shiftBranch({ settings: company?.settings, registerId, userBranchId: req.user.branchId, defaultBranchId });
    // Un usuario de sucursal solo abre cajas de su sucursal
    if (isLimited(req.user) && branchId !== req.user.branchId) {
      return res.status(403).json({ error: 'Esa caja no pertenece a tu sucursal' });
    }

    // Verificar que no haya turno abierto en esa caja
    const existingOpen = await prisma.cashShift.findFirst({
      where: {
        companyId: req.companyId,
        registerId: registerId || null,
        status: 'open'
      }
    });

    if (existingOpen) {
      return res.status(400).json({ error: 'Ya hay un turno abierto en esta caja' });
    }

    const shift = await prisma.cashShift.create({
      data: {
        companyId: req.companyId,
        userId: req.user.id,
        branchId,
        registerId,
        openingAmount: openingAmount || 0,
        notes: await withApprover(notes, approverId),
        status: 'open'
      },
      include: {
        user: { select: { firstName: true, lastName: true } }
      }
    });

    res.status(201).json(shift);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/shifts/:id/close
 * Cerrar turno
 */
router.post('/:id/close', authorize(...rolesFor('orders', 'finance-cash-shifts', 'salon-barber')), async (req, res, next) => {
  try {
    const { closingAmount, notes } = req.body;

    const shift = await prisma.cashShift.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) }
    });

    if (!shift) {
      return res.status(404).json({ error: 'Turno no encontrado' });
    }

    // Un barbero solo cuadra su propio turno
    if (req.user.role === 'barber' && shift.userId !== req.user.id) {
      return res.status(403).json({ error: 'Solo puedes cerrar tu propio turno' });
    }

    if (shift.status !== 'open') {
      return res.status(400).json({ error: 'El turno ya está cerrado' });
    }

    // Calcular monto esperado basado en ventas y movimientos
    const movements = await prisma.cashMovement.findMany({
      where: { shiftId: shift.id }
    });

    const movementTotal = movements.reduce((acc, m) => {
      return m.type === 'entrada' ? acc + Number(m.amount) : acc - Number(m.amount);
    }, 0);

    // Efectivo cobrado durante el turno (Prisma devuelve Decimal: todo pasa por Number para no concatenar texto)
    const { efectivo } = shiftPayments(await shiftInvoices(req.companyId, shift.openedAt), shift.openedAt, shift.id, undefined, isBarberRegister(shift.registerId));
    const counted = Number(closingAmount) || 0;
    const expectedAmount = round2(Number(shift.openingAmount) + efectivo + movementTotal);
    const difference = round2(counted - expectedAmount);

    let approverId = null;
    const { cash } = (await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }))?.settings || {};
    const tolerance = Number(cash?.tolerance) || 0;
    if (cash?.requireSupervisorBeyondTolerance && tolerance > 0 && Math.abs(difference) > tolerance) {
      approverId = await requireApproval(req, res, 'shift_close_tolerance');
      if (approverId === false) return;
    }

    const updatedShift = await prisma.cashShift.update({
      where: { id: req.params.id },
      data: {
        closingAmount: counted,
        expectedAmount,
        difference,
        status: 'closed',
        closedAt: new Date(),
        notes: await withApprover(notes ? `${shift.notes || ''}\n${notes}`.trim() : shift.notes, approverId)
      },
      include: {
        user: { select: { firstName: true, lastName: true } },
        movements: true
      }
    });

    res.json(updatedShift);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/shifts/:id/movement
 * Registrar movimiento de caja (entrada/salida)
 */
router.post('/:id/movement', authorize(...rolesFor('orders', 'finance-cash-shifts')), async (req, res, next) => {
  try {
    const { type, amount, reason } = req.body;

    if (!type || !amount) {
      return res.status(400).json({ error: 'type y amount son requeridos' });
    }

    const shift = await prisma.cashShift.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) }
    });

    if (!shift) {
      return res.status(404).json({ error: 'Turno no encontrado' });
    }

    if (shift.status !== 'open') {
      return res.status(400).json({ error: 'El turno está cerrado' });
    }

    const movement = await prisma.cashMovement.create({
      data: {
        shiftId: shift.id,
        userId: req.user.id,
        type,
        amount,
        reason
      }
    });

    res.status(201).json(movement);
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/shifts/:id
 * Eliminar turno (solo admin, solo turnos cerrados)
 */
router.delete('/:id', authorize('admin'), async (req, res, next) => {
  try {
    const shift = await prisma.cashShift.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) }
    });

    if (!shift) {
      return res.status(404).json({ error: 'Turno no encontrado' });
    }

    if (shift.status === 'open') {
      return res.status(400).json({ error: 'No se puede eliminar un turno abierto' });
    }

    await prisma.cashShift.delete({ where: { id: req.params.id } });
    res.json({ message: 'Turno eliminado' });
  } catch (error) {
    next(error);
  }
});

// =============================================
// CIERRES DE CAJA (usando shifts cerrados como base)
// =============================================

/**
 * GET /api/shifts/closings
 * Listar cierres de caja (shifts cerrados con datos de cierre)
 */
router.get('/closings', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const scope = await branchScope(req);
    
    const where = { 
      companyId: req.companyId,
      status: 'closed',
      ...scopeWhere(scope)
    };
    
    if (from || to) {
      where.closedAt = {};
      if (from) where.closedAt.gte = new Date(from);
      if (to) where.closedAt.lte = new Date(to);
    }

    const closings = await prisma.cashShift.findMany({
      where,
      include: {
        user: { select: { firstName: true, lastName: true } },
        movements: true
      },
      orderBy: { closedAt: 'desc' }
    });

    // Calcular datos adicionales para cada cierre
    const closingsWithData = await Promise.all(closings.map(async (shift) => {
      // Obtener facturas del período del turno
      const end = shift.closedAt || new Date();
      const touched = await shiftInvoices(req.companyId, shift.openedAt);
      const { efectivo: totalEfectivo, tarjeta: totalTarjeta } = shiftPayments(touched, shift.openedAt, shift.id, end, isBarberRegister(shift.registerId));
      // Solo la lista que se muestra va por sucursal; los totales nunca
      const invoices = touched.filter(i => i.date >= shift.openedAt && i.date <= end && (!shift.branchId || i.branchId === shift.branchId));

      const totalMovimientos = shift.movements.reduce((sum, m) => {
        return m.type === 'entrada' ? sum + Number(m.amount) : sum - Number(m.amount);
      }, 0);

      return {
        id: shift.id,
        createdAt: shift.closedAt,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        registerId: shift.registerId,
        notes: shift.notes,
        user: shift.user,
        totals: {
          totalEfectivo,
          totalTarjeta,
          totalEgresos: shift.movements.filter(m => m.type === 'salida').reduce((s, m) => s + Number(m.amount), 0),
          efectivoEsperado: Number(shift.expectedAmount || 0),
          contado: Number(shift.closingAmount || 0),
          diferencia: Number(shift.difference || 0)
        },
        invoices: invoices.map(i => ({
          id: i.id,
          invoiceNumber: i.invoiceNumber || i.orderNumber,
          customerName: i.customerName,
          total: Number(i.total)
        })),
        egresos: shift.movements.filter(m => m.type === 'salida').map(m => ({
          id: m.id,
          description: m.reason,
          amount: Number(m.amount)
        })),
        managerSignature: shift.notes?.includes('Firmado por:') ? {
          name: shift.notes.split('Firmado por:')[1]?.trim().split('\n')[0] || ''
        } : null
      };
    }));

    res.json({ data: closingsWithData });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/shifts/:id/sign
 * Firmar un cierre de caja
 */
router.post('/:id/sign', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { managerName } = req.body;
    
    if (!managerName) {
      return res.status(400).json({ error: 'Nombre del gerente requerido' });
    }

    const shift = await prisma.cashShift.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) }
    });

    if (!shift) {
      return res.status(404).json({ error: 'Cierre no encontrado' });
    }

    if (shift.status !== 'closed') {
      return res.status(400).json({ error: 'Solo se pueden firmar cierres completados' });
    }

    const updatedNotes = `${shift.notes || ''}\nFirmado por: ${managerName} el ${new Date().toLocaleString()}`.trim();

    const updated = await prisma.cashShift.update({
      where: { id: req.params.id },
      data: { notes: updatedNotes }
    });

    res.json({ message: 'Cierre firmado', shift: updated });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/shifts/daily-close
 * Crear cierre diario de caja (marca facturas y gastos)
 */
router.post('/daily-close', authorize(...rolesFor('orders', 'finance-cash-shifts')), async (req, res, next) => {
  try {
    const { totals, invoiceIds, movementData, manualCashCount, lastMinuteExpenses } = req.body;
    // Quien ve todo, sin ?branchId=, deja el cierre de toda la empresa (branchId null)
    const scope = await branchScope(req);

    // Crear el cierre como un shift cerrado con datos adicionales
    const closingShift = await prisma.$transaction(async (tx) => {
      // Crear el shift de cierre
      const shift = await tx.cashShift.create({
        data: {
          companyId: req.companyId,
          userId: req.user.id,
          branchId: scope,
          status: 'closed',
          openingAmount: 0,
          closingAmount: manualCashCount || 0,
          expectedAmount: totals?.efectivoEsperado || 0,
          difference: (manualCashCount || 0) - (totals?.efectivoEsperado || 0),
          notes: JSON.stringify({
            type: 'daily_close',
            totals,
            invoiceCount: invoiceIds?.length || 0,
            lastMinuteExpenses
          }),
          closedAt: new Date()
        }
      });

      // Registrar gastos de última hora como movimientos
      if (lastMinuteExpenses?.length) {
        for (const expense of lastMinuteExpenses) {
          await tx.cashMovement.create({
            data: {
              shiftId: shift.id,
              userId: req.user.id,
              type: 'salida',
              amount: expense.amount || 0,
              reason: expense.description || 'Egreso de última hora'
            }
          });
        }
      }

      return shift;
    });

    res.status(201).json(closingShift);
  } catch (error) {
    next(error);
  }
});

export default router;
