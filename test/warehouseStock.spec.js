// @vitest-environment node
// Existencia por almacén: elección del almacén de trabajo y movimientos con un tx simulado.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));

const { resolveWarehouse, addStock, takeStock, moveStock, stockIn } = await import('../backend/src/services/warehouseStock.js');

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
  it('un solo INSERT … ON CONFLICT contra el índice parcial correcto', async () => {
    const tx = fakeTx();
    await addStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 2 });
    await addStock(tx, { warehouseId: 'pri', productId: 'p1', variantId: 'v1', quantity: 3 });
    const [noVar, withVar] = tx.$executeRaw.mock.calls.map(([sql, ...vals]) => ({ sql: sql.join('?'), vals }));
    expect(noVar.sql).toContain('ON CONFLICT ("warehouseId", "productId") WHERE "variantId" IS NULL');
    expect(noVar.vals).toEqual(['pri', 'p1', 2]);
    expect(withVar.sql).toContain('ON CONFLICT ("warehouseId", "variantId") WHERE "variantId" IS NOT NULL');
    expect(withVar.vals).toEqual(['pri', 'p1', 'v1', 3]);
  });
});

describe('takeStock', () => {
  it('descuenta con la condición quantity >= cantidad en el mismo UPDATE', async () => {
    const tx = fakeTx();
    await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 2, label: 'Taza' });
    expect(tx.warehouseStock.updateMany).toHaveBeenCalledWith({
      where: { warehouseId: 'pri', productId: 'p1', variantId: null, quantity: { gte: 2 } },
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
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['sur', 'p1', 4]);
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
