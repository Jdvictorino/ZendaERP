import { assertSameCompany } from '../services/ownership.js';
import { appendPayments } from '../services/payments.js';
import { invoiceBalance } from '../services/withholdings.js';
import { paymentTermsOf } from '../services/paymentTerms.js';
import { planBillingTerms, planInvoiceTerms, rescaleSchedule } from '../services/invoiceTerms.js';
import { planInvoicePayment } from '../services/invoicePayment.js';
import { planEarlyPayment } from '../services/earlyPayment.js';
import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { createAlert } from './alerts.js';
import { ECF_RECEIVED, emitEcf, emitNoteEcf, retryEcfSend, syncInvoiceWithEcf } from '../services/ecfService.js';
import { httpError, issueChannel, reserveEncf, takeNcf } from '../services/ncfService.js';
import { requireApproval } from '../services/approvals.js';
import { readLineCost } from '../services/saleCost.js';
import { expandKitLine, kitCost, kitRestoreLines, planSaleTakes } from '../services/kits.js';
import { addStock, defaultWarehouse, resolveWarehouse, takeStock as takeWarehouseStock } from '../services/warehouseStock.js';
import { hoyRD, lotEntries, lotsOf, lotsToStore, restoreAllocation } from '../services/lots.js';
import { priceInvoiceLines } from '../services/invoiceAmounts.js';
import { discountedAmounts } from '../services/ecfXmlBuilder.js';
import { isTaxExempt, todayRD, voucherError } from '../services/tax.js';
import { baseQuantity, quantityError, roundQty, formatQty, unitOf } from '../services/units.js';
import { allowedDiscountPercent, categoryDiscount, anyLineFromCategory, checkLinePrice, couponCap, creditExceeded } from '../services/pricing.js';
import { branchScope, denyLimited, scopeWhere } from '../services/branchScope.js';
import { CHARGE_DENIED, barberLinesOk, lineBarberId, requireSalonBuyer, resolvePaymentShift, salonVoucherMatches } from '../services/salon.js';
import { resolveUnitPrice } from '../services/categoryPricing.js';

export { takeNcf };

const router = Router();
const BRANCH_SELECT = { select: { id: true, name: true, address: true, phone: true } };
router.use(authenticate);

// El e-CF de la factura que recibió la DGII: su id basta para pedir el QR al imprimir (GET /ecf/documents/:id)
const LAST_RECEIVED_ECF = { where: { dgiiStatus: { in: ECF_RECEIVED } }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } };

// Anular/cancelar y modificar facturas ya emitidas queda para gerencia; cajeros y supervisores solo venden y cobran.
const VOID_STATUSES = ['Anulado', 'Cancelado'];
const canManageInvoices = (user) => !!user?.isAdmin || ['admin', 'manager'].includes(user?.role);
// El barbero solo factura y cobra la factura de un turno suyo
// Los estados que da invoiceStatus (withholdings.js)
const PAYMENT_STATUSES = ['Pendiente', 'Pagado Parcialmente', 'Pagado'];
const BARBER_PUT_FIELDS = new Set(['paidAmount', 'amountPaid', 'paymentStatus', 'status', 'payments', 'paymentBreakdown', 'paymentMethod']);
const barberTicket = (req, invoiceId) => prisma.serviceTicket.findFirst({ where: { companyId: req.companyId, invoiceId, barberId: req.user.id }, select: { id: true, branchId: true } });
const barberDenied = async (req, invoiceId) => req.user.role === 'barber' && !(await barberTicket(req, invoiceId));
// Al barbero lo limita el turno (es suyo), no su sucursal fija: puede trabajar en otra sucursal
const invoiceScope = async (req) => (req.user.role === 'barber' ? {} : scopeWhere(await branchScope(req)));

// Descuenta del almacén (en unidad base) la existencia del producto, o de la variante si la línea es de una variante.
// El servicio no mira la empresa: quien llama ya validó las líneas contra los productos de la empresa (validateInvoiceLines).
// Devuelve el reparto por lote [{ lotId, quantity }]; `today` (hoyRD de la factura) es el mismo para todas las líneas.
export const takeStock = (tx, warehouseId, { productId, variantId = null, quantity: sold, packagingFactor = 1 }, today) =>
  takeWarehouseStock(tx, { warehouseId, productId, variantId, quantity: baseQuantity({ quantity: sold, factor: packagingFactor }), ...(today && { today }) });

// Comprobante de una nota: el mismo tipo de la factura que modifica. Una factura electrónica se modifica con e-CF
// (E34/E33); una en papel (B01/B02) con B04/B03, o con e-CF si la empresa ya emite electrónicos y no tiene esa
// secuencia en papel (el Formato e-CF permite que un e-CF modifique un NCF en papel). Sin comprobante fiscal: null.
export function noteVoucher(invoice, company, paperCode) {
  const type = invoice.ncfType || '';
  if (type.startsWith('E')) return 'ecf';
  if (!['B01', 'B02'].includes(type)) return null;
  return issueChannel(company, paperCode);
}

// Devuelve a inventario las líneas de una factura (anulación, nota de crédito total, pedido eliminado) al almacén
// de la factura; las facturas anteriores a los almacenes (sin almacén) vuelven al Principal.
export async function restoreStock(tx, invoice, userId, reason, referenceType, referenceId = invoice.id) {
  // Una línea de kit vuelve a sus componentes según la foto de la venta; item.quantity ya es lo que se devuelve ahora
  // (cada línea lleva sus `lots` para devolver al lote del que salió)
  // `returnedBefore` (en unidades vendidas) es lo que notas anteriores ya devolvieron: marca desde dónde corre el tramo de lots
  const lines = invoice.items.flatMap((i) => {
    const before = Number(i.returnedBefore) || 0;
    const befores = Array.isArray(i.kitComponents) ? expandKitLine({ quantity: before, packagingFactor: i.packagingFactor ?? 1 }, i.kitComponents).map((c) => c.quantity) : [before];
    return kitRestoreLines(i, i.quantity).map((l, k) => ({ ...l, lots: i.lots, before: baseQuantity({ quantity: befores[k], factor: l.packagingFactor ?? 1 }) }));
  }).filter((i) => i.productId);
  if (!lines.length) return;
  const warehouseId = invoice.warehouseId ?? (await defaultWarehouse(tx, invoice.companyId)).id;
  // Si el producto/variante se borró después de la venta (p. ej. un componente de kit), se salta sin error
  const [products, variants] = await Promise.all([
    tx.product.findMany({ where: { id: { in: lines.map((i) => i.productId) }, companyId: invoice.companyId }, select: { id: true, tracksLots: true } }),
    tx.productVariant.findMany({ where: { id: { in: lines.map((i) => i.variantId).filter(Boolean) }, product: { companyId: invoice.companyId } }, select: { id: true } }),
  ]);
  const alive = new Set([...products, ...variants].map((r) => r.id));
  const tracks = new Set(products.filter((p) => p.tracksLots).map((p) => p.id));
  for (const item of lines) {
    if (!alive.has(item.productId) || (item.variantId && !alive.has(item.variantId))) continue;
    const quantity = baseQuantity({ quantity: item.quantity, factor: item.packagingFactor ?? 1 });
    for (const a of restoreAllocation(tracks.has(item.productId) ? lotsOf(item.lots, item.productId, item.variantId ?? null) : [], item.before, quantity)) {
      await addStock(tx, { warehouseId, productId: item.productId, variantId: item.variantId ?? null, lotId: a.lotId, quantity: a.quantity });
    }
    await tx.inventoryLog.create({ data: { productId: item.productId, userId, type: 'entrada', quantity, reason, referenceId, referenceType } });
  }
}

// Cuánto de cada línea devolvieron ya las notas de crédito: { itemId: cantidad }
const returnedByNotes = (creditNotes = []) => {
  const done = {};
  creditNotes.forEach((n) => (Array.isArray(n.items) ? n.items : []).forEach((r) => { done[r.itemId] = roundQty((done[r.itemId] || 0) + r.quantity); }));
  return done;
};

// Líneas con lo que aún no volvió a inventario (al anular, las notas parciales ya devolvieron su parte)
export function unreturnedLines(items, creditNotes) {
  const done = returnedByNotes(creditNotes);
  return items.map((i) => ({ ...i, quantity: roundQty(i.quantity - (done[i.id] || 0)), returnedBefore: done[i.id] || 0 })).filter((i) => i.quantity > 0);
}

// Valida cada línea contra el catálogo y la completa (empaque, ITBIS). Muta las líneas; devuelve { error } o { needsApproval }.
export function validateInvoiceLines(items, productsById, maxDiscount, ctx = {}) {
  let needsApproval = false;
  for (const item of items) {
    const product = item.productId ? productsById.get(item.productId) : null;
    if (item.productId && !product) return { error: 'Uno de los productos del pedido no existe.' };
    const variant = item.variantId ? product?.variants.find((v) => v.id === item.variantId) : null;
    if (item.packagingId && !product) return { error: 'El empaque no pertenece al producto.' };
    if (product?.isKit && (item.packagingId || item.variantId)) return { error: `"${product.name}" es un kit: no admite empaque ni variante.` };
    if (item.variantId && !variant) return { error: 'La variante no corresponde al producto.' };
    const packaging = item.packagingId ? product.packagings.find((k) => k.id === item.packagingId) : null;
    if (item.packagingId && !packaging) return { error: 'El empaque no pertenece al producto.' };
    const qtyError = quantityError({ quantity: item.quantity, allowFractions: !!product?.allowFractions && !product.isKit, hasPackaging: !!packaging });
    if (qtyError) return { error: qtyError };
    item.packagingId = packaging?.id ?? null;
    item.packagingName = packaging?.name ?? null;
    item.packagingFactor = packaging ? Number(packaging.factor) : 1;
    const check = checkLinePrice(item, product, variant, maxDiscount, packaging, ctx);
    if (check.error) return { error: check.error };
    item.taxRate = check.taxRate;
    needsApproval ||= check.needsApproval;
  }
  return { needsApproval };
}

const invoiceItemSchema = z.object({
  productId: z.string().uuid().optional(),
  variantId: z.string().uuid().optional().nullable(),
  productName: z.string(),
  quantity: z.number().positive(),
  packagingId: z.string().uuid().optional().nullable(),
  unitPrice: z.number().min(0),
  discountPercent: z.number().min(0).max(100).default(0),
  taxRate: z.number().min(0).max(100).default(18),
  customizationNotes: z.string().optional().nullable(),
  customImageUrls: z.array(z.string()).optional().nullable(),
  variantInfo: z.record(z.any()).optional().nullable(),
  barberId: z.string().optional().nullable()
});

const invoiceSchema = z.object({
  customerId: z.string().uuid().optional().nullable(),
  customerName: z.string().optional(),
  customerRnc: z.string().optional(),
  items: z.array(invoiceItemSchema).min(1, 'Debe incluir al menos un producto'),
  paymentMethod: z.string().optional(),
  amountPaid: z.number().min(0).default(0),
  deliveryType: z.string().optional(),
  notes: z.string().optional(),
  status: z.string().default('Pendiente'),
  paymentTermDays: z.number().int().min(0).max(365).optional(),
  paymentTermId: z.string().nullable().optional(),
  pricesExcludeTax: z.boolean().optional(),
  warehouseId: z.string().optional().nullable(),
  serviceTicketId: z.string().optional(),
  salonExpectedTotal: z.number().finite().min(0).optional(),
  salonVoucher: z.string().optional()
});

/**
 * GET /api/invoices
 */
router.get('/', async (req, res, next) => {
  try {
    const { status, customerId, from, to, page = 1, limit } = req.query;
    // Sin ?limit se devuelve la lista completa: las pantallas (caja, reportes, 607) necesitan todos los registros
    const take = limit ? parseInt(limit) : undefined;
    
    const where = { companyId: req.companyId, ...scopeWhere(await branchScope(req)) };
    if (status) where.status = status;
    if (customerId) where.customerId = customerId;
    // Cobros de un turno de caja (cuadre del barbero)
    if (req.query.paymentShiftId) where.payments = { array_contains: [{ shiftId: String(req.query.paymentShiftId) }] };
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = new Date(from);
      if (to) where.date.lte = new Date(to);
    }

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, rnc: true } },
          branch: BRANCH_SELECT,
          items: {
            include: {
              product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } }
            }
          },
          ecfDocuments: LAST_RECEIVED_ECF,
          _count: { select: { items: true, creditNotes: true } }
        },
        orderBy: { date: 'desc' },
        skip: take ? (parseInt(page) - 1) * take : undefined,
        take
      }),
      prisma.invoice.count({ where })
    ]);

    const mappedInvoices = invoices.map(inv => ({
      ...inv,
      paidAmount: Number(inv.amountPaid || 0),
      paymentStatus: inv.status === 'Pagado' ? 'Pagado' : (Number(inv.amountPaid) > 0 ? 'Pagado Parcialmente' : 'Pendiente')
    }));

    res.json({
      data: mappedInvoices,
      pagination: {
        page: parseInt(page),
        limit: take ?? total,
        total,
        pages: take ? Math.ceil(total / take) : 1
      }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/invoices/credit-notes?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Notas de crédito de la empresa (por fecha de la nota) con la factura que modifican, para el 607 y la contabilidad.
 */
router.get('/credit-notes', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const scope = await branchScope(req);
    const where = { companyId: req.companyId, ...(scope && { invoice: { branchId: scope } }) };
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(`${from}T00:00:00-04:00`); // hora de RD
      if (to) where.createdAt.lte = new Date(`${to}T23:59:59.999-04:00`);
    }
    const notes = await prisma.creditNote.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: {
        invoice: {
          select: {
            id: true, ncfNumber: true, ncfType: true, billedDate: true, date: true, customerRnc: true, customerName: true,
            total: true, taxAmount: true, pricesIncludeTax: true, status: true,
            items: { include: { packaging: true, product: { select: { allowFractions: true, unit: true } } } }
          }
        }
      }
    });
    res.json(notes);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/invoices/:id/reminders: historial de recordatorios de cobro de la factura, el más reciente primero.
 */
router.get('/:id/reminders', authorize(...rolesFor('finance-accounts-receivable')), denyLimited, async (req, res, next) => {
  try {
    const scope = await branchScope(req);
    res.json(await prisma.collectionReminder.findMany({
      where: { invoiceId: req.params.id, companyId: req.companyId, ...(scope && { invoice: { branchId: scope } }) },
      orderBy: { createdAt: 'desc' },
    }));
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/invoices/:id
 */
router.get('/:id', async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: {
        customer: true,
        branch: BRANCH_SELECT,
        user: { select: { firstName: true, lastName: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } }
          }
        },
        creditNotes: true,
        debitNotes: true,
        ecfDocuments: LAST_RECEIVED_ECF,
        shipment: true
      }
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    invoice.paidAmount = Number(invoice.amountPaid || 0);
    invoice.paymentStatus = invoice.status === 'Pagado' ? 'Pagado' : (Number(invoice.amountPaid) > 0 ? 'Pagado Parcialmente' : 'Pendiente');

    res.json(invoice);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices
 * Crear nuevo pedido/factura
 */
router.post('/', authorize(...rolesFor('orders'), 'barber'), async (req, res, next) => {
  try {
    const data = invoiceSchema.parse(req.body);
    // Cobro de un turno del salón. El barbero solo cobra sus turnos terminados, y sin caja a la cual cobrar no crea nada.
    const isBarber = req.user.role === 'barber';
    if (isBarber && !data.serviceTicketId) return res.status(403).json({ error: CHARGE_DENIED });
    const ticket = data.serviceTicketId
      ? await prisma.serviceTicket.findFirst({ where: { id: data.serviceTicketId, companyId: req.companyId, ...(isBarber ? { barberId: req.user.id } : scopeWhere(await branchScope(req))) } })
      : null;
    if (data.serviceTicketId && !ticket) return res.status(404).json({ error: 'Turno no encontrado' });
    if (isBarber && data.customerId && data.customerId !== ticket.customerId) {
      return res.status(403).json({ error: 'Solo puedes cobrar al cliente asociado al turno' });
    }
    const registeredSalonBuyer = isBarber && Boolean(ticket.customerId);
    if (registeredSalonBuyer) {
      data.customerId = ticket.customerId;
      data.pricesExcludeTax = true;
    }
    await assertSameCompany(prisma, req.companyId, data);

    // El servidor valida precio, ITBIS y descuento de cada línea contra el catálogo de la empresa
    const [company, customer] = await Promise.all([
      prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true, ...(registeredSalonBuyer && { ecfEnabled: true }) } }),
      data.customerId ? prisma.customer.findFirst({ where: { id: data.customerId, companyId: req.companyId } }) : null
    ]);
    if (registeredSalonBuyer) {
      requireSalonBuyer(customer);
      data.customerName = customer.name;
      data.customerRnc = customer.rnc || null;
    }
    const maxDiscount = allowedDiscountPercent(company?.settings?.pricing, customer);
    const productIds = [...new Set(data.items.map((i) => i.productId).filter(Boolean))];
    const pricing = company?.settings?.pricing;
    const category = customer?.category?.trim() || null;
    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, companyId: req.companyId },
      include: { variants: true, packagings: { where: { status: 'active' } }, kitComponents: { include: { component: { select: { name: true, status: true } } } }, ...(category && { categoryPrices: { where: { category: { equals: category, mode: 'insensitive' } } } }) }
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const ctx = { category, categoryDiscountPercent: categoryDiscount(category || 'Sin categoría', pricing?.categoryDiscounts), maxDiscountNoCategory: allowedDiscountPercent(pricing, customer, { withCategory: false }) };
    const checked = validateInvoiceLines(data.items, byId, maxDiscount, ctx);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const { needsApproval } = checked;
    const sale = planSaleTakes(data.items, byId);
    if (sale.error) return res.status(400).json({ error: sale.error });

    if (ticket && (ticket.status === 'charged' || ticket.invoiceId)) return res.status(409).json({ error: 'Este turno ya se cobró' });
    // El barbero solo puede cobrar servicios de su turno.
    if (isBarber && (ticket.status !== 'done' || !barberLinesOk(data.items, byId, ticket))) return res.status(403).json({ error: CHARGE_DENIED });
    if (ticket && ticket.status !== 'done') return res.status(409).json({ error: 'El turno aún no está terminado' });
    const lineBarbers = [...new Set(data.items.map((i) => !isBarber && i.barberId).filter(Boolean))];
    if (lineBarbers.length && (await prisma.user.count({ where: { companyId: req.companyId, role: 'barber', id: { in: lineBarbers } } })) !== lineBarbers.length) {
      return res.status(400).json({ error: 'Barbero no encontrado' });
    }
    if (isBarber) {
      await resolvePaymentShift(req, ticket.branchId);
      // El barbero no salda al crear: el cobro entra después por PUT, con sus pagos en un turno de caja
      data.amountPaid = 0;
      data.status = 'Pendiente';
    }

    // Apps nuevas mandan precios sin ITBIS; las 1.1.x no mandan la marca y siguen con ITBIS incluido
    const pricesExcludeTax = data.pricesExcludeTax === true;
    const exempt = pricesExcludeTax && isTaxExempt(customer, todayRD());
    if (registeredSalonBuyer) {
      for (const item of data.items) {
        if (item.variantId || item.packagingId) {
          return res.status(403).json({ error: 'Las variantes y los empaques se cobran en caja' });
        }
        const product = byId.get(item.productId);
        const rule = resolveUnitPrice({
          basePrice: product.salePrice,
          category,
          quantity: item.quantity,
          categoryPrices: product.categoryPrices,
          categoryDiscountPercent: ctx.categoryDiscountPercent,
        });
        if (item.unitPrice !== rule.price || item.discountPercent !== rule.discountPercent) {
          return res.status(409).json({ error: 'Cambió el precio del cliente. Vuelve a abrir el cobro para confirmarlo' });
        }
      }
      if (!salonVoucherMatches(customer, data.salonVoucher, { ecf: !!company?.ecfEnabled, exempt })) {
        return res.status(409).json({ error: 'Cambió el comprobante del cliente. Vuelve a abrir el cobro para confirmarlo' });
      }
    }
    const { items: itemsWithTotals, subtotal, taxAmount, total } = priceInvoiceLines(data.items, { pricesExcludeTax, exempt });
    if (registeredSalonBuyer && data.salonExpectedTotal !== total) {
      return res.status(409).json({ error: 'Cambió el total del turno. Vuelve a abrir el cobro para confirmarlo' });
    }
    const changeAmount = data.amountPaid > total ? data.amountPaid - total : 0;

    const terms = planInvoiceTerms(data, paymentTermsOf(company?.settings), todayRD(), total);
    if (terms.error) return res.status(400).json({ error: terms.error });
    if (isBarber && (terms.paymentTerm || /cr[eé]dito/i.test(data.paymentMethod || ''))) return res.status(403).json({ error: 'El cobro a crédito se hace en caja' });

    // Venta a crédito: no puede pasar el límite del cliente (límite 0 = sin límite)
    if (customer && (terms.paymentTerm || /cr[eé]dito/i.test(data.paymentMethod || ''))) {
      const open = await prisma.invoice.aggregate({
        where: { companyId: req.companyId, customerId: customer.id, status: { notIn: VOID_STATUSES } },
        _sum: { total: true, amountPaid: true, itbisRetenido: true, retencionRenta: true, creditedAmount: true }
      });
      const pendingBalance = Number(open._sum.total || 0) - Number(open._sum.amountPaid || 0) - Number(open._sum.itbisRetenido || 0) - Number(open._sum.retencionRenta || 0) - Number(open._sum.creditedAmount || 0);
      if (creditExceeded({ creditLimit: customer.creditLimit, pendingBalance, newTotal: total })) {
        return res.status(400).json({ error: 'La venta pasa el límite de crédito del cliente' });
      }
    }

    // El permiso se gasta al final: una venta rechazada por crédito no consume el PIN
    if (needsApproval && (await requireApproval(req, res, 'price_override')) === false) return;

    // Crear factura con items en transacción
    const invoice = await prisma.$transaction(async (tx) => {
      // Bloqueo por empresa hasta el fin de la transacción: dos pedidos a la vez no reciben el mismo número
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.companyId}))::text`;
      const lastInvoice = await tx.invoice.findFirst({
        where: { companyId: req.companyId },
        orderBy: { createdAt: 'desc' },
        select: { orderNumber: true }
      });
      const nextNumber = lastInvoice ? parseInt(lastInvoice.orderNumber.replace(/\D/g, '')) + 1 : 1;
      const orderNumber = `ORD-${String(nextNumber).padStart(6, '0')}`;
      // El barbero vende en la sucursal del turno, con un almacén de ella
      const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: isBarber ? { ...req.user, branchId: ticket.branchId } : req.user, requestedId: isBarber ? null : data.warehouseId });
      const branchId = warehouse.branchId
        ?? (await tx.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id ?? null;

      // Primero se descuenta la existencia y luego se lee el costo: así una recepción simultánea no deja un costo viejo
      const costs = [];
      const lotsByLine = [];
      const today = hoyRD();
      for (const [n, item] of data.items.entries()) {
        const entries = [];
        for (const take of sale.plans[n].takes) {
          try { entries.push(...lotEntries(take, await takeStock(tx, warehouse.id, take, today))); } catch (e) {
            if (sale.plans[n].kitName && e.status === 409) e.message = `${e.message} Es componente del kit "${sale.plans[n].kitName}".`;
            throw e;
          }
        }
        lotsByLine.push(lotsToStore(entries));
        if (sale.plans[n].kitName) {
          const byComponent = {};
          for (const c of sale.plans[n].snapshot) byComponent[c.componentId] = await readLineCost(tx, req.companyId, { productId: c.componentId });
          costs.push(kitCost(sale.plans[n].snapshot, byComponent));
        } else costs.push(await readLineCost(tx, req.companyId, item));
      }

      const newInvoice = await tx.invoice.create({
        data: {
          companyId: req.companyId,
          userId: req.user.id,
          warehouseId: warehouse.id,
          branchId,
          customerId: data.customerId,
          customerName: data.customerName,
          customerRnc: data.customerRnc,
          orderNumber,
          subtotal,
          taxAmount,
          total,
          pricesIncludeTax: !pricesExcludeTax,
          exemptionNumber: exempt ? customer.exemptionNumber : null,
          paymentMethod: data.paymentMethod,
          // venta a crédito: vence en la fecha de la venta + plazo; de contado no lleva vencimiento propio
          ...(terms.paymentTerm && { paymentTerm: terms.paymentTerm }),
          paymentTermDays: terms.paymentTermDays,
          dueDate: terms.dueDate,
          amountPaid: data.amountPaid,
          changeAmount,
          deliveryType: data.deliveryType,
          notes: data.notes,
          status: data.status,
          items: {
            create: itemsWithTotals.map((i, n) => ({
              ...i,
              costPrice: costs[n],
              kitComponents: sale.plans[n].snapshot ?? undefined,
              lots: lotsByLine[n],
              customizationNotes: i.customizationNotes || null,
              customImageUrls: i.customImageUrls || [],
              variantInfo: i.variantInfo || null,
              barberId: lineBarberId(i, byId.get(i.productId), ticket, req.user)
            }))
          }
        },
        include: {
          branch: BRANCH_SELECT,
          items: {
            include: {
              product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } }
            }
          },
          customer: { select: { id: true, name: true } }
        }
      });

      // Registro de inventario de la venta (el stock ya se descontó arriba)
      for (const item of data.items) {
        if (item.productId) {
          const { kitName, takes } = sale.plans[data.items.indexOf(item)];
          if (kitName) {
            for (const t of takes) await tx.inventoryLog.create({ data: { productId: t.productId, userId: req.user.id, type: 'venta', quantity: t.quantity, reason: `Venta de kit «${kitName}»`, referenceId: newInvoice.id, referenceType: 'invoice' } });
            continue;
          }
          await tx.inventoryLog.create({
            data: {
              productId: item.productId,
              userId: req.user.id,
              type: 'venta',
              quantity: baseQuantity({ quantity: item.quantity, factor: item.packagingFactor }),
              reason: `Venta - ${orderNumber}`,
              referenceId: newInvoice.id,
              referenceType: 'invoice'
            }
          });
        }
      }

      // Dos cobros del mismo turno a la vez (dos pestañas, caja y celular): solo uno lo pasa a cobrado
      if (ticket) {
        const { count } = await tx.serviceTicket.updateMany({
          where: { id: ticket.id, companyId: req.companyId, invoiceId: null, status: 'done' },
          data: { status: 'charged', invoiceId: newInvoice.id }
        });
        if (count === 0) throw httpError(409, 'Este turno ya se cobró');
      }

      return newInvoice;
    });

    // Crear alerta para admin/manager sobre nuevo pedido
    try {
      await createAlert(req.companyId, {
        type: 'new_order',
        title: 'Nuevo Pedido',
        message: `Pedido ${invoice.orderNumber} por ${invoice.total.toLocaleString('es-DO', { style: 'currency', currency: 'DOP' })}`,
        data: {
          invoiceId: invoice.id,
          orderNumber: invoice.orderNumber,
          total: invoice.total,
          customerName: invoice.customerName || invoice.customer?.name || 'Cliente General'
        }
      });
    } catch (alertError) {
      console.error('Error creando alerta:', alertError);
      // No fallar la operación principal si falla la alerta
    }

    res.status(201).json(registeredSalonBuyer ? { id: invoice.id, total: invoice.total } : invoice);
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/invoices/:id/status
 * Actualizar estado de la factura
 */
router.patch('/:id/status', authorize(...rolesFor('orders', 'invoices')), async (req, res, next) => {
  try {
    const { status } = req.body;

    const existing = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) }
    });
    if (!existing) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (VOID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Para anular usa la opción Anular: así se devuelve el inventario.' });
    }

    const invoice = await prisma.invoice.update({
      where: { id: existing.id },
      data: { status }
    });

    res.json(invoice);
  } catch (error) {
    next(error);
  }
});

// Desglose de cobros (efectivo, tarjeta, transferencia) que usa el cierre de caja: solo se agregan, no se reescriben.
// Cada cobro queda en el turno abierto de quien cobra (el del barbero, según resolvePaymentShift): con varias cajas
// abiertas, cada cierre suma solo lo suyo.
const previousPayments = (invoice) => (Array.isArray(invoice.payments) ? invoice.payments : []);
const addedPayments = (invoice, body) => body.paymentBreakdown ? [body.paymentBreakdown] : Array.isArray(body.payments) ? body.payments.slice(previousPayments(invoice).length) : [];

async function paymentsUpdate(req, invoice, body, branchId) {
  const previous = previousPayments(invoice);
  const added = addedPayments(invoice, body);
  if (!added.length) return undefined;
  const shiftId = await resolvePaymentShift(req, branchId);
  return appendPayments(previous, added.map((p) => ({ ...p, shiftId })));
}

// Nota de crédito: comprobante (B04 en papel o E34 electrónico) y registro dentro de la transacción de la ruta.
async function reserveNoteVoucher(invoice, company) {
  const voucher = noteVoucher(invoice, company, 'B04');
  return { voucher, reserved: voucher === 'ecf' ? await reserveEncf(company, 'E34') : null };
}

async function createCreditNote(tx, { companyId, userId, invoice, voucher, reserved, value, reason, lines, full, kind = 'normal', invoiceData = {} }) {
  const ncfNumber = voucher === 'paper' ? (await takeNcf(tx, companyId, 'B04')).number : reserved?.eNcf ?? null;
  const note = await tx.creditNote.create({
    data: { companyId, invoiceId: invoice.id, amount: value, reason, ncfNumber, kind, items: lines.map((l) => ({ itemId: l.id, quantity: l.quantity })) }
  });
  if (full) await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'Anulado' } });
  else await tx.invoice.update({ where: { id: invoice.id }, data: { creditedAmount: { increment: value }, ...invoiceData } });
  if (lines.length) await restoreStock(tx, { ...invoice, items: lines }, userId, `Nota de Crédito - ${note.ncfNumber || note.id}`, 'credit_note', note.id);
  return note;
}

// e-CF de la nota (E34) después del commit: si la DGII no lo recibe, queda en Facturación Electrónica para reintentar
const sendCreditNoteEcf = (reserved, args) => reserved
  ? emitNoteEcf({ kind: 'credit', ...args, ...reserved }).catch((error) => ({ success: false, error: error.message }))
  : undefined;

/**
 * PUT /api/invoices/:id
 * Actualizar datos de una factura (cupones, notas, descuentos, items)
 */
router.put('/:id', authorize(...rolesFor('orders', 'invoices'), 'barber'), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...(await invoiceScope(req)) },
      include: { items: true }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    const own = req.user.role === 'barber' ? await barberTicket(req, invoice.id) : undefined;
    if (own === null) return res.status(403).json({ error: CHARGE_DENIED });

    const body = req.body;
    // El barbero solo registra el cobro, y lo saldado sube exactamente lo que suman los pagos nuevos (los que van al
    // turno de caja); los ya registrados (mismo id reenviado) no cuentan
    if (req.user.role === 'barber') {
      if (Object.keys(body).some((k) => !BARBER_PUT_FIELDS.has(k))) return res.status(403).json({ error: 'Solo puedes registrar el cobro' });
      if (invoice.customerId && !invoice.isBilled) return res.status(409).json({ error: 'Emite el comprobante del cliente antes de registrar su pago' });
      const previous = previousPayments(invoice);
      const fresh = appendPayments(previous, addedPayments(invoice, body)).slice(previous.length);
      const part = (p, k) => Number(p?.[k]) || 0;
      // El crédito no es dinero en la caja: ese cobro se hace en caja
      if (fresh.some((p) => part(p, 'credito') > 0) || /cr[eé]dito/i.test(body.paymentMethod || '')) return res.status(403).json({ error: 'El cobro a crédito se hace en caja' });
      if (fresh.some((p) => ['efectivo', 'tarjeta', 'chequeTransferencia', 'credito'].some((k) => part(p, k) < 0))) return res.status(400).json({ error: 'Los montos no pueden ser negativos.' });
      if ([body.status, body.paymentStatus].some((x) => x !== undefined && !PAYMENT_STATUSES.includes(x))) return res.status(400).json({ error: 'Estado de pago no válido' });
      const added = fresh.reduce((s, p) => s + part(p, 'efectivo') + part(p, 'tarjeta') + part(p, 'chequeTransferencia'), 0);
      const paid = body.amountPaid ?? body.paidAmount;
      const raised = paid === undefined ? 0 : Number(paid) - Number(invoice.amountPaid || 0);
      if (!(Math.abs(raised - added) <= 0.01)) return res.status(400).json({ error: 'Lo cobrado debe ser igual a los pagos registrados' });
    }
    const manager = canManageInvoices(req.user);
    const updateData = {};
    // Total antes del cupón (con ITBIS). No sale de subtotal + taxAmount: con cupón esos ya van rebajados
    const grossTotal = Number(invoice.total) + Number(invoice.discountAmount || 0);

    if (body.notes !== undefined) updateData.notes = body.notes;
    if (body.paymentMethod !== undefined) updateData.paymentMethod = body.paymentMethod;
    if (body.paymentGateway !== undefined) updateData.paymentGateway = body.paymentGateway;

    // Descuento (cupón): el total lo calcula el servidor; en una factura ya emitida solo lo cambia gerencia
    if (body.discountAmount !== undefined) {
      if (invoice.isBilled && !manager) {
        return res.status(403).json({ error: 'Una factura ya emitida no se puede modificar. Pide a un gerente una nota de crédito o débito.' });
      }
      const discount = Number(body.discountAmount) || 0;
      if (discount < 0 || discount > grossTotal + 0.01) {
        return res.status(400).json({ error: 'El descuento no puede ser mayor que el total.' });
      }
      // Sobre el tope sin PIN solo pasa un cupón vigente de la empresa que cubra el monto
      const [company, customer, offer] = await Promise.all([
        prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }),
        invoice.customerId ? prisma.customer.findFirst({ where: { id: invoice.customerId, companyId: req.companyId } }) : null,
        body.appliedCoupon?.id ? prisma.offer.findFirst({ where: { id: String(body.appliedCoupon.id), companyId: req.companyId } }) : null
      ]);
      // Con líneas a precio de categoría, el % de la categoría no se suma sobre el total
      const category = customer?.category?.trim() || null;
      const categoryPrices = category && invoice.items.length
        ? await prisma.categoryPrice.findMany({ where: { companyId: req.companyId, productId: { in: invoice.items.map((i) => i.productId).filter(Boolean) }, category: { equals: category, mode: 'insensitive' } } })
        : [];
      const withCategory = !anyLineFromCategory(invoice.items, category, categoryPrices);
      const cap = Math.max(grossTotal * allowedDiscountPercent(company?.settings?.pricing, customer, { withCategory }) / 100, couponCap(offer, grossTotal));
      if (discount > cap + 0.01 && (await requireApproval(req, res, 'price_override')) === false) return;
      updateData.discountAmount = discount;
      updateData.total = grossTotal - discount;
      // Base e ITBIS rebajados con el mismo reparto que declara el e-CF, así el 607 y el e-CF dicen lo mismo
      Object.assign(updateData, discountedAmounts({ ...invoice, ...updateData }));
    }
    const total = updateData.total ?? Number(invoice.total);
    // Con cupón nuevo el calendario de cuotas se reescala al total nuevo
    if (updateData.total !== undefined && invoice.paymentTerm?.schedule?.length) updateData.paymentTerm = rescaleSchedule(invoice.paymentTerm, total);

    // Cobro: el monto se valida contra el total y el estado de pago sale de los montos, no de la pantalla
    const plan = planInvoicePayment(
      { ...invoice, total, taxAmount: updateData.taxAmount ?? invoice.taxAmount, voided: VOID_STATUSES.includes(invoice.status) },
      body,
      { manager }
    );
    if (plan.error) return res.status(plan.httpStatus).json({ error: plan.error });
    Object.assign(updateData, plan.data);
    const status = body.status ?? body.paymentStatus;
    if (status !== undefined && updateData.status === undefined) {
      if (VOID_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Para anular usa la opción Anular: así se devuelve el inventario.' });
      }
      if (status === 'Pagado' && invoiceBalance({ ...invoice, total }) > 0.01) {
        return res.status(400).json({ error: 'Registra el pago antes de marcar la factura como pagada.' });
      }
      updateData.status = status;
    }

    const payments = await paymentsUpdate(req, invoice, body, own?.branchId);
    if (payments) updateData.payments = payments;

    // De las líneas solo se editan las notas de personalización: cantidades y precios no cambian tras crear el pedido
    // (moverían el stock y el ITBIS ya calculados)
    const ownItems = new Set(invoice.items.map((i) => i.id));
    const noteUpdates = Array.isArray(body.items)
      ? body.items.filter((i) => i?.id && ownItems.has(i.id)).map((i) => prisma.invoiceItem.update({ where: { id: i.id }, data: { customizationNotes: i.customizationNotes || null } }))
      : [];

    const results = await prisma.$transaction([
      ...noteUpdates,
      prisma.invoice.update({ where: { id: invoice.id }, data: updateData, include: { branch: BRANCH_SELECT, items: { include: { product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } } } } } })
    ]);

    const updated = results[results.length - 1];
    res.json(req.user.role === 'barber' && invoice.customerId
      ? { id: updated.id, status: updated.status }
      : updated);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices/:id/early-payment
 * Cobro con descuento por pronto pago: nota de crédito (sin devolver artículos) + cobro en una transacción.
 * Mismo cuerpo que el cobro de PUT /:id; si el cobro no salda la factura con el descuento, no se crea nada.
 */
router.post('/:id/early-payment', authorize(...rolesFor('orders', 'invoices')), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: { include: { packaging: true, product: { select: { allowFractions: true, unit: true } } } }, creditNotes: { select: { kind: true, amount: true, items: true } } }
    });
    if (!invoice) return res.status(404).json({ error: 'Factura no encontrada' });

    const plan = planEarlyPayment(invoice, req.body, { today: todayRD(), manager: canManageInvoices(req.user) });
    if (plan.error) return res.status(plan.status).json({ error: plan.error });
    const data = { ...plan.paymentData };
    const payments = await paymentsUpdate(req, invoice, req.body);
    if (payments) data.payments = payments;

    const company = await prisma.company.findUnique({ where: { id: req.companyId } });
    const { voucher, reserved } = await reserveNoteVoucher(invoice, company);
    const { note, updated } = await prisma.$transaction(async (tx) => {
      // Bloqueo optimista: con dos cobros a la vez solo uno pasa. shortcut: el perdedor deja gastado su e-NCF reservado (igual que /credit-note si falla su transacción)
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, companyId: req.companyId, amountPaid: 0, creditedAmount: invoice.creditedAmount, status: { notIn: VOID_STATUSES } },
        data: { creditedAmount: invoice.creditedAmount }
      });
      if (count === 0) throw httpError(409, 'La factura cambió; vuelve a cargarla.');
      const note = await createCreditNote(tx, { companyId: req.companyId, userId: req.user.id, invoice, voucher, reserved, value: plan.discount, reason: 'Descuento por pronto pago', lines: [], full: false, kind: 'pronto_pago', invoiceData: data });
      return { note, updated: await tx.invoice.findUnique({ where: { id: invoice.id }, include: { items: { include: { product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } } } } } }) };
    });

    const ecfResult = await sendCreditNoteEcf(reserved, { note, invoice, lines: [], full: false });
    res.status(201).json({ invoice: updated, creditNote: note, ecfResult });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices/:id/bill
 * Facturar un pedido (asignar NCF)
 */
// Facturar asigna el comprobante automáticamente (NCF o e-CF); el cajero no elige ni edita la secuencia.
router.post('/:id/bill', authorize(...rolesFor('orders'), 'barber'), async (req, res, next) => {
  try {
    const { ncfType, customerRnc } = req.body;
    
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...(await invoiceScope(req)) },
      include: { branch: BRANCH_SELECT }
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (await barberDenied(req, invoice.id)) return res.status(403).json({ error: CHARGE_DENIED });

    if (invoice.isBilled) {
      return res.status(400).json({ error: 'La factura ya está facturada' });
    }

    // Comprobante según la venta: exenta -> E44/B14; gobierno -> E45/B15. Sin tipo en una venta exenta cuenta como NoFiscal
    const customer = invoice.customerId
      ? await prisma.customer.findFirst({ where: { id: invoice.customerId, companyId: req.companyId }, select: { taxpayerType: true } })
      : null;
    const exemptApplied = !!invoice.exemptionNumber;
    const registeredSalonBuyer = req.user.role === 'barber' && Boolean(invoice.customerId);
    if (registeredSalonBuyer) {
      const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { ecfEnabled: true } });
      if (customerRnc !== undefined || !customer || !salonVoucherMatches(customer, ncfType, { ecf: !!company?.ecfEnabled, exempt: exemptApplied })) {
        return res.status(409).json({ error: 'Revisa el comprobante del cliente registrado en caja' });
      }
    }
    const voucherCheck = ncfType || (exemptApplied ? 'NoFiscal' : null);
    if (voucherCheck) {
      const voucherProblem = voucherError(voucherCheck, { exemptApplied, taxpayerType: customer?.taxpayerType });
      if (voucherProblem) return res.status(400).json({ error: voucherProblem });
    }

    // Orden craft: el plazo cuenta desde que se factura, no desde el pedido
    const rebill = planBillingTerms(invoice, paymentTermsOf((await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }))?.settings), todayRD());
    if (rebill) await prisma.invoice.update({ where: { id: invoice.id }, data: rebill });

    // ── e-CF: Tipos electrónicos (E31, E32, E33, E34, etc.) ──
    if (ncfType && ncfType.startsWith('E')) {
      const company = await prisma.company.findUnique({ where: { id: req.companyId } });
      if (!company.ecfEnabled) {
        return res.status(400).json({ error: 'La facturación electrónica no está habilitada. Active e-CF en Gestión Fiscal.' });
      }

      // Actualizar RNC del comprador si se proporcionó
      if (customerRnc) {
        await prisma.invoice.update({ where: { id: req.params.id }, data: { customerRnc } });
      }

      // Si esta factura ya tiene un e-CF que no llegó a la DGII, se reintenta ese mismo documento
      // en lugar de generar otro (no se gasta un e-NCF nuevo). Un e-CF rechazado sí requiere uno nuevo.
      const unsent = await prisma.ecfDocument.findFirst({
        where: { invoiceId: req.params.id, companyId: req.companyId, dgiiStatus: { in: ['error', 'pendiente'] } },
        orderBy: { createdAt: 'desc' },
      });
      const result = unsent
        ? await retryEcfSend(unsent.id, req.companyId)
        : await emitEcf(req.params.id, ncfType, req.companyId);
      const ecfDocumentId = unsent?.id || result.ecfDocument?.id;
      const ecfResult = { ...result, ecfDocument: result.ecfDocument || result.document };

      // La factura solo queda facturada si la DGII recibió el e-CF
      const updatedInvoice = ecfDocumentId ? await syncInvoiceWithEcf(ecfDocumentId) : null;
      if (!result.success || !updatedInvoice?.isBilled) {
        return res.status(502).json({
          error: registeredSalonBuyer ? 'No se pudo emitir el comprobante. La factura queda pendiente para continuar en caja.' : `La DGII no recibió el e-CF${ecfResult.ecfDocument?.eNcf ? ' ' + ecfResult.ecfDocument.eNcf : ''}: ${result.error || ecfResult.ecfDocument?.dgiiMessage || 'sin respuesta'}. La venta queda pendiente de facturar y se puede reintentar.`,
          ...(!registeredSalonBuyer && { ecfResult }),
        });
      }

      return res.json(registeredSalonBuyer ? { id: updatedInvoice.id, isBilled: true } : { ...updatedInvoice, branch: invoice.branch, ecfResult });
    }

    // ── NCF Tradicional (B01, B02, B14, B15, NoFiscal) ──
    if (ncfType && !['B01', 'B02', 'B14', 'B15', 'NoFiscal'].includes(ncfType)) {
      return res.status(400).json({ error: 'Tipo de comprobante no válido.' });
    }
    const updatedInvoice = await prisma.$transaction(async (tx) => {
      // Se reserva la factura primero: dos clics o dos cajas a la vez no la facturan (ni gastan NCF) dos veces
      const claimed = await tx.invoice.updateMany({
        where: { id: invoice.id, companyId: req.companyId, isBilled: false },
        data: { isBilled: true, billedDate: new Date() }
      });
      if (claimed.count === 0) throw httpError(400, 'La factura ya está facturada');

      const ncf = ['B01', 'B02', 'B14', 'B15'].includes(ncfType) ? await takeNcf(tx, req.companyId, ncfType) : { number: 'NoFiscal', expiresAt: null };
      return tx.invoice.update({
        where: { id: invoice.id },
        data: { invoiceNumber: invoice.orderNumber, ncfNumber: ncf.number, ncfExpiresAt: ncf.expiresAt ? new Date(ncf.expiresAt) : null, ncfType: ncfType || 'NoFiscal', customerRnc },
        include: { branch: BRANCH_SELECT }
      });
    });

    res.json(registeredSalonBuyer ? { id: updatedInvoice.id, isBilled: true } : updatedInvoice);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices/:id/cancel
 * Anular factura (gerencia): devuelve el inventario una sola vez
 */
router.post('/:id/cancel', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { reason } = req.body;

    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: true, creditNotes: { select: { items: true } } }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (invoice.creditNotes.length) {
      return res.status(400).json({ error: 'Esta factura tiene notas de crédito; emite una nota por el resto en vez de anularla.' });
    }

    await prisma.$transaction(async (tx) => {
      // Solo la primera anulación devuelve el inventario (dos clics no lo duplican)
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, companyId: req.companyId, status: { notIn: VOID_STATUSES } },
        data: { status: 'Anulado' }
      });
      if (count === 0) throw httpError(400, 'La factura ya está anulada.');
      await restoreStock(tx, { ...invoice, items: unreturnedLines(invoice.items, invoice.creditNotes) }, req.user.id, `Anulación de factura - ${invoice.orderNumber}: ${reason || 'Sin motivo'}`, 'invoice_cancel');
    });

    res.json({ message: 'Factura anulada' });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices/:id/credit-note
 * Nota de crédito. Devuelve a inventario los artículos indicados (items: [{ itemId, quantity }]);
 * la que completa el total anula la factura y devuelve todo lo que quedaba.
 */
router.post('/:id/credit-note', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { amount, reason, items: returnItems } = req.body;
    const value = parseFloat(amount);
    if (!(value > 0)) {
      return res.status(400).json({ error: 'El monto de la nota de crédito debe ser mayor que 0.' });
    }

    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: { include: { packaging: true, product: { select: { allowFractions: true, isKit: true, unit: true } } } }, creditNotes: { select: { amount: true, items: true } } }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (VOID_STATUSES.includes(invoice.status)) {
      return res.status(400).json({ error: 'La factura ya está anulada.' });
    }

    const total = Number(invoice.total);
    const credited = invoice.creditNotes.reduce((sum, n) => sum + Number(n.amount), 0) + value;
    if (credited > total + 0.01) {
      return res.status(400).json({ error: `La nota excede lo que queda por acreditar (RD$${(total - credited + value).toFixed(2)}).` });
    }

    // Cuánto de cada línea devolvieron ya las notas anteriores; no se devuelve más de lo vendido
    const before = returnedByNotes(invoice.creditNotes);
    const returned = { ...before };
    let lines = [];
    for (const r of Array.isArray(returnItems) ? returnItems : []) {
      const item = invoice.items.find((i) => i.id === r.itemId);
      const quantity = Number(r.quantity);
      if (!item || !(quantity > 0)) return res.status(400).json({ error: 'Uno de los artículos a devolver no es de esta factura.' });
      const qtyError = quantityError({ quantity, allowFractions: !!item.product?.allowFractions && !item.product.isKit, hasPackaging: !!item.packagingId });
      if (qtyError) return res.status(400).json({ error: qtyError });
      const left = roundQty(item.quantity - (returned[item.id] || 0));
      if (quantity > left) return res.status(400).json({ error: `De "${item.productName}" solo quedan ${left} por devolver.` });
      lines.push({ ...item, quantity, returnedBefore: returned[item.id] || 0 });
      returned[item.id] = roundQty((returned[item.id] || 0) + quantity);
    }
    const full = credited >= total - 0.01;
    if (full) {
      // La nota que completa el total devuelve todo lo que no se había devuelto
      lines = unreturnedLines(invoice.items, invoice.creditNotes);
    }

    const company = await prisma.company.findUnique({ where: { id: req.companyId } });
    const { voucher, reserved } = await reserveNoteVoucher(invoice, company);

    const creditNote = await prisma.$transaction((tx) => createCreditNote(tx, { companyId: req.companyId, userId: req.user.id, invoice, voucher, reserved, value, reason, lines, full }));

    const ecfResult = await sendCreditNoteEcf(reserved, { note: creditNote, invoice, lines, full });
    res.status(201).json({ ...creditNote, ecfResult });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/invoices/:id/debit-note
 * Nota de débito: suma al total con el ITBIS en la misma proporción que la factura (para que el 607 cuadre)
 */
router.post('/:id/debit-note', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { amount, reason } = req.body;
    const value = parseFloat(amount);
    if (!(value > 0)) {
      return res.status(400).json({ error: 'El monto de la nota de débito debe ser mayor que 0.' });
    }

    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: { include: { packaging: true, product: { select: { unit: true } } } } }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    const taxShare = Number(invoice.total) > 0 ? Number(invoice.taxAmount) / Number(invoice.total) : 0;
    const tax = value * taxShare;
    const company = await prisma.company.findUnique({ where: { id: req.companyId } });
    const voucher = noteVoucher(invoice, company, 'B03');
    const reserved = voucher === 'ecf' ? await reserveEncf(company, 'E33') : null;

    const debitNote = await prisma.$transaction(async (tx) => {
      const ncfNumber = voucher === 'paper' ? (await takeNcf(tx, req.companyId, 'B03')).number : reserved?.eNcf ?? null;
      const note = await tx.debitNote.create({
        data: { companyId: req.companyId, invoiceId: invoice.id, amount: value, reason, ncfNumber }
      });
      await tx.invoice.update({
        where: { id: invoice.id },
        data: { total: { increment: value }, taxAmount: { increment: tax }, subtotal: { increment: value - tax } }
      });
      return note;
    });

    // e-CF de la nota (E33): si la DGII no lo recibe, queda en Facturación Electrónica para reintentar
    const ecfResult = reserved
      ? await emitNoteEcf({ kind: 'debit', note: debitNote, invoice, ...reserved }).catch((error) => ({ success: false, error: error.message }))
      : undefined;
    res.status(201).json({ ...debitNote, ecfResult });
  } catch (error) {
    next(error);
  }
});

// Lo que aún no volvió al inventario: un anulado ya lo devolvió todo; si no, lo que no devolvieron sus notas de crédito
export const stockToRestoreOnDelete = (invoice) =>
  invoice.status === 'Anulado' ? [] : unreturnedLines(invoice.items, invoice.creditNotes || []);

/**
 * DELETE /api/invoices/:id
 * Gerente: solo pedidos sin facturar (Pendiente o Anulado). Administrador: cualquier factura sin e-CF,
 * con sus notas de crédito/débito; devuelve al inventario lo que no se había devuelto.
 * shortcut: herramienta temporal de ajustes pedida por el dueño; quitarla cuando él lo indique.
 */
router.delete('/:id', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: true, creditNotes: { select: { items: true } }, _count: { select: { ecfDocuments: true } } }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }
    if (invoice._count.ecfDocuments > 0) {
      return res.status(400).json({ error: 'Esta factura tiene e-CF enviado a la DGII y no se puede eliminar: anúlala con una nota de crédito.' });
    }
    if (req.user.role !== 'admin' && invoice.isBilled) {
      return res.status(400).json({ error: 'Una factura emitida no se elimina: anúlala o haz una nota de crédito.' });
    }
    if (req.user.role !== 'admin' && !['Pendiente', 'Anulado'].includes(invoice.status)) {
      return res.status(400).json({ error: 'Solo se pueden eliminar pedidos en estado Pendiente o Anulado' });
    }

    await prisma.$transaction(async (tx) => {
      await restoreStock(tx, { ...invoice, items: stockToRestoreOnDelete(invoice) }, req.user.id, `Factura eliminada - ${invoice.orderNumber}`, 'invoice_delete');
      await tx.creditNote.deleteMany({ where: { invoiceId: invoice.id } });
      await tx.debitNote.deleteMany({ where: { invoiceId: invoice.id } });
      await tx.shipment.updateMany({ where: { invoiceId: invoice.id }, data: { invoiceId: null } });
      await tx.invoiceItem.deleteMany({ where: { invoiceId: invoice.id } });
      await tx.invoice.delete({ where: { id: invoice.id } });
    });

    res.json({ success: true, message: 'Pedido eliminado correctamente' });
  } catch (error) {
    next(error);
  }
});

export default router;
