import { validateTransfer, warehouseBlockers, branchBlockers } from '../backend/src/services/stockTransfers.js';

const W = { a: { id: 'a', type: 'normal', isActive: true }, b: { id: 'b', type: 'normal', isActive: true }, t: { id: 't', type: 'transito', isActive: true }, off: { id: 'off', type: 'normal', isActive: false } };
const P = {
  p1: { id: 'p1', isKit: false, allowFractions: false, variants: [] },
  kit: { id: 'kit', isKit: true, allowFractions: false, variants: [] },
  v: { id: 'v', isKit: false, allowFractions: false, variants: [{ id: 'v1' }] },
  kg: { id: 'kg', isKit: false, allowFractions: true, variants: [] },
};
const run = (o = {}) => validateTransfer({ fromId: 'a', toId: 'b', lines: [{ productId: 'p1', quantity: 2 }], productsById: P, warehousesById: W, ...o });

describe('validateTransfer', () => {
  it('válida -> null', () => expect(run()).toBeNull());
  it('mismo almacén', () => expect(run({ toId: 'a' })).toMatch(/distintos/));
  it('tránsito', () => { expect(run({ toId: 't' })).toMatch(/tránsito/); expect(run({ fromId: 't' })).toMatch(/tránsito/); });
  it('almacén de otra empresa o inactivo', () => { expect(run({ toId: 'zz' })).toMatch(/no válido/); expect(run({ toId: 'off' })).toMatch(/inactivo/); });
  it('sin líneas', () => expect(run({ lines: [] })).toMatch(/al menos un producto/));
  it('producto ajeno', () => expect(run({ lines: [{ productId: 'x', quantity: 1 }] })).toMatch(/no existe/));
  it('kit', () => expect(run({ lines: [{ productId: 'kit', quantity: 1 }] })).toMatch(/kit/));
  it('falta la variante', () => expect(run({ lines: [{ productId: 'v', quantity: 1 }] })).toMatch(/variante/));
  it('variante que no es del producto', () => expect(run({ lines: [{ productId: 'p1', variantId: 'v1', quantity: 1 }] })).toMatch(/variante/));
  it('variante válida', () => expect(run({ lines: [{ productId: 'v', variantId: 'v1', quantity: 1 }] })).toBeNull());
  it('cantidad 0', () => expect(run({ lines: [{ productId: 'p1', quantity: 0 }] })).toMatch(/mayor que cero/));
  it('fracción no permitida', () => expect(run({ lines: [{ productId: 'p1', quantity: 1.5 }] })).toMatch(/enteras/));
  it('fracción permitida', () => expect(run({ lines: [{ productId: 'kg', quantity: 1.5 }] })).toBeNull());
  it('producto repetido', () => expect(run({ lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 1 }] })).toMatch(/repetido/));
});

describe('warehouseBlockers', () => {
  const ok = { isDefault: false, type: 'normal', stockRows: 0, sentTransfers: 0, openCounts: 0, openOrders: 0 };
  it('sin bloqueos', () => expect(warehouseBlockers(ok)).toEqual([]));
  it('principal y tránsito', () => {
    expect(warehouseBlockers({ ...ok, isDefault: true })[0]).toMatch(/Principal/);
    expect(warehouseBlockers({ ...ok, type: 'transito' })[0]).toMatch(/tránsito/);
  });
  it('existencia, transferencias, conteos y órdenes', () => {
    expect(warehouseBlockers({ ...ok, stockRows: 2, sentTransfers: 1, openCounts: 1, openOrders: 1 })).toHaveLength(4);
  });
});

describe('branchBlockers', () => {
  it('predeterminada y con almacenes activos', () => {
    expect(branchBlockers({ isDefault: true, activeWarehouses: 0 })).toHaveLength(1);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 2 })[0]).toMatch(/almacenes activos/);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0 })).toEqual([]);
  });
});
