import { auditedChange } from '../services/companyChange.js';
import { customFieldValuesSchema, customRecordPatch } from '../services/customFields.js';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import prisma from '../db.js';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { assertSameCompany } from '../services/ownership.js';
import { BASE_UNITS, quantityError, roundQty } from '../services/units.js';
import { savePackagings, assertBarcodeNotInPackagings } from '../services/packagings.js';
import { validateKit, kitAvailable } from '../services/kits.js';
import { resolveWarehouse, resolveWarehouseOrNull, addStock, takeStock, setTotal, lockTotal, stockIn } from '../services/warehouseStock.js';
import { hoyRD, isExpired, findOrCreateLot, tracksLotsError } from '../services/lots.js';
import { branchScope, isLimited } from '../services/branchScope.js';
import { branchStock } from '../services/branchStock.js';
import { saveCategoryPrices, DEFAULT_CUSTOMER_CATEGORIES } from '../services/categoryPrices.js';

const router = Router();

// Todos los endpoints requieren autenticación
router.use(authenticate);

// Helper para convertir string vacío a null o undefined
const emptyToNull = (val) => (val === '' || val === undefined) ? null : val;
const toNumber = (val) => {
  if (val === '' || val === null || val === undefined) return undefined;
  const num = Number(val);
  return isNaN(num) ? undefined : num;
};

const UNIT_CODES = BASE_UNITS.map((u) => u.code);
// Apps viejas mandan texto libre: un código desconocido pasa a 'unidad' en vez de dar 400
const toUnit = (val) => (val === undefined ? undefined : UNIT_CODES.includes(val) ? val : 'unidad');
const packagingSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string(),
  factor: z.coerce.number(),
  unitCode: z.coerce.number().int(),
  barcode: z.string().optional().nullable(),
  salePrice: z.preprocess(toNumber, z.number().min(0).optional().nullable())
});
// El precio llega crudo: lo valida validateCategoryPrices (vacío/negativo = error en español)
const categoryPriceSchema = z.object({
  category: z.string(),
  packagingId: z.string().optional().nullable(),
  minQuantity: z.coerce.number(),
  price: z.any()
});
const categoryPricesOrder = { orderBy: [{ category: 'asc' }, { packagingId: { sort: 'asc', nulls: 'first' } }, { minQuantity: 'asc' }] };
// Guarda los precios por categoría; las categorías salen de la empresa y los empaques son los activos ya guardados
async function saveProductCategoryPrices(tx, { companyId, productId, rows, allowFractions }) {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  const categories = company?.settings?.customerCategories;
  const packs = await tx.productPackaging.findMany({ where: { productId, status: 'active' }, select: { id: true } });
  await saveCategoryPrices(tx, {
    companyId, productId, rows, allowFractions,
    categories: Array.isArray(categories) ? categories : DEFAULT_CUSTOMER_CATEGORIES,
    packagingIds: new Set(packs.map((p) => p.id))
  });
}
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const LOTS_VIA_ADJUST = 'Este producto controla lotes; usa Ajustar stock o la recepción de compra';
// Existencia en filas con lote (vencidas incluidas): apagar tracksLots exige que sea 0
const lotStockOf = (tx, productId) => tx.warehouseStock.count({ where: { productId, lotId: { not: null }, quantity: { gt: 0 } } });

// Valida la receta y la guarda (reemplaza la anterior). existing = null al crear.
async function saveKit(tx, { companyId, kitId, components, existing, data, packagings }) {
  const ids = (components || []).map((c) => c.componentId);
  const found = await tx.product.findMany({
    where: { id: { in: ids }, companyId },
    select: { id: true, name: true, isKit: true, status: true, allowFractions: true, _count: { select: { variants: true } } }
  });
  const productsById = Object.fromEntries(found.map((p) => [p.id, { ...p, hasVariants: p._count.variants > 0 }]));
  const [variants, activePacks, elsewhere] = existing ? await Promise.all([
    tx.productVariant.count({ where: { productId: kitId } }),
    tx.productPackaging.count({ where: { productId: kitId, status: 'active' } }),
    tx.productComponent.count({ where: { componentId: kitId } })
  ]) : [0, 0, 0];
  const error = validateKit({
    kit: {
      // La existencia 0 solo se exige al crear o convertir; un kit con historial puede traer existencia sin usar
      stock: existing?.isKit ? 0 : (data.stock ?? existing?.stock ?? 0),
      hasVariants: variants > 0,
      hasPackagings: packagings ? packagings.length > 0 : activePacks > 0,
      isComponentElsewhere: elsewhere > 0
    },
    components, productsById, kitId, isService: !!(data.isService ?? existing?.isService)
  });
  if (error) throw bad(error);
  await tx.productComponent.deleteMany({ where: { kitId } });
  await tx.productComponent.createMany({ data: (components || []).map((c) => ({ kitId, componentId: c.componentId, quantity: c.quantity })) });
}

// Un limitado pasa la existencia por Ajustar stock (por almacén), nunca por el PUT
const STOCK_VIA_ADJUST = 'Usa Ajustar stock para cambiar la existencia';
// previousStock/newStock del historial son totales de la empresa: un limitado no los recibe
const logsFor = (req, logs) => (isLimited(req.user) ? logs.map(({ previousStock, newStock, ...l }) => l) : logs);

// Almacenes normales de la sucursal que ve la petición (usuario de sucursal, o ?branchId=); null = existencia de toda la empresa
async function branchWarehouseIds(req) {
  const scope = await branchScope(req);
  if (!scope) return null;
  const ws = await prisma.warehouse.findMany({ where: { companyId: req.companyId, branchId: scope, type: 'normal' }, select: { id: true } });
  return ws.map((w) => w.id);
}

// Reemplaza stock (producto y variantes) por la suma de los almacenes de la sucursal; una sola consulta
async function withBranchStock(products, whIds) {
  if (!whIds) return products;
  const rows = await prisma.warehouseStock.findMany({
    where: { warehouseId: { in: whIds }, productId: { in: products.map((p) => p.id) } },
    select: { warehouseId: true, productId: true, variantId: true, quantity: true }
  });
  const sums = branchStock(rows, whIds);
  return products.map((p) => {
    const variants = p.variants?.map((v) => ({ ...v, stock: sums.get(`${p.id}:${v.id}`) ?? 0 }));
    // products.stock = solo las filas sin variante (igual que el disparador)
    const stock = sums.get(`${p.id}:`) ?? 0;
    return { ...p, stock, ...(variants && { variants }) };
  });
}

// Agrega components (con nombre) y available a los kits; una sola consulta para toda la lista
export async function attachKits(products, warehouseId = null, whIds = null) {
  const kitIds = products.filter((p) => p.isKit).map((p) => p.id);
  if (!kitIds.length) return products;
  const rows = await prisma.productComponent.findMany({
    where: { kitId: { in: kitIds } },
    select: { kitId: true, componentId: true, quantity: true, component: { select: { name: true, stock: true, status: true } } }
  });
  // Disponible para vender: sin lotes vencidos y sumando las filas de cada lote
  const compKeys = [...new Set(rows.map((r) => r.componentId))].map((productId) => ({ productId, variantId: null }));
  const whQty = warehouseId ? await stockIn(prisma, warehouseId, compKeys, { saleable: true, today: hoyRD() }) : new Map();
  // Con vista de sucursal, la existencia de cada componente es la de sus almacenes
  const bRows = whIds
    ? await prisma.warehouseStock.findMany({ where: { warehouseId: { in: whIds }, variantId: null, productId: { in: [...new Set(rows.map((r) => r.componentId))] } }, select: { warehouseId: true, productId: true, variantId: true, quantity: true } })
    : [];
  const bQty = branchStock(bRows, whIds || []);
  return products.map((p) => {
    if (!p.isKit) return p;
    const mine = rows.filter((r) => r.kitId === p.id);
    const components = mine.map((r) => ({ componentId: r.componentId, quantity: Number(r.quantity), name: r.component.name }));
    const stockById = Object.fromEntries(mine.map((r) => [r.componentId, r.component.status === 'active' ? (whIds ? (bQty.get(`${r.componentId}:`) ?? 0) : Number(r.component.stock)) : 0]));
    const whById = Object.fromEntries(mine.map((r) => [r.componentId, r.component.status === 'active' ? (whQty.get(`${r.componentId}:`) ?? 0) : 0]));
    // Un servicio no tiene existencia: siempre se puede vender
    if (p.isService) return { ...p, components, available: null, ...(warehouseId ? { warehouseAvailable: null } : {}) };
    return { ...p, components, available: kitAvailable(components, stockById), ...(warehouseId ? { warehouseAvailable: kitAvailable(components, whById) } : {}) };
  });
}

const activePackagings = { where: { status: 'active' }, orderBy: { factor: 'asc' } };
const productInclude = {
  category: { select: { id: true, name: true } },
  supplier: { select: { id: true, name: true } },
  packagings: activePackagings,
  categoryPrices: categoryPricesOrder
};

// Un producto sin fracciones solo maneja cantidades enteras
const assertWholeQuantities = (allowFractions, data) => {
  if (allowFractions) return;
  if (['stock', 'minStock', 'maxStock'].some((k) => data[k] != null && !Number.isInteger(data[k]))) {
    throw Object.assign(new Error('Este producto se vende solo en cantidades enteras.'), { status: 400 });
  }
};

// Schema base de validación (flexible para aceptar datos del frontend)
const productSchemaBase = z.object({
  customFields: customFieldValuesSchema,
  name: z.string().min(1, 'Nombre requerido'),
  description: z.preprocess(emptyToNull, z.string().optional().nullable()),
  code: z.preprocess(emptyToNull, z.string().optional().nullable()),
  barcode: z.preprocess(emptyToNull, z.string().optional().nullable()),
  sku: z.preprocess(emptyToNull, z.string().optional().nullable()),
  categoryId: z.preprocess(emptyToNull, z.string().uuid().optional().nullable()),
  supplierId: z.preprocess(emptyToNull, z.string().uuid().optional().nullable()),
  // Aceptar ambos nombres de campo (frontend usa purchasePrice, DB usa costPrice)
  costPrice: z.preprocess(toNumber, z.number().min(0).optional()),
  purchasePrice: z.preprocess(toNumber, z.number().min(0).optional()),
  salePrice: z.preprocess(toNumber, z.number().min(0).default(0)),
  wholesalePrice: z.preprocess(toNumber, z.number().min(0).optional().nullable()),
  stock: z.preprocess(toNumber, z.number().default(0)),
  // Aceptar ambos nombres (frontend usa stockThreshold, DB usa minStock)
  minStock: z.preprocess(toNumber, z.number().optional()),
  stockThreshold: z.preprocess(toNumber, z.number().optional()),
  maxStock: z.preprocess(toNumber, z.number().optional().nullable()),
  unit: z.preprocess(toUnit, z.enum(UNIT_CODES).default('unidad')),
  allowFractions: z.preprocess((v) => (v === undefined ? undefined : v === true || v === 'true'), z.boolean().default(false)),
  packagings: z.array(packagingSchema).optional(),
  isKit: z.boolean().optional(),
  isService: z.boolean().optional(),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  tracksLots: z.boolean().optional(),
  // Existencia inicial de un producto con lotes (al crear)
  initialLot: z.object({ code: z.any(), expiresAt: z.any() }).optional().nullable(),
  components: z.array(z.object({ componentId: z.string().uuid(), quantity: z.coerce.number() })).optional(),
  categoryPrices: z.array(categoryPriceSchema).optional(),
  taxRate: z.preprocess(value => value === '' || value == null ? undefined : value, z.coerce.number().min(0).max(100).optional()),
  taxStatus: z.string().optional(), // compatibilidad con clientes e importaciones anteriores
  isTaxable: z.union([z.boolean(), z.enum(['true', 'false']).transform(value => value === 'true')]).optional(),
  iscIncluded: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
  imageUrl: z.preprocess(emptyToNull, z.string().optional().nullable())
});

// Helper para transformar campos del frontend al modelo
// create=true solo al crear: en un PUT parcial no se inventan costo ni mínimo (borrarían el costo promedio).
// Un kit (o un producto que se vuelve kit) no acepta `stock` del cuerpo: la regla de existencia 0 se valida con la guardada.
// Un producto normal no guarda duración.
export const dropDurationUnlessService = (existing, data) =>
  (data.isService ?? existing?.isService) || !('durationMinutes' in data) ? data : { ...data, durationMinutes: null };

// Reglas de un servicio al crear (existing = null) o editar; devuelve el mensaje de error o null.
export const serviceError = (existing, data, packagings) => {
  if (existing?.isService && (data.isService === false || data.isKit === false)) return 'Un servicio no se puede convertir en producto';
  if (!(data.isService ?? existing?.isService)) return null;
  if (('durationMinutes' in data ? data.durationMinutes : existing?.durationMinutes) == null) return 'Indica la duración del servicio (5 a 600 minutos)';
  if (data.allowFractions === true || (existing?.allowFractions && data.allowFractions !== false)) return 'Un kit se vende por unidades enteras.';
  if (data.tracksLots ?? existing?.tracksLots) return 'Un kit no puede controlar lotes';
  if (packagings?.length) return 'Un kit no puede tener empaques.';
  return null;
};

export const dropStockForKit = (existing, data) => {
  if (!(existing?.isKit || data.isKit === true)) return data;
  const { stock, ...rest } = data;
  return rest;
};

function productItbis({ taxRate, taxStatus, isTaxable }, create) {
  const status = taxStatus?.trim().toLowerCase();
  if (status) {
    if (status.startsWith('exent')) taxRate = 0;
    else if (status === 'gravado') taxRate = 18;
    else {
      const match = /^(?:gravado\s*\(|itbis\s*)?(0|16|18)\s*%?\)?$/.exec(status);
      taxRate = match ? Number(match[1]) : NaN;
    }
  } else if (isTaxable === false) taxRate = 0;
  else if (create && taxRate == null) taxRate = 18;
  if (taxRate == null) return {};
  if (![0, 16, 18].includes(taxRate)) {
    throw Object.assign(new Error('Impuesto inválido: indica ITBIS 18%, ITBIS 16% o Exento.'), { status: 400 });
  }
  return { taxRate, isTaxable: taxRate > 0 };
}

export const transformProductData = (data, create = false) => {
  const result = { ...data };
  
  // costPrice: usar purchasePrice si costPrice no está definido
  if (result.costPrice === undefined && result.purchasePrice !== undefined) {
    result.costPrice = result.purchasePrice;
  }
  if (create) result.costPrice = result.costPrice ?? 0;
  delete result.purchasePrice;
  
  // minStock: usar stockThreshold si minStock no está definido
  if (result.minStock === undefined && result.stockThreshold !== undefined) {
    result.minStock = result.stockThreshold;
  }
  if (create) result.minStock = result.minStock ?? 0;
  delete result.stockThreshold;
  
  const itbis = productItbis(result, create);
  delete result.taxStatus;
  return { ...result, ...itbis };
};

// Schema completo para crear productos
const productSchema = productSchemaBase.transform((d) => transformProductData(d, true));

// Schema parcial para actualizar productos (partial ANTES de transform)
const updateProductSchema = productSchemaBase.partial().transform((data) => transformProductData(data));

// Helper para mapear campos del modelo a lo que espera el frontend
const mapProductForFrontend = (product) => {
  if (!product) return product;
  return {
    ...product,
    // Agregar aliases que el frontend espera
    purchasePrice: product.costPrice,
    stockThreshold: product.minStock,
    taxStatus: product.isTaxable ? 'Gravado (' + Number(product.taxRate) + '%)' : 'Exento (0%)',
  };
};

/**
 * GET /api/products
 * Listar todos los productos de la empresa
 */
router.get('/', async (req, res, next) => {
  try {
    const { status, category, search, page = 1, limit } = req.query;
    // Sin ?limit se devuelve la lista completa: las pantallas (caja, reportes, 607) necesitan todos los registros
    const take = limit ? parseInt(limit) : undefined;
    
    const where = { companyId: req.companyId };
    
    if (status) where.status = status;
    if (category) where.categoryId = category;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { barcode: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } }
      ];
    }

    // Sucursal sin almacén activo: warehouseStock 0 en vez de fallar
    const warehouse = await resolveWarehouseOrNull(prisma, { companyId: req.companyId, user: req.user, requestedId: req.query.warehouseId });
    const whIds = await branchWarehouseIds(req);
    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true } },
          supplier: { select: { id: true, name: true } },
          variants: true,
          packagings: activePackagings,
          categoryPrices: categoryPricesOrder
        },
        orderBy: { name: 'asc' },
        skip: take ? (parseInt(page) - 1) * take : undefined,
        take
      }),
      prisma.product.count({ where })
    ]);

    // Disponible para vender: sin lotes vencidos, sumando las filas de cada lote
    const keys = products.flatMap((p) => [{ productId: p.id, variantId: null }, ...p.variants.map((v) => ({ productId: p.id, variantId: v.id }))]);
    const qty = warehouse ? await stockIn(prisma, warehouse.id, keys, { saleable: true, today: hoyRD() }) : new Map();
    const withWarehouse = (await withBranchStock(await attachKits(products, warehouse?.id ?? null, whIds), whIds)).map((p) => ({
      ...p,
      warehouseStock: qty.get(`${p.id}:`) ?? 0,
      variants: p.variants.map((v) => ({ ...v, warehouseStock: qty.get(`${p.id}:${v.id}`) ?? 0 }))
    }));
    res.json({
      data: withWarehouse.map(mapProductForFrontend),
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
 * GET /api/products/:id
 * Obtener un producto por ID
 */
router.get('/:id', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: {
        id: req.params.id,
        companyId: req.companyId
      },
      include: {
        category: true,
        supplier: true,
        variants: true,
        packagings: activePackagings,
        categoryPrices: categoryPricesOrder,
        inventoryLogs: {
          orderBy: { createdAt: 'desc' },
          take: 50
        }
      }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const whIds = await branchWarehouseIds(req);
    const [warehouse, stockRows] = await Promise.all([
      resolveWarehouseOrNull(prisma, { companyId: req.companyId, user: req.user, requestedId: req.query.warehouseId }),
      prisma.warehouseStock.findMany({
        where: { productId: product.id },
        select: { variantId: true, quantity: true, lotId: true, lot: { select: { code: true, expiresAt: true } }, warehouse: { select: { id: true, name: true, type: true } } }
      })
    ]);
    // Una fila por almacén y variante (suma de sus lotes), con el desglose por lote
    const today = hoyRD();
    const grouped = new Map();
    for (const r of stockRows) {
      const k = `${r.warehouse.id}:${r.variantId || ''}`;
      const g = grouped.get(k) ?? { warehouseId: r.warehouse.id, warehouseName: r.warehouse.name, type: r.warehouse.type, variantId: r.variantId, quantity: 0, lots: [] };
      g.quantity = roundQty(g.quantity + Number(r.quantity));
      if (r.lotId && Number(r.quantity) !== 0) g.lots.push({ lotId: r.lotId, code: r.lot.code, expiresAt: r.lot.expiresAt, quantity: Number(r.quantity), expired: isExpired(r.lot, today) });
      grouped.set(k, g);
    }
    // Solo almacenes normales, y el de tránsito si tiene algo
    const stockByWarehouse = [...grouped.values()]
      .filter((g) => whIds ? whIds.includes(g.warehouseId) : (g.type === 'normal' || g.quantity !== 0))
      .map(({ type, ...g }) => g);
    const [shown] = await withBranchStock(await attachKits([product], warehouse?.id ?? null, whIds), whIds);
    res.json({ ...mapProductForFrontend(shown), inventoryLogs: logsFor(req, shown.inventoryLogs), stockByWarehouse });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/products
 * Crear nuevo producto
 */
router.post('/', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    let { packagings, categoryPrices, components, initialLot, customFields, ...data } = productSchema.parse(req.body);
    await assertSameCompany(prisma, req.companyId, data);
    const svcError = serviceError(null, data, packagings);
    if (svcError) throw bad(svcError);
    data = dropDurationUnlessService(null, data);
    if (data.isService) Object.assign(data, { isKit: true, stock: 0 });
    const lotsError = tracksLotsError({ isKit: data.isKit, was: false, next: data.tracksLots, lotStock: 0 });
    if (lotsError) throw bad(lotsError);
    if (data.tracksLots && data.stock > 0 && !initialLot) throw bad('Indica el lote y el vencimiento de la existencia inicial');
    if (data.isKit && data.allowFractions) throw bad('Un kit se vende por unidades enteras.');
    assertWholeQuantities(data.allowFractions, data);
    const product = await auditedChange(prisma, req, async (tx) => {
      // Los disparadores no dejan escribir existencia directo: se crea en 0 y la inicial entra al almacén de trabajo
      const custom = await customRecordPatch(tx, { companyId: req.companyId, entity: 'products', changes: customFields });
      const created = await tx.product.create({
        data: {
          ...data,
          ...custom,
          stock: 0,
          companyId: req.companyId
        }
      });

      // Registrar en inventario si hay stock inicial
      if (data.stock > 0) {
        const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });
        const lot = data.tracksLots ? await findOrCreateLot(tx, { companyId: req.companyId, productId: created.id, code: initialLot.code, expiresAt: initialLot.expiresAt }) : null;
        await addStock(tx, { warehouseId: warehouse.id, productId: created.id, lotId: lot?.id ?? null, quantity: data.stock });
        await tx.inventoryLog.create({
          data: {
            productId: created.id,
            userId: req.user.id,
            type: 'entrada',
            quantity: data.stock,
            previousStock: 0,
            newStock: data.stock,
            reason: lot ? `Stock inicial (lote ${lot.code})` : 'Stock inicial',
            ...(lot && { referenceType: 'lot', referenceId: lot.id })
          }
        });
      }

      if (data.isKit) await saveKit(tx, { companyId: req.companyId, kitId: created.id, components, existing: null, data, packagings });
      if (packagings) await savePackagings(tx, { companyId: req.companyId, productId: created.id, packagings, productBarcode: data.barcode, allowFractions: data.allowFractions });
      if (categoryPrices) await saveProductCategoryPrices(tx, { companyId: req.companyId, productId: created.id, rows: categoryPrices, allowFractions: data.allowFractions });
      await assertBarcodeNotInPackagings(tx, req.companyId, data.barcode);
      return tx.product.findUnique({ where: { id: created.id }, include: productInclude });
    });

    res.status(201).json(mapProductForFrontend((await attachKits([product]))[0]));
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/products/:id
 * Actualizar producto
 */
router.put('/:id', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    let { packagings, categoryPrices, components, initialLot: _ignored, customFields, ...data } = updateProductSchema.parse(req.body);
    if (data.stock !== undefined && isLimited(req.user)) throw bad(STOCK_VIA_ADJUST);
    await assertSameCompany(prisma, req.companyId, data);
    // Verificar que existe y pertenece a la empresa
    const existing = await prisma.product.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const svcError = serviceError(existing, data, packagings);
    if (svcError) throw bad(svcError);
    data = dropDurationUnlessService(existing, data);
    if (data.isService) Object.assign(data, { isKit: true, stock: 0 });
    // shortcut: un kit no vuelve a ser producto normal (habría que revisar las ventas con foto de receta)
    if (existing.isKit && data.isKit === false) throw bad('Un kit no se puede convertir en producto normal');
    if (existing.isKit && packagings?.length) throw bad('Un kit no puede tener empaques.');
    // La existencia de un kit con historial no se toca (dropStockForKit la descarta) y no lo traba
    if ((existing.isKit && data.allowFractions === true) || (!existing.isKit && data.isKit === true && (data.allowFractions ?? existing.allowFractions))) throw bad('Un kit se vende por unidades enteras.');
    if (!existing.isKit && data.isKit === true) {
      const pending = await prisma.purchaseOrderItem.count({ where: { productId: existing.id, purchaseOrder: { status: { in: ['enviada', 'parcial'] } } } });
      if (pending > 0) throw bad('Este producto tiene órdenes de compra pendientes de recibir; recíbelas o cancélalas antes de convertirlo en kit.');
    }
    // Kit (o que se vuelva kit) no controla lotes; apagar tracksLots solo sin existencia en lotes; encenderlo deja lo que hay como "Sin lote"
    const nextTracks = data.tracksLots ?? existing.tracksLots;
    const lotsError = tracksLotsError({ isKit: existing.isKit || data.isKit === true, was: existing.tracksLots, next: nextTracks, lotStock: existing.tracksLots && !nextTracks ? await lotStockOf(prisma, existing.id) : 0 });
    if (lotsError) throw bad(lotsError);
    if (nextTracks && data.stock !== undefined && !(existing.isKit || data.isKit === true)) throw bad(LOTS_VIA_ADJUST);
    data = dropStockForKit(existing, data);
    assertWholeQuantities(data.allowFractions ?? existing.allowFractions, data);
    // Un producto normal sin isKit no toca sus componentes; un kit sin components conserva su receta
    const saveRecipe = data.isKit === true && (!existing.isKit || components !== undefined);
    const product = await auditedChange(prisma, req, async (tx) => {
      // Si cambia el stock, registrar el movimiento contra la existencia vigente (bloqueada), no la leída antes
      if (data.stock !== undefined) {
        const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });
        // Fila del almacén y luego el producto, como una venta: el orden inverso se trababa con ella
        const current = await lockTotal(tx, { warehouseId: warehouse.id, productId: existing.id });
        if (data.stock !== current) {
          await setTotal(tx, { warehouseId: warehouse.id, productId: existing.id, current, target: data.stock });
          await tx.inventoryLog.create({
            data: {
              productId: existing.id,
              userId: req.user.id,
              type: data.stock > current ? 'entrada' : 'salida',
              quantity: roundQty(Math.abs(data.stock - current)),
              previousStock: current,
              newStock: data.stock,
              reason: 'Ajuste manual de inventario'
            }
          });
        }
      }

      const { stock: _moved, ...columns } = data; // la existencia ya se movió por almacén
      const custom = await customRecordPatch(tx, { companyId: req.companyId, entity: 'products', id: existing.id, changes: customFields });
      await tx.product.update({ where: { id: req.params.id }, data: { ...columns, ...custom } });
      if (saveRecipe) await saveKit(tx, { companyId: req.companyId, kitId: existing.id, components, existing, data, packagings });
      // Sin `packagings` en el cuerpo no se tocan los empaques existentes
      if (packagings) await savePackagings(tx, { companyId: req.companyId, productId: existing.id, packagings, productBarcode: data.barcode, allowFractions: data.allowFractions ?? existing.allowFractions });
      // Ídem `categoryPrices`: sin la llave (apps viejas) no se tocan
      if (categoryPrices) await saveProductCategoryPrices(tx, { companyId: req.companyId, productId: existing.id, rows: categoryPrices, allowFractions: data.allowFractions ?? existing.allowFractions });
      await assertBarcodeNotInPackagings(tx, req.companyId, data.barcode);
      return tx.product.findUnique({ where: { id: existing.id }, include: productInclude });
    });

    res.json(mapProductForFrontend((await attachKits([product]))[0]));
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/products/:id
 * Eliminar producto
 */
router.delete('/:id', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const existing = await prisma.product.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const usedBy = await prisma.productComponent.findFirst({ where: { componentId: req.params.id }, select: { kit: { select: { name: true } } } });
    if (usedBy) return res.status(400).json({ error: `Este producto es componente del kit «${usedBy.kit.name}»; quítalo del kit primero.` });
    await auditedChange(prisma, req, (tx) => tx.product.delete({ where: { id: req.params.id } }));
    
    res.json({ message: 'Producto eliminado' });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/products/:id/stock
 * Ajustar stock de un producto
 */
router.patch('/:id/stock', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    const { quantity, type, reason, lot, lotId, variantId = null } = req.body;

    // Validar que quantity sea un número positivo y type sea válido
    const qty = Number(quantity);
    if (!qty || qty <= 0 || !type || !['entrada', 'salida'].includes(type)) {
      return res.status(400).json({ error: 'quantity (número positivo) y type (entrada/salida) son requeridos' });
    }

    const product = await prisma.product.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    if (product.isService) return res.status(400).json({ error: 'Un servicio no lleva existencia' });
    if (product.isKit) return res.status(400).json({ error: 'Un kit no lleva existencia propia; ajusta sus componentes' });
    const qtyError = quantityError({ quantity: qty, allowFractions: product.allowFractions, hasPackaging: false });
    if (qtyError) return res.status(400).json({ error: qtyError });
    if (variantId !== null && (typeof variantId !== 'string' || !(await prisma.productVariant.count({ where: { id: variantId, productId: product.id } })))) {
      return res.status(400).json({ error: 'Variante no válida' });
    }

    const updatedProduct = await prisma.$transaction(async (tx) => {
      const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });
      const move = { warehouseId: warehouse.id, productId: product.id, variantId, quantity: qty };
      // Producto con lotes: la entrada nombra el lote ({ code, expiresAt } o lotId); la salida puede elegirlo (aun vencido) o se reparte
      let parts = null;
      if (product.tracksLots) {
        let chosen = null;
        if (lotId != null || type === 'entrada') {
          chosen = lotId != null
            ? await tx.lot.findFirst({ where: { id: String(lotId), productId: product.id, companyId: req.companyId, variantId } })
            : (lot?.code && lot?.expiresAt ? await findOrCreateLot(tx, { companyId: req.companyId, productId: product.id, variantId, code: lot.code, expiresAt: lot.expiresAt }) : null);
          if (!chosen) throw bad(lotId != null ? 'Lote no encontrado' : 'Indica el lote y su vencimiento de la entrada');
        }
        parts = type === 'salida' ? await takeStock(tx, { ...move, lotId: chosen?.id }) : [{ lotId: chosen.id, quantity: qty }];
        if (type === 'entrada') await addStock(tx, { ...move, lotId: chosen.id });
      } else if (type === 'salida') await takeStock(tx, move);
      else await addStock(tx, move);
      const updated = await tx.product.findUnique({ where: { id: product.id } });
      // Con variante, el historial lleva la existencia de la propia variante
      const total = variantId ? Number((await tx.productVariant.findUnique({ where: { id: variantId }, select: { stock: true } })).stock) : Number(updated.stock);
      if (!parts) {
        await tx.inventoryLog.create({
          data: {
            productId: product.id,
            userId: req.user.id,
            type,
            quantity: qty,
            previousStock: roundQty(type === 'entrada' ? total - qty : total + qty),
            newStock: roundQty(total),
            reason
          }
        });
        return updated;
      }
      // Un registro por lote que se movió
      const codes = new Map((await tx.lot.findMany({ where: { id: { in: parts.map((p) => p.lotId).filter(Boolean) } }, select: { id: true, code: true } })).map((l) => [l.id, l.code]));
      let running = roundQty(type === 'entrada' ? total - qty : total + qty);
      for (const p of parts) {
        const next = roundQty(type === 'entrada' ? running + p.quantity : running - p.quantity);
        await tx.inventoryLog.create({
          data: {
            productId: product.id, userId: req.user.id, type, quantity: p.quantity, previousStock: running, newStock: next,
            reason: [reason, p.lotId ? `lote ${codes.get(p.lotId)}` : 'sin lote'].filter(Boolean).join(' · '),
            ...(p.lotId && { referenceType: 'lot', referenceId: p.lotId })
          }
        });
        running = next;
      }
      return updated;
    });

    // La existencia que se devuelve es la de la sucursal que ve la petición (la de la empresa si ve todo)
    res.json((await withBranchStock([updatedProduct], await branchWarehouseIds(req)))[0]);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/products/:id/inventory-logs
 * Historial de inventario de un producto
 */
router.get('/:id/inventory-logs', async (req, res, next) => {
  try {
    const logs = await prisma.inventoryLog.findMany({
      where: { productId: req.params.id },
      include: {
        user: { select: { firstName: true, lastName: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 100
    });

    res.json(logsFor(req, logs));
  } catch (error) {
    next(error);
  }
});

// Schema para bulk import
const bulkProductSchema = z.object({
  name: z.string().min(1, 'Nombre requerido'),
  description: z.string().optional().default(''),
  code: z.string().optional().default(''),
  barcode: z.string().optional().default(''),
  sku: z.string().optional().default(''),
  categoryId: z.string().uuid().optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  purchasePrice: z.number().min(0).optional().default(0),
  costPrice: z.number().min(0).optional().default(0),
  salePrice: z.number().min(0).default(0),
  stock: z.number().int().default(0),
  stockThreshold: z.number().int().optional().default(5),
  minStock: z.number().int().optional().default(0),
  taxStatus: z.string().optional(),
  taxRate: z.number().min(0).max(100).optional(),
  isTaxable: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).default('active')
});

/**
 * POST /api/products/bulk-import
 * Importar múltiples productos desde Excel
 */
router.post('/bulk-import', authorize(...rolesFor('import-products')), async (req, res, next) => {
  try {
    const { products: productsData } = req.body;
    
    if (!Array.isArray(productsData) || productsData.length === 0) {
      return res.status(400).json({ error: 'Se requiere un array de productos' });
    }

    if (productsData.length > 1000) {
      return res.status(400).json({ error: 'Máximo 1000 productos por importación' });
    }

    // Obtener productos existentes para validar unicidad
    const existingProducts = await prisma.product.findMany({
      where: { companyId: req.companyId },
      select: { barcode: true, code: true, sku: true }
    });

    const existingBarcodes = new Set(existingProducts.map(p => p.barcode).filter(Boolean));
    const existingCodes = new Set(existingProducts.map(p => p.code).filter(Boolean));
    const existingSkus = new Set(existingProducts.map(p => p.sku).filter(Boolean));

    // Función para generar EAN-13 único
    const generateEAN13 = () => {
      const prefix = '200'; // Prefijo interno
      let code;
      do {
        const random = Math.floor(Math.random() * 1000000000).toString().padStart(9, '0');
        const base = prefix + random;
        // Calcular dígito de control
        let sum = 0;
        for (let i = 0; i < 12; i++) {
          sum += parseInt(base[i]) * (i % 2 === 0 ? 1 : 3);
        }
        const checkDigit = (10 - (sum % 10)) % 10;
        code = base + checkDigit;
      } while (existingBarcodes.has(code));
      return code;
    };

    // Función para generar SKU único
    const generateSKU = (name) => {
      const prefix = (name || 'PRD').substring(0, 3).toUpperCase();
      let sku;
      let counter = 1;
      do {
        const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
        sku = `${prefix}-${random}-${counter}`;
        counter++;
      } while (existingSkus.has(sku));
      return sku;
    };

    const errors = [];
    const validProducts = [];

    for (let i = 0; i < productsData.length; i++) {
      const row = productsData[i];
      
      try {
        // Validar y normalizar
        const validated = bulkProductSchema.parse({
          ...row,
          costPrice: row.costPrice || row.purchasePrice || 0,
          salePrice: row.salePrice || 0,
          stock: row.stock || 0,
          minStock: row.minStock || row.stockThreshold || 5
        });

        // Generar o validar barcode
        let barcode = (validated.barcode || validated.code || '').toString().trim();
        if (!barcode || barcode.length !== 13 || existingBarcodes.has(barcode)) {
          barcode = generateEAN13();
        }
        existingBarcodes.add(barcode);

        // Generar o validar SKU
        let sku = (validated.sku || '').toString().trim();
        if (!sku || existingSkus.has(sku)) {
          sku = generateSKU(validated.name);
        }
        existingSkus.add(sku);

        validProducts.push({
          name: validated.name,
          description: validated.description || '',
          code: barcode,
          barcode: barcode,
          sku: sku,
          categoryId: validated.categoryId || null,
          supplierId: validated.supplierId || null,
          costPrice: validated.costPrice,
          salePrice: validated.salePrice,
          stock: 0,
          initialStock: validated.stock,
          minStock: validated.minStock,
          ...productItbis(validated, true),
          status: 'active',
          companyId: req.companyId
        });
      } catch (err) {
        errors.push({ row: i + 1, error: err.message || 'Error de validación' });
      }
    }

    // Categorías y proveedores del archivo: cada uno se revisa una sola vez
    for (const categoryId of new Set(validProducts.map((v) => v.categoryId).filter(Boolean))) await assertSameCompany(prisma, req.companyId, { categoryId });
    for (const supplierId of new Set(validProducts.map((v) => v.supplierId).filter(Boolean))) await assertSameCompany(prisma, req.companyId, { supplierId });

    // Insertar productos en lotes
    let imported = 0;
    const BATCH_SIZE = 100;
    const warehouse = await resolveWarehouse(prisma, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });

    for (let i = 0; i < validProducts.length; i += BATCH_SIZE) {
      // Con id propio se sabe cuáles se crearon (skipDuplicates omite los repetidos): solo a esos entra la existencia inicial
      const batch = validProducts.slice(i, i + BATCH_SIZE).map((p) => ({ ...p, id: randomUUID() }));
      await auditedChange(prisma, req, async (tx) => {
        await tx.product.createMany({ data: batch.map(({ initialStock, ...p }) => p), skipDuplicates: true });
        const made = new Set((await tx.product.findMany({ where: { id: { in: batch.map((b) => b.id) } }, select: { id: true } })).map((p) => p.id));
        for (const b of batch) if (made.has(b.id) && b.initialStock > 0) await addStock(tx, { warehouseId: warehouse.id, productId: b.id, quantity: b.initialStock });
      }, { timeout: 60000 });
      imported += batch.length;
    }

    res.json({
      imported,
      errors,
      total: productsData.length
    });
  } catch (error) {
    next(error);
  }
});

// =============================================
// VARIANTES DE PRODUCTOS
// =============================================

const variantSchema = z.object({
  name: z.string().min(1, 'Nombre requerido'),
  sku: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  purchasePrice: z.preprocess(toNumber, z.number().min(0).default(0)),
  salePrice: z.preprocess(toNumber, z.number().min(0).default(0)),
  priceAdjustment: z.preprocess(toNumber, z.number().default(0)),
  stock: z.preprocess(toNumber, z.number().int().default(0)),
  attributes: z.record(z.any()).optional().default({})
});

/**
 * GET /api/products/:id/variants
 * Listar variantes de un producto
 */
router.get('/:id/variants', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const variants = await prisma.productVariant.findMany({
      where: { productId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });

    const [shown] = await withBranchStock([{ id: product.id, variants }], await branchWarehouseIds(req));
    res.json({ data: shown.variants });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/products/:id/variants
 * Crear variante de producto
 */
router.post('/:id/variants', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, companyId: req.companyId }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    if (product.isKit) return res.status(400).json({ error: 'Un kit no puede tener variantes.' });
    if (await prisma.productComponent.count({ where: { componentId: product.id } }) > 0) return res.status(400).json({ error: `«${product.name}» es componente de un kit y no puede tener variantes.` });
    const data = variantSchema.parse(req.body);
    if (product.tracksLots && data.stock > 0) throw bad(LOTS_VIA_ADJUST);
    await assertBarcodeNotInPackagings(prisma, req.companyId, data.barcode);

    const variant = await prisma.$transaction(async (tx) => {
      const created = await tx.productVariant.create({ data: { ...data, stock: 0, productId: req.params.id } });
      if (data.stock > 0) {
        const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });
        await addStock(tx, { warehouseId: warehouse.id, productId: product.id, variantId: created.id, quantity: data.stock });
      }
      return tx.productVariant.findUnique({ where: { id: created.id } });
    });

    res.status(201).json(variant);
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/products/:productId/variants/:variantId
 * Actualizar variante
 */
router.put('/:productId/variants/:variantId', authorize(...rolesFor('products')), async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: { id: req.params.productId, companyId: req.companyId }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const existing = await prisma.productVariant.findFirst({
      where: { id: req.params.variantId, productId: req.params.productId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Variante no encontrada' });
    }

    const data = variantSchema.partial().parse(req.body);
    if (data.stock !== undefined && isLimited(req.user)) throw bad(STOCK_VIA_ADJUST);
    if (data.stock !== undefined && product.tracksLots) throw bad(LOTS_VIA_ADJUST);
    await assertBarcodeNotInPackagings(prisma, req.companyId, data.barcode);

    const { stock, ...columns } = data;
    const variant = await prisma.$transaction(async (tx) => {
      if (stock !== undefined) {
        const warehouse = await resolveWarehouse(tx, { companyId: req.companyId, user: req.user, requestedId: req.body.warehouseId });
        // Fila del almacén y luego la variante, como una venta: el orden inverso se trababa con ella
        const current = await lockTotal(tx, { warehouseId: warehouse.id, productId: product.id, variantId: existing.id });
        if (stock !== current) {
          await setTotal(tx, { warehouseId: warehouse.id, productId: product.id, variantId: existing.id, current, target: stock, label: `${product.name} (${existing.name})` });
        }
      }
      return tx.productVariant.update({ where: { id: req.params.variantId }, data: columns });
    });

    res.json(variant);
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/products/:productId/variants/:variantId
 * Eliminar variante
 */
router.delete('/:productId/variants/:variantId', authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({
      where: { id: req.params.productId, companyId: req.companyId }
    });

    if (!product) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }

    const existing = await prisma.productVariant.findFirst({
      where: { id: req.params.variantId, productId: req.params.productId }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Variante no encontrada' });
    }

    await prisma.productVariant.delete({ where: { id: req.params.variantId } });
    
    res.json({ message: 'Variante eliminada' });
  } catch (error) {
    next(error);
  }
});

export default router;
