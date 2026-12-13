import { earnedCommission } from '../services/salesCommissions.js';
import { lockDiningTable, restaurantEnabled } from '../services/restaurant.js';
import { auditedChange } from '../services/companyChange.js';
import { takeInternalNumber } from '../services/internalNumbering.js';
import { assertSameCompany } from '../services/ownership.js';
import { activeRegisterWhere } from '../services/cashRegisters.js';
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
import { GIFT_CARD_PAYMENT, giftCardHash, giftCardPaid, giftCardSettlement, reverseGiftCardPayments } from '../services/giftCards.js';
import { priceInvoiceLines } from '../services/invoiceAmounts.js';
import { discountedAmounts } from '../services/ecfXmlBuilder.js';
import { isTaxExempt, round2, todayRD, voucherError } from '../services/tax.js';
import { baseQuantity, quantityError, roundQty, formatQty, unitOf } from '../services/units.js';
import { allowedDiscountPercent, categoryDiscount, anyLineFromCategory, checkLinePrice, couponCap, creditExceeded } from '../services/pricing.js';
import { branchScope, denyLimited, scopeWhere } from '../services/branchScope.js';

export { takeNcf };

const router = Router();
const BRANCH_SELECT = { select: { id: true, name: true, address: true, phone: true } };
router.use(authenticate);

// El e-CF de la factura que recibió la DGII: su id basta para pedir el QR al imprimir (GET /ecf/documents/:id)
const LAST_RECEIVED_ECF = { where: { dgiiStatus: { in: ECF_RECEIVED } }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } };

// Anular/cancelar y modificar facturas ya emitidas queda para gerencia; cajeros y supervisores solo venden y cobran.
const VOID_STATUSES = ['Anulado', 'Cancelado'];
const canManageInvoices = (user) => !!user?.isAdmin || ['admin', 'manager'].includes(user?.role);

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
  variantInfo: z.record(z.any()).optional().nullable()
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
  commissionSellerId: z.string().uuid().optional().nullable(),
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
    if (req.query.paymentShiftId) where.payments = { array_contains: [{ shiftId: String(req.query.paymentShiftId) }] };
    if (status) where.status = status;
    if (customerId) where.customerId = customerId;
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
router.get('/quotes', authorize(...rolesFor('quotes')), async (req, res, next) => {
  try {
    const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page);
    const quotes = await prisma.quote.findMany({
      where: { companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * 25,
      take: 26,
    });
    res.json({ data: quotes.slice(0, 25), hasMore: quotes.length > 25 });
  } catch (error) {
    next(error);
  }
});

function eligibleCommissionSeller(companyId, branchId) {
  return { companyId, status: 'active', commissionRate: { gt: 0 },
    ...(branchId && { OR: [{ branchId }, { branchId: null }] }) };
}

const sellerFields = { id: true, firstName: true, lastName: true, employeeId: true };
const sellerName = (seller) => [seller.firstName, seller.lastName].filter(Boolean).join(' ') || seller.employeeId || 'Vendedor';

async function commissionAssignment(tx, sellerId, companyId, branchId) {
  if (!sellerId) return null;
  const seller = await tx.user.findFirst({
    where: { id: sellerId, ...eligibleCommissionSeller(companyId, branchId) },
    select: { ...sellerFields, commissionRate: true },
  });
  if (!seller) throw httpError(400, 'El vendedor no está habilitado para comisiones en esta sucursal');
  return { sellerId: seller.id, sellerName: sellerName(seller), rate: seller.commissionRate };
}

router.get('/commission-sellers', authorize(...rolesFor('orders')), async (req, res, next) => {
  try {
    const warehouse = await resolveWarehouse(prisma, { companyId: req.companyId, user: req.user, requestedId: req.query.warehouseId });
    const branchId = warehouse.branchId
      ?? (await prisma.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id ?? null;
    const sellers = await prisma.user.findMany({
      where: eligibleCommissionSeller(req.companyId, branchId), select: sellerFields,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { employeeId: 'asc' }],
    });
    res.json(sellers.map((seller) => ({ id: seller.id, name: sellerName(seller) })));
  } catch (error) {
    next(error);
  }
});

router.get('/commissions', authorize(...rolesFor('finance-commissions')), async (req, res, next) => {
  try {
    const today = todayRD();
    const fromDay = z.string().date().default(today.slice(0, 7) + '-01').parse(req.query.from);
    const toDay = z.string().date().default(today).parse(req.query.to);
    if (fromDay > toDay) throw httpError(400, 'El rango de fechas no es válido');
    const start = new Date(fromDay + 'T00:00:00-04:00');
    const end = new Date(new Date(toDay + 'T00:00:00-04:00').getTime() + 86400000);
    const assignments = await prisma.salesCommission.findMany({
      where: { invoice: { companyId: req.companyId, ...scopeWhere(await branchScope(req)),
        isBilled: true, status: { notIn: VOID_STATUSES }, amountPaid: { gt: 0 }, date: { gte: start, lt: end } } },
      include: { invoice: { select: {
        id: true, invoiceNumber: true, orderNumber: true, date: true, status: true, isBilled: true,
        subtotal: true, total: true, pricesIncludeTax: true, amountPaid: true, creditedAmount: true, itbisRetenido: true, retencionRenta: true,
        items: { select: { id: true, productName: true, unitPrice: true, quantity: true, taxRate: true, discountPercent: true } },
        creditNotes: { where: { status: 'active' }, select: { amount: true, items: true, reason: true } },
      } } },
      orderBy: [{ invoice: { date: 'desc' } }, { invoiceId: 'desc' }],
    });
    res.json(assignments.flatMap((assignment) => earnedCommission(assignment) ?? []));
  } catch (error) {
    next(error);
  }
});

/** GET /api/invoices/:id */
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
async function createSale(req, res, next, savingQuote = false) {
  try {
    const quoteId = req.params.quoteId;
    let tab;
    if (req.params.tabId) {
      await restaurantEnabled(prisma, req.companyId);
      tab = await prisma.diningTab.findFirst({
        where: { id: req.params.tabId, table: { companyId: req.companyId, ...scopeWhere(await branchScope(req)) } },
        include: { table: true, tickets: { orderBy: { createdAt: 'asc' } }, invoice: true },
      });
      if (!tab) throw httpError(404, 'Cuenta no encontrada');
      if (tab.invoice) return res.json(tab.invoice);
      if (tab.status !== 'open') throw httpError(409, 'La cuenta ya está cerrada');
    }
    const quote = quoteId && await prisma.quote.findFirst({
      where: { id: quoteId, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
    });
    if (quoteId && !quote) throw httpError(404, 'Cotización no encontrada');
    if (quote?.convertedOrderNumber) throw httpError(409, 'La cotización ya se convirtió en un pedido');
    const payload = tab ? {
      items: tab.tickets.flatMap((ticket) => ticket.items), pricesExcludeTax: true, paymentMethod: 'pendiente',
      deliveryType: 'pickup', notes: 'Mesa: ' + tab.table.name, warehouseId: req.body.warehouseId,
    } : req.body;
    const data = invoiceSchema.parse(quote ? quote.details.order : payload);
    await assertSameCompany(prisma, req.companyId, data);

    // El servidor valida precio, ITBIS y descuento de cada línea contra el catálogo de la empresa
    const [company, customer] = await Promise.all([
      prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }),
      data.customerId ? prisma.customer.findFirst({ where: { id: data.customerId, companyId: req.companyId } }) : null
    ]);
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

    // Apps nuevas mandan precios sin ITBIS; las 1.1.x no mandan la marca y siguen con ITBIS incluido
    const pricesExcludeTax = data.pricesExcludeTax === true;
    const exempt = pricesExcludeTax && isTaxExempt(customer, todayRD());
    const { items: itemsWithTotals, subtotal, taxAmount, total } = priceInvoiceLines(data.items, { pricesExcludeTax, exempt });
    if (savingQuote) {
      if (needsApproval && (await requireApproval(req, res, 'price_override')) === false) return;
      const saved = await prisma.$transaction(async (tx) => {
        const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: data.warehouseId });
        const branchId = warehouse.branchId
          ?? (await tx.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id ?? null;
        await commissionAssignment(tx, data.commissionSellerId, req.companyId, branchId);
        const number = await takeInternalNumber(tx, req.companyId, 'quotes');
        return tx.quote.create({
          data: {
            companyId: req.companyId, branchId, number,
            details: {
              order: { ...data, status: 'Pendiente', amountPaid: 0, paymentMethod: 'pendiente', warehouseId: warehouse.id },
              items: itemsWithTotals, subtotal, taxAmount, total,
            },
          },
        });
      });
      return res.status(201).json(saved);
    }
    if (quote && (quote.details.subtotal !== subtotal || quote.details.taxAmount !== taxAmount
      || itemsWithTotals.some((item, i) => item.taxRate !== quote.details.items[i].taxRate || item.packagingFactor !== quote.details.items[i].packagingFactor))) {
      throw httpError(409, 'Cambió el impuesto o el empaque. Crea una nueva cotización antes de convertirla.');
    }
    const changeAmount = data.amountPaid > total ? data.amountPaid - total : 0;

    const terms = planInvoiceTerms(data, paymentTermsOf(company?.settings), todayRD(), total);
    if (terms.error) return res.status(400).json({ error: terms.error });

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
    const invoice = await auditedChange(prisma, req, async (tx) => {
      const orderNumber = await takeInternalNumber(tx, req.companyId, 'sales');
      if (tab) {
        await lockDiningTable(tx, tab.tableId);
        const claimed = await tx.diningTab.updateMany({
          where: { id: tab.id, status: 'open', version: tab.version }, data: { status: 'closed' },
        });
        if (!claimed.count) throw httpError(409, 'La cuenta cambió. Vuelve a cargar la mesa antes de cobrar');
      }
      if (quote) {
        const claimed = await tx.quote.updateMany({
          where: { id: quote.id, companyId: req.companyId, convertedOrderNumber: null },
          data: { convertedOrderNumber: orderNumber },
        });
        if (!claimed.count) throw httpError(409, 'La cotización ya se convirtió en un pedido');
      }
      const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: data.warehouseId });
      const branchId = warehouse.branchId
        ?? (await tx.branch.findFirst({ where: { companyId: req.companyId, isDefault: true }, select: { id: true } }))?.id ?? null;

      if (tab && tab.table.branchId !== branchId) throw httpError(400, 'Selecciona un almacén de la sucursal de la mesa');
      if (quote?.branchId && quote.branchId !== branchId) throw httpError(409, 'El almacén ya no pertenece a la sucursal de la cotización');

      const commission = await commissionAssignment(tx, data.commissionSellerId, req.companyId, branchId);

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
              variantInfo: i.variantInfo || null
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

      if (commission) await tx.salesCommission.create({ data: { invoiceId: newInvoice.id, ...commission } });
      if (tab) await tx.diningTab.update({ where: { id: tab.id }, data: { invoiceId: newInvoice.id } });
      if (quote) await tx.quote.update({ where: { id: quote.id }, data: { invoiceId: newInvoice.id } });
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

    res.status(201).json(invoice);
  } catch (error) {
    next(error);
  }
}

router.post('/', authorize(...rolesFor('orders')), createSale);
router.post('/quotes', authorize(...rolesFor('quotes')), (req, res, next) => createSale(req, res, next, true));
router.post('/quotes/:quoteId/convert', authorize(...rolesFor('quotes')), createSale);
router.post('/restaurant/:tabId/checkout', authorize(...rolesFor('restaurant-tables')), createSale);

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

    const invoice = await auditedChange(prisma, req, (tx) => tx.invoice.update({
      where: { id: existing.id },
      data: { status }
    }));

    res.json(invoice);
  } catch (error) {
    next(error);
  }
});

const giftTenderAmount = z.number().min(0).max(9999999999.99).multipleOf(0.01).default(0);

router.post('/:id/gift-card-payment', authorize(...rolesFor('orders')), async (req, res, next) => {
  try {
    const body = z.object({
      code: z.string().max(48), requestId: z.string().uuid(),
      efectivo: giftTenderAmount, tarjeta: giftTenderAmount, chequeTransferencia: giftTenderAmount,
    }).parse(req.body);
    const codeHash = giftCardHash(body.code);
    if (!codeHash) throw httpError(400, 'Código de tarjeta no válido');
    const scope = await branchScope(req);
    const invoice = await auditedChange(prisma, req, async (tx) => {
      const current = await tx.invoice.findFirst({ where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(scope) } });
      if (!current) throw httpError(404, 'Pedido no encontrado');
      const prior = await tx.giftCardRedemption.findUnique({ where: { id: body.requestId },
        select: { invoiceId: true, reversedAt: true, giftCard: { select: { codeHash: true } } } });
      if (prior) {
        if (prior.invoiceId !== current.id || prior.reversedAt || prior.giftCard.codeHash !== codeHash) throw httpError(409, 'La operación ya fue procesada');
        return current;
      }
      if (current.isBilled || VOID_STATUSES.includes(current.status) || Number(current.amountPaid) > 0 || current.paymentTerm || current.exemptionNumber) {
        throw httpError(409, 'La tarjeta requiere un pedido de consumo al contado, sin facturar y sin otros cobros anteriores');
      }
      const [company, card, shift] = await Promise.all([
        tx.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { currency: true } }),
        tx.giftCard.findUnique({ where: { companyId_codeHash: { companyId: req.companyId, codeHash } } }),
        tx.cashShift.findFirst({ where: { companyId: req.companyId, userId: req.user.id, status: 'open', ...activeRegisterWhere },
          orderBy: { openedAt: 'desc' }, select: { id: true, branchId: true } }),
      ]);
      if (!shift || (shift.branchId && current.branchId && shift.branchId !== current.branchId)) throw httpError(409, 'Abre un turno en la sucursal del pedido');
      const { efectivo, tarjeta, chequeTransferencia } = body;
      const other = round2(efectivo + tarjeta + chequeTransferencia);
      const now = new Date();
      const amount = giftCardSettlement(card, current, other, company.currency, now);
      const paid = round2(other + amount);
      const payment = { id: body.requestId, date: now.toISOString(), shiftId: shift.id, efectivo, tarjeta, chequeTransferencia, bonoRegalo: amount };
      const locked = await tx.invoice.updateMany({
        where: { id: current.id, companyId: req.companyId, updatedAt: current.updatedAt, isBilled: false },
        data: { amountPaid: paid, status: 'Pagado', paymentMethod: GIFT_CARD_PAYMENT, payments: appendPayments(Array.isArray(current.payments) ? current.payments : [], [payment]) },
      });
      if (!locked.count) throw httpError(409, 'El pedido cambió durante el cobro. Abre el pedido de nuevo');
      const debited = await tx.giftCard.updateMany({
        where: { id: card.id, companyId: req.companyId, activatedAt: { not: null }, voidedAt: null, validThrough: { gte: new Date(todayRD(now)) }, balance: { gte: amount } },
        data: { balance: { decrement: amount } },
      });
      if (!debited.count) throw httpError(409, 'El saldo de la tarjeta cambió durante el cobro');
      await tx.giftCardRedemption.create({ data: { id: body.requestId, invoiceId: current.id, giftCardId: card.id, redeemedById: req.user.id, amount } });
      return tx.invoice.findUnique({ where: { id: current.id }, include: { branch: BRANCH_SELECT, items: true } });
    });
    res.json(invoice);
  } catch (error) { next(error); }
});

// Desglose de cobros (efectivo, tarjeta, transferencia) que usa el cierre de caja: solo se agregan, no se reescriben.
// Cada cobro queda en el turno abierto de quien cobra: con varias cajas abiertas, cada cierre suma solo lo suyo.
async function paymentsUpdate(req, invoice, body) {
  const previous = Array.isArray(invoice.payments) ? invoice.payments : [];
  const added = body.paymentBreakdown ? [body.paymentBreakdown] : Array.isArray(body.payments) ? body.payments.slice(previous.length) : [];
  if (!added.length) return undefined;
  const openShift = await prisma.cashShift.findFirst({
    where: { companyId: req.companyId, userId: req.user.id, status: 'open', ...activeRegisterWhere },
    orderBy: { openedAt: 'desc' },
    select: { id: true }
  });
  return appendPayments(previous, added.map((entry) => {
    const { bonoRegalo, ...payment } = entry || {};
    return { ...payment, shiftId: openShift?.id || null };
  }));
}

// Nota de crédito: comprobante (B04 en papel o E34 electrónico) y registro dentro de la transacción de la ruta.
async function reserveNoteVoucher(invoice, company) {
  const voucher = noteVoucher(invoice, company, 'B04');
  return { voucher, reserved: voucher === 'ecf' ? await reserveEncf(company, 'E34') : null };
}

async function createCreditNote(tx, { companyId, userId, invoice, voucher, reserved, value, reason, lines, full, kind = 'normal', invoiceData = {} }) {
  const ncfNumber = voucher === 'paper' ? (await takeNcf(tx, companyId, 'B04')).number : reserved?.eNcf ?? null;
  let giftCardRefund = 0;
  if (full) {
    const claim = await tx.invoice.updateMany({ where: { id: invoice.id, status: { notIn: VOID_STATUSES } }, data: { status: 'Anulado' } });
    if (!claim.count) throw httpError(409, 'La factura ya está anulada');
    giftCardRefund = await reverseGiftCardPayments(tx, invoice);
  } else await tx.invoice.update({ where: { id: invoice.id }, data: { creditedAmount: { increment: value }, ...invoiceData } });
  const note = await tx.creditNote.create({
    data: { companyId, invoiceId: invoice.id, amount: value, reason, ncfNumber, kind, giftCardRefund, items: lines.map((l) => ({ itemId: l.id, quantity: l.quantity })) },
  });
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
router.put('/:id', authorize(...rolesFor('orders', 'invoices')), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { items: true }
    });
    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    const body = req.body;
    const manager = canManageInvoices(req.user);
    const updateData = {};
    // Total antes del cupón (con ITBIS). No sale de subtotal + taxAmount: con cupón esos ya van rebajados
    const grossTotal = Number(invoice.total) + Number(invoice.discountAmount || 0);

    if (body.notes !== undefined) updateData.notes = body.notes;
    if (giftCardPaid(invoice) && (body.amountPaid !== undefined || body.paidAmount !== undefined || body.discountAmount !== undefined)) {
      throw httpError(409, 'Gestiona el cobro con tarjeta de regalo desde el pedido o su anulación');
    }
    if (body.paymentMethod !== undefined && !giftCardPaid(invoice)) updateData.paymentMethod = body.paymentMethod;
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

    const payments = await paymentsUpdate(req, invoice, body);
    if (payments) updateData.payments = payments;

    // De las líneas solo se editan las notas de personalización: cantidades y precios no cambian tras crear el pedido
    // (moverían el stock y el ITBIS ya calculados)
    const ownItems = new Set(invoice.items.map((i) => i.id));
    const updated = await auditedChange(prisma, req, async (tx) => {
      if (Array.isArray(body.items)) {
        for (const item of body.items) {
          if (!item?.id || !ownItems.has(item.id)) continue;
          await tx.invoiceItem.update({ where: { id: item.id }, data: { customizationNotes: item.customizationNotes || null } });
        }
      }
      return tx.invoice.update({
        where: { id: invoice.id, updatedAt: invoice.updatedAt }, data: updateData,
        include: { branch: BRANCH_SELECT, items: { include: { product: { select: { id: true, name: true, code: true, sku: true, unit: true, allowFractions: true } } } } }
      });
    });

    res.json(updated);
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
    const { note, updated } = await auditedChange(prisma, req, async (tx) => {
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
router.post('/:id/bill', authorize(...rolesFor('orders')), async (req, res, next) => {
  try {
    const { ncfType, customerRnc } = req.body;
    
    const invoice = await prisma.invoice.findFirst({
      where: { id: req.params.id, companyId: req.companyId, ...scopeWhere(await branchScope(req)) },
      include: { branch: BRANCH_SELECT }
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Factura no encontrada' });
    }

    if (giftCardPaid(invoice) && !['E32', 'B02'].includes(ncfType)) {
      throw httpError(400, 'El canje de una tarjeta requiere un comprobante de consumo');
    }

    if (invoice.isBilled) {
      return res.status(400).json({ error: 'La factura ya está facturada' });
    }

    // Comprobante según la venta: exenta -> E44/B14; gobierno -> E45/B15. Sin tipo en una venta exenta cuenta como NoFiscal
    const customer = invoice.customerId
      ? await prisma.customer.findFirst({ where: { id: invoice.customerId, companyId: req.companyId }, select: { taxpayerType: true } })
      : null;
    const exemptApplied = !!invoice.exemptionNumber;
    const voucherCheck = ncfType || (exemptApplied ? 'NoFiscal' : null);
    if (voucherCheck) {
      const voucherProblem = voucherError(voucherCheck, { exemptApplied, taxpayerType: customer?.taxpayerType });
      if (voucherProblem) return res.status(400).json({ error: voucherProblem });
    }

    // Orden craft: el plazo cuenta desde que se factura, no desde el pedido
    const rebill = planBillingTerms(invoice, paymentTermsOf((await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } }))?.settings), todayRD());
    if (rebill) await auditedChange(prisma, req, (tx) => tx.invoice.update({ where: { id: invoice.id }, data: rebill }));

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
          error: `La DGII no recibió el e-CF${ecfResult.ecfDocument?.eNcf ? ' ' + ecfResult.ecfDocument.eNcf : ''}: ${result.error || ecfResult.ecfDocument?.dgiiMessage || 'sin respuesta'}. La venta queda pendiente de facturar y se puede reintentar.`,
          ecfResult,
        });
      }

      return res.json({ ...updatedInvoice, branch: invoice.branch, ecfResult });
    }

    // ── NCF Tradicional (B01, B02, B14, B15, NoFiscal) ──
    if (ncfType && !['B01', 'B02', 'B14', 'B15', 'NoFiscal'].includes(ncfType)) {
      return res.status(400).json({ error: 'Tipo de comprobante no válido.' });
    }
    const updatedInvoice = await auditedChange(prisma, req, async (tx) => {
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

    res.json(updatedInvoice);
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

    await auditedChange(prisma, req, async (tx) => {
      // Solo la primera anulación devuelve el inventario (dos clics no lo duplican)
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, companyId: req.companyId, status: { notIn: VOID_STATUSES } },
        data: { status: 'Anulado' }
      });
      if (count === 0) throw httpError(400, 'La factura ya está anulada.');
      await reverseGiftCardPayments(tx, invoice);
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

    const creditNote = await auditedChange(prisma, req, (tx) => createCreditNote(tx, { companyId: req.companyId, userId: req.user.id, invoice, voucher, reserved, value, reason, lines, full }));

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

    const debitNote = await auditedChange(prisma, req, async (tx) => {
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
    if (giftCardPaid(invoice)) throw httpError(409, 'Anula el pedido para devolver el saldo a la tarjeta de regalo');
    if (invoice._count.ecfDocuments > 0) {
      return res.status(400).json({ error: 'Esta factura tiene e-CF enviado a la DGII y no se puede eliminar: anúlala con una nota de crédito.' });
    }
    if (req.user.role !== 'admin' && invoice.isBilled) {
      return res.status(400).json({ error: 'Una factura emitida no se elimina: anúlala o haz una nota de crédito.' });
    }
    if (req.user.role !== 'admin' && !['Pendiente', 'Anulado'].includes(invoice.status)) {
      return res.status(400).json({ error: 'Solo se pueden eliminar pedidos en estado Pendiente o Anulado' });
    }

    await auditedChange(prisma, req, async (tx) => {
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
