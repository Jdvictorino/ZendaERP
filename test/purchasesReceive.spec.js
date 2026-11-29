// @vitest-environment node
// Recepción de compra: existencia primero (mismo orden de bloqueo que una venta) y costo promedio con el total previo.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
const { order, addSvc } = vi.hoisted(() => {
  const order = [];
  return { order, addSvc: vi.fn(async () => { order.push('addStock'); }) };
});
vi.mock('../backend/src/services/warehouseStock.js', () => ({ addStock: addSvc, resolveWarehouse: vi.fn(), defaultWarehouse: vi.fn() }));

const { receiveStock } = await import('../backend/src/routes/purchaseOrders.js');

// Producto con 10 en total ANTES de la recepción a costo 100; el disparador ya sumó lo recibido cuando se lee
function fakeTx({ owned = 1, stockAfter = 15, costPrice = 100 } = {}) {
  return {
    product: {
      count: vi.fn(async () => { order.push('count'); return owned; }),
      findUnique: vi.fn(async () => { order.push('read'); return { stock: stockAfter, costPrice }; }),
      update: vi.fn(async ({ data }) => { order.push('costPrice'); return data; }),
    },
    $queryRaw: vi.fn(async () => { order.push('FOR UPDATE'); return []; }),
  };
}

beforeEach(() => { order.length = 0; addSvc.mockClear(); });

describe('receiveStock', () => {
  it('suma al almacén antes de leer el total y escribir costPrice, sin bloquear el producto primero', async () => {
    const tx = fakeTx();
    await receiveStock(tx, { companyId: 'c1', warehouseId: 'w2', productId: 'p1', quantity: 5, unitCost: 160 });
    expect(order).toEqual(['count', 'addStock', 'read', 'costPrice']);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.product.count).toHaveBeenCalledWith({ where: { id: 'p1', companyId: 'c1' } });
    expect(addSvc).toHaveBeenCalledWith(tx, { warehouseId: 'w2', productId: 'p1', quantity: 5 });
  });

  it('el promedio usa el total previo (leído menos lo recibido)', async () => {
    const tx = fakeTx();
    const r = await receiveStock(tx, { companyId: 'c1', warehouseId: 'w2', productId: 'p1', quantity: 5, unitCost: 160 });
    // (10 × 100 + 5 × 160) / 15 = 120
    expect(tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { costPrice: 120 } });
    expect([Number(r.previous), Number(r.added), Number(r.newStock)]).toEqual([10, 5, 15]);
  });

  it('producto de otra empresa o borrado -> 409 sin mover existencia', async () => {
    const tx = fakeTx({ owned: 0 });
    await expect(receiveStock(tx, { companyId: 'c1', warehouseId: 'w2', productId: 'p1', quantity: 5, unitCost: 1 })).rejects.toMatchObject({ status: 409 });
    expect(addSvc).not.toHaveBeenCalled();
  });
});
