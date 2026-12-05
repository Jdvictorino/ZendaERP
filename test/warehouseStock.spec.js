// @vitest-environment node
// Existencia por almacén: elección del almacén de trabajo y movimientos con un tx simulado.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));

const { resolveWarehouse, addStock, takeStock, moveStock, stockIn, ensureWarehouses, defaultWarehouse, transitWarehouse, setTotal, lockTotal } = await import('../backend/src/services/warehouseStock.js');

const W = {
  pri: { id: 'pri', companyId: 'c1', name: 'Principal', type: 'normal', isDefault: true, isActive: true },
  sur: { id: 'sur', companyId: 'c1', name: 'Sur', type: 'normal', isDefault: false, isActive: true },
  viejo: { id: 'viejo', companyId: 'c1', name: 'Viejo', type: 'normal', isDefault: false, isActive: false },
  tra: { id: 'tra', companyId: 'c1', name: 'En tránsito', type: 'transito', isDefault: false, isActive: true },
  otra: { id: 'otra', companyId: 'c2', name: 'Otra', type: 'normal', isDefault: true, isActive: true },
};

// findFirst con los filtros que usa el servicio (id, companyId, isDefault, type, isActive)
const findWarehouse = vi.fn(async ({ where }) => Object.values(W).find((w) => Object.entries(where).every(([k, v]) => w[k] === v)) || null);

function fakeTx({ rows = {}, updateCounts = [] } = {}) {
  return {
    warehouse: { findFirst: findWarehouse },
    warehouseStock: {
      updateMany: vi.fn(async () => ({ count: updateCounts.length ? updateCounts.shift() : 1 })),
      findFirst: vi.fn(async ({ where }) => rows[`${where.warehouseId}:${where.productId}:${where.variantId || ''}`] || null),
      findMany: vi.fn(async () => Object.values(rows)),
    },
    product: { findFirst: vi.fn(async () => ({ name: 'Taza', unit: 'unidad' })) },
    productVariant: { findFirst: vi.fn(async () => ({ name: 'Roja' })) },
    $executeRaw: vi.fn(async () => 1),
  };
}

describe('resolveWarehouse', () => {
  const tx = fakeTx();
  it('usa el pedido aunque esté inactivo', async () => {
    expect((await resolveWarehouse(tx, { companyId: 'c1', user: { warehouseId: 'sur' }, requestedId: 'viejo' })).id).toBe('viejo');
  });
  it('sin pedido usa el del usuario si está activo', async () => {
    expect((await resolveWarehouse(tx, { companyId: 'c1', user: { warehouseId: 'sur' } })).id).toBe('sur');
  });
  it('usuario con almacén inactivo -> Principal', async () => {
    expect((await resolveWarehouse(tx, { companyId: 'c1', user: { warehouseId: 'viejo' } })).id).toBe('pri');
  });
  it('sin pedido ni usuario -> Principal', async () => {
    expect((await resolveWarehouse(tx, { companyId: 'c1', user: {} })).id).toBe('pri');
  });
  it.each([['tránsito', 'tra'], ['otra empresa', 'otra'], ['inexistente', 'nada']])('rechaza %s', async (_n, requestedId) => {
    await expect(resolveWarehouse(tx, { companyId: 'c1', user: {}, requestedId })).rejects.toMatchObject({ status: 400, message: 'Almacén no válido' });
  });
});

describe('addStock', () => {
  it('un solo INSERT … ON CONFLICT contra el único (almacén, producto, variante, lote)', async () => {
    const tx = fakeTx();
    await addStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 2 });
    await addStock(tx, { warehouseId: 'pri', productId: 'p1', variantId: 'v1', lotId: 'L1', quantity: 3 });
    const [noVar, withVar] = tx.$executeRaw.mock.calls.map(([sql, ...vals]) => ({ sql: sql.join('?'), vals }));
    expect(noVar.sql).toMatch(/ON CONFLICT \("warehouseId", "productId", "variantId", "lotId"\)\s+DO UPDATE/);
    expect(noVar.vals).toEqual(['pri', 'p1', null, null, 2]);
    expect(withVar.sql).toBe(noVar.sql);
    expect(withVar.vals).toEqual(['pri', 'p1', 'v1', 'L1', 3]);
  });
});

describe('takeStock', () => {
  it('descuenta con la condición quantity >= cantidad en el mismo UPDATE', async () => {
    const tx = fakeTx();
    await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 2, label: 'Taza' });
    expect(tx.warehouseStock.updateMany).toHaveBeenCalledWith({
      where: { warehouseId: 'pri', productId: 'p1', variantId: null, lotId: null, quantity: { gte: 2 } },
      data: { quantity: { decrement: 2 } },
    });
  });
  it('count 0 -> 409 con producto, almacén, disponible y pedido', async () => {
    const tx = fakeTx({ updateCounts: [0], rows: { 'sur:p1:v1': { quantity: 1 } } });
    await expect(takeStock(tx, { warehouseId: 'sur', productId: 'p1', variantId: 'v1', quantity: 2 })).rejects.toMatchObject({
      status: 409,
      message: 'Stock insuficiente para "Taza (Roja)" en Sur. Disponible: 1 ud., pedido: 2 ud. (en la unidad base del producto).',
    });
  });
  it('sin fila en el almacén -> disponible 0, y usa el label', async () => {
    const tx = fakeTx({ updateCounts: [0] });
    await expect(takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 1, label: 'Taza grande' })).rejects.toMatchObject({
      message: expect.stringContaining('"Taza grande" en Principal. Disponible: 0 ud.'),
    });
  });
});

describe('moveStock', () => {
  it('resta del origen y luego suma al destino', async () => {
    const tx = fakeTx();
    await moveStock(tx, { fromId: 'pri', toId: 'sur', productId: 'p1', variantId: null, quantity: 4, label: 'Taza' });
    expect(tx.warehouseStock.updateMany.mock.calls[0][0].where.warehouseId).toBe('pri');
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['sur', 'p1', null, null, 4]);
    expect(tx.warehouseStock.updateMany.mock.invocationCallOrder[0]).toBeLessThan(tx.$executeRaw.mock.invocationCallOrder[0]);
  });
  it('si la resta falla no suma', async () => {
    const tx = fakeTx({ updateCounts: [0] });
    await expect(moveStock(tx, { fromId: 'pri', toId: 'sur', productId: 'p1', quantity: 4, label: 'Taza' })).rejects.toMatchObject({ status: 409 });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('stockIn', () => {
  it('mapa productId:variantId con número, 0 para lo que no tiene fila', async () => {
    const tx = fakeTx({ rows: { a: { productId: 'p1', variantId: null, quantity: 2.5 }, b: { productId: 'p2', variantId: 'v1', quantity: 1 } } });
    const map = await stockIn(tx, 'pri', [{ productId: 'p1' }, { productId: 'p2', variantId: 'v1' }, { productId: 'p3', variantId: null }]);
    expect([...map]).toEqual([['p1:', 2.5], ['p2:v1', 1], ['p3:', 0]]);
    expect(tx.warehouseStock.findMany.mock.calls[0][0].where).toEqual({ warehouseId: 'pri', productId: { in: ['p1', 'p2', 'p3'] } });
  });
});

// Empresa nueva: base en memoria con sucursales y almacenes
function companyTx({ branches = [], warehouses = [] } = {}) {
  const match = (rows, where) => rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) || null;
  const calls = [];
  let n = 0;
  return {
    branches, warehouses, calls,
    $queryRaw: vi.fn(async (sql, ...vals) => { calls.push(['lock', sql.join('?'), ...vals]); return []; }),
    branch: {
      findFirst: vi.fn(async ({ where }) => match(branches, where)),
      create: vi.fn(async ({ data }) => { const b = { id: `b${++n}`, ...data }; branches.push(b); calls.push(['branch', b.name]); return b; }),
    },
    warehouse: {
      findFirst: vi.fn(async ({ where }) => match(warehouses, where)),
      create: vi.fn(async ({ data }) => { const w = { id: `w${++n}`, type: 'normal', isDefault: false, ...data }; warehouses.push(w); calls.push(['warehouse', w.name]); return w; }),
    },
  };
}

describe('ensureWarehouses', () => {
  it('empresa sin nada: bloquea y crea sucursal Principal, almacén Principal y En tránsito', async () => {
    const tx = companyTx();
    await ensureWarehouses(tx, 'c9');
    expect(tx.calls.map((c) => c.slice(0, 2))).toEqual([['lock', expect.stringContaining('pg_advisory_xact_lock(hashtext(')], ['branch', 'Principal'], ['warehouse', 'Principal'], ['warehouse', 'En tránsito']]);
    expect(tx.calls[0][2]).toBe('warehouses:c9');
    expect(tx.branches[0]).toMatchObject({ companyId: 'c9', name: 'Principal', isDefault: true });
    expect(tx.warehouses).toEqual([
      expect.objectContaining({ companyId: 'c9', branchId: tx.branches[0].id, name: 'Principal', type: 'normal', isDefault: true }),
      expect.objectContaining({ companyId: 'c9', branchId: tx.branches[0].id, name: 'En tránsito', type: 'transito', isDefault: false }),
    ]);
  });
  it('si ya existe todo no crea nada', async () => {
    const tx = companyTx({
      branches: [{ id: 'b', companyId: 'c9', isDefault: true }],
      warehouses: [{ id: 'p', companyId: 'c9', isDefault: true, type: 'normal' }, { id: 't', companyId: 'c9', isDefault: false, type: 'transito' }],
    });
    await ensureWarehouses(tx, 'c9');
    expect(tx.branch.create).not.toHaveBeenCalled();
    expect(tx.warehouse.create).not.toHaveBeenCalled();
  });
  it('falta solo el de tránsito: lo crea en la sucursal existente', async () => {
    const tx = companyTx({ branches: [{ id: 'b', companyId: 'c9', isDefault: true }], warehouses: [{ id: 'p', companyId: 'c9', isDefault: true, type: 'normal' }] });
    await ensureWarehouses(tx, 'c9');
    expect(tx.warehouse.create).toHaveBeenCalledTimes(1);
    expect(tx.warehouses[1]).toMatchObject({ branchId: 'b', type: 'transito' });
  });
  it('defaultWarehouse y transitWarehouse crean al primer uso y no vuelven a bloquear después', async () => {
    const tx = companyTx();
    expect(await defaultWarehouse(tx, 'c9')).toMatchObject({ name: 'Principal', isDefault: true });
    expect(await transitWarehouse(tx, 'c9')).toMatchObject({ name: 'En tránsito', type: 'transito' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('validaciones de entrada', () => {
  it.each([[0], [-1], ['abc'], [NaN], [Infinity], [undefined]])('addStock rechaza cantidad %s', async (quantity) => {
    const tx = fakeTx();
    await expect(addStock(tx, { warehouseId: 'pri', productId: 'p1', quantity })).rejects.toMatchObject({ status: 400 });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it('addStock convierte a número antes del SQL', async () => {
    const tx = fakeTx();
    await addStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: '2.5' });
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['pri', 'p1', null, null, 2.5]);
  });
  it.each([[0], [-3], ['x']])('takeStock rechaza cantidad %s', async (quantity) => {
    const tx = fakeTx();
    await expect(takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity })).rejects.toMatchObject({ status: 400 });
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });
  it('takeStock convierte a número', async () => {
    const tx = fakeTx();
    await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: '1.5', label: 'Taza' });
    expect(tx.warehouseStock.updateMany.mock.calls[0][0].data).toEqual({ quantity: { decrement: 1.5 } });
  });
  it.each([[123], [{ in: ['pri'] }], [['pri']]])('resolveWarehouse rechaza requestedId no texto %j', async (requestedId) => {
    const tx = fakeTx();
    findWarehouse.mockClear();
    await expect(resolveWarehouse(tx, { companyId: 'c1', user: {}, requestedId })).rejects.toMatchObject({ status: 400, message: 'Almacén no válido' });
    expect(findWarehouse).not.toHaveBeenCalled();
  });
});

describe('setTotal (ajuste manual al total)', () => {
  it('sube: suma la diferencia al almacén', async () => {
    const tx = fakeTx();
    await setTotal(tx, { warehouseId: 'pri', productId: 'p1', current: 4, target: 10 });
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['pri', 'p1', null, null, 6]);
  });
  it('baja: resta la diferencia (takeStock)', async () => {
    const tx = fakeTx();
    await setTotal(tx, { warehouseId: 'pri', productId: 'p1', current: 10, target: 4 });
    expect(tx.warehouseStock.updateMany.mock.calls[0][0].data).toEqual({ quantity: { decrement: 6 } });
  });
  it('igual: no toca nada', async () => {
    const tx = fakeTx();
    await setTotal(tx, { warehouseId: 'pri', productId: 'p1', current: 3, target: 3 });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });
  it('si el almacén no alcanza -> 409 con su nombre', async () => {
    const tx = fakeTx({ updateCounts: [0] });
    await expect(setTotal(tx, { warehouseId: 'pri', productId: 'p1', current: 10, target: 0 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Principal') });
  });
});

describe('revisión final', () => {
  it('takeStock sin existencia busca producto y variante dentro de la empresa del almacén', async () => {
    const tx = fakeTx({ updateCounts: [0] });
    await expect(takeStock(tx, { warehouseId: 'sur', productId: 'p1', variantId: 'v9', quantity: 1 })).rejects.toMatchObject({ status: 409 });
    // la primera búsqueda solo lee si controla lotes
    expect(tx.product.findFirst.mock.calls[0][0]).toEqual({ where: { id: 'p1' }, select: { tracksLots: true } });
    expect(tx.product.findFirst.mock.calls[1][0].where).toEqual({ id: 'p1', companyId: 'c1' });
    expect(tx.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: 'v9', productId: 'p1' });
  });

  it('takeStock con un producto de otra empresa no muestra su nombre', async () => {
    const tx = fakeTx({ updateCounts: [0] });
    tx.product.findFirst.mockResolvedValueOnce({ tracksLots: false }).mockResolvedValueOnce(null);
    await expect(takeStock(tx, { warehouseId: 'sur', productId: 'ajeno', quantity: 1 })).rejects.toMatchObject({ status: 409, message: 'Uno de los productos del pedido no existe.' });
  });

  it('lockTotal bloquea la fila del almacén antes que el total (mismo orden que una venta) y devuelve el total', async () => {
    const sqls = [];
    const tx = { $queryRaw: vi.fn(async (sql) => { sqls.push(sql.join('?')); return sqls.length === 2 ? [{ stock: '7.5' }] : []; }) };
    expect(await lockTotal(tx, { warehouseId: 'pri', productId: 'p1' })).toBe(7.5);
    expect(sqls[0]).toMatch(/FROM "warehouse_stock".*"variantId" IS NULL ORDER BY id FOR UPDATE/);
    expect(sqls[1]).toMatch(/FROM products .*FOR UPDATE/);
    sqls.length = 0;
    expect(await lockTotal(tx, { warehouseId: 'pri', productId: 'p1', variantId: 'v1' })).toBe(7.5);
    expect(sqls[0]).toMatch(/FROM "warehouse_stock".*"variantId" = \? ORDER BY id FOR UPDATE/);
    expect(sqls[1]).toMatch(/FROM product_variants .*FOR UPDATE/);
  });

  it('lockTotal sin el producto -> 404', async () => {
    const tx = { $queryRaw: vi.fn(async () => []) };
    await expect(lockTotal(tx, { warehouseId: 'pri', productId: 'x' })).rejects.toMatchObject({ status: 404 });
  });

  it('con el cliente base, ensureWarehouses corre dentro de una transacción', async () => {
    const inner = companyTx();
    const base = { warehouse: inner.warehouse, $transaction: vi.fn(async (fn) => fn(inner)) };
    expect(await defaultWarehouse(base, 'c9')).toMatchObject({ name: 'Principal' });
    expect(base.$transaction).toHaveBeenCalledTimes(1);
    expect(inner.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
