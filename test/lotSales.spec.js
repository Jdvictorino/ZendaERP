import { describe, it, expect, vi, beforeEach } from 'vitest';
import { lotEntries, lotsToStore, restoreAllocation } from '../backend/src/services/lots.js';

vi.mock('../backend/src/db.js', () => ({ default: {} }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: ['enviado', 'aceptado'] }));
const addSvc = vi.fn();
vi.mock('../backend/src/services/warehouseStock.js', () => ({ takeStock: vi.fn(), addStock: addSvc, defaultWarehouse: async () => ({ id: 'pri' }) }));
const { restoreStock } = await import('../backend/src/routes/invoices.js');

const tx = { product: { findMany: async ({ where }) => where.id.in.map((id) => ({ id })) }, productVariant: { findMany: async () => [] }, inventoryLog: { create: vi.fn() } };
const added = () => addSvc.mock.calls.map(([, x]) => [x.productId, x.lotId, x.quantity]);
beforeEach(() => addSvc.mockReset());

describe('armado de lots en una venta mixta', () => {
  it('producto con lotes, sin lotes y un kit', () => {
    const lotted = lotEntries({ productId: 'a' }, [{ lotId: 'L1', quantity: 2 }, { lotId: 'L2', quantity: 1 }]);
    const plain = lotEntries({ productId: 'b', variantId: 'v' }, [{ lotId: null, quantity: 3 }]);
    const kit = [...lotEntries({ productId: 'c' }, [{ lotId: 'L3', quantity: 4 }]), ...lotEntries({ productId: 'd' }, [{ lotId: null, quantity: 2 }])];
    expect(lotted).toEqual([{ productId: 'a', variantId: null, lotId: 'L1', quantity: 2 }, { productId: 'a', variantId: null, lotId: 'L2', quantity: 1 }]);
    expect(lotsToStore(lotted)).toBe(lotted);
    expect(lotsToStore(plain)).toBeUndefined();
    expect(lotsToStore(kit)).toHaveLength(2);
  });
});

describe('devolución al lote', () => {
  const lots = [{ productId: 'a', variantId: null, lotId: 'L1', quantity: 2 }, { productId: 'a', variantId: null, lotId: null, quantity: 1 }];
  it('total: vuelve exactamente a donde salió', async () => {
    await restoreStock(tx, { id: 'i', warehouseId: 'w', items: [{ productId: 'a', quantity: 3, lots }] }, 'u', 'x', 'invoice_cancel');
    expect(added()).toEqual([['a', 'L1', 2], ['a', null, 1]]);
  });
  it('parcial: proporcional y la suma es exacta', async () => {
    await restoreStock(tx, { id: 'i', warehouseId: 'w', items: [{ productId: 'a', quantity: 1, lots }] }, 'u', 'x', 'credit_note');
    const r = added();
    expect(r.reduce((s, x) => s + x[2], 0)).toBe(1);
    expect(r).toEqual([['a', 'L1', 0.667], ['a', null, 0.333]]);
  });
  it('línea vieja sin lots vuelve a Sin lote', async () => {
    await restoreStock(tx, { id: 'i', warehouseId: 'w', items: [{ productId: 'a', quantity: 2 }] }, 'u', 'x', 'invoice_cancel');
    expect(added()).toEqual([['a', null, 2]]);
  });
  it('kit: cada componente a sus lotes', async () => {
    const kitLots = [{ productId: 'c', variantId: null, lotId: 'L3', quantity: 4 }, { productId: 'd', variantId: null, lotId: 'L4', quantity: 2 }];
    const kitComponents = [{ componentId: 'c', quantity: 2 }, { componentId: 'd', quantity: 1 }];
    await restoreStock(tx, { id: 'i', warehouseId: 'w', items: [{ productId: 'k', quantity: 1, kitComponents, lots: kitLots }] }, 'u', 'x', 'credit_note');
    expect(added()).toEqual([['c', 'L3', 2], ['d', 'L4', 1]]);
  });
  it('restoreAllocation reparte el redondeo al último', () => {
    const l = [1, 2, 3].map((n) => ({ productId: 'a', lotId: `L${n}`, quantity: 1 }));
    const r = restoreAllocation(l, 'a', null, 1);
    expect(r.reduce((s, x) => s + x.quantity, 0)).toBe(1);
  });
});
