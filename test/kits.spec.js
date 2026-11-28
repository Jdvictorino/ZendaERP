import { validateKit, expandKitLine, kitAvailable, kitCost } from '../backend/src/services/kits.js';

const prod = (o = {}) => ({ name: 'Pan', isKit: false, status: 'active', allowFractions: false, hasVariants: false, ...o });
const kit = (o = {}) => ({ stock: 0, hasVariants: false, hasPackagings: false, isComponentElsewhere: false, ...o });
const run = (over = {}) => validateKit({
  kit: kit(), kitId: 'k',
  components: [{ componentId: 'a', quantity: 2 }, { componentId: 'b', quantity: 1 }],
  productsById: { a: prod(), b: prod({ name: 'Café' }) },
  ...over,
});

describe('validateKit', () => {
  it('kit válido -> null', () => expect(run()).toBeNull());
  it.each([
    ['sin componentes', { components: [] }],
    ['cantidad 0', { components: [{ componentId: 'a', quantity: 0 }] }],
    ['fracción sin allowFractions', { components: [{ componentId: 'a', quantity: 1.5 }] }],
    ['componente kit', { productsById: { a: prod({ isKit: true }), b: prod() } }],
    ['el mismo kit', { components: [{ componentId: 'k', quantity: 1 }], productsById: { k: prod() } }],
    ['repetido', { components: [{ componentId: 'a', quantity: 1 }, { componentId: 'a', quantity: 1 }] }],
    ['con variantes', { productsById: { a: prod({ hasVariants: true }), b: prod() } }],
    ['inactivo', { productsById: { a: prod({ status: 'inactive' }), b: prod() } }],
    ['existencia 5', { kit: kit({ stock: 5 }) }],
    ['kit con empaques', { kit: kit({ hasPackagings: true }) }],
    ['kit con variantes', { kit: kit({ hasVariants: true }) }],
    ['ya es componente', { kit: kit({ isComponentElsewhere: true }) }],
  ])('%s -> mensaje', (_n, over) => expect(run(over)).toEqual(expect.any(String)));

  it('fracción permitida si el componente lo permite', () => {
    expect(run({ components: [{ componentId: 'a', quantity: 0.5 }], productsById: { a: prod({ allowFractions: true }) } })).toBeNull();
  });
  it('el mensaje de inactivo nombra el componente', () => {
    expect(run({ productsById: { a: prod({ name: 'Queso', status: 'inactive' }), b: prod() } })).toContain('Queso');
  });
});

describe('expandKitLine', () => {
  const comps = [{ componentId: 'a', quantity: 2 }, { componentId: 'b', quantity: 1 }];
  it('multiplica', () => expect(expandKitLine({ quantity: 3 }, comps)).toEqual([{ componentId: 'a', quantity: 6 }, { componentId: 'b', quantity: 3 }]));
  it('fracciones', () => expect(expandKitLine({ quantity: 3 }, [{ componentId: 'a', quantity: 0.5 }])).toEqual([{ componentId: 'a', quantity: 1.5 }]));
  it('usa packagingFactor', () => expect(expandKitLine({ quantity: 2, packagingFactor: 3 }, comps)[0].quantity).toBe(12));
});

describe('kitAvailable', () => {
  const comps = [{ componentId: 'a', quantity: 2 }, { componentId: 'b', quantity: 1 }];
  it('mínimo', () => expect(kitAvailable(comps, { a: 5, b: 10 })).toBe(2));
  it('no redondea mal: 0.6 / 0.2 son 3', () => expect(kitAvailable([{ componentId: 'a', quantity: 0.2 }], { a: 0.6 })).toBe(3));
  it('un componente en 0', () => expect(kitAvailable(comps, { a: 0, b: 10 })).toBe(0));
  it('componente ausente', () => expect(kitAvailable(comps, { a: 5 })).toBe(0));
});

describe('kitCost', () => {
  it('suma con 4 decimales', () => expect(kitCost([{ componentId: 'a', quantity: 2 }, { componentId: 'b', quantity: 1 }], { a: 1.2345, b: 3 })).toBe(5.469));
});

import { purchaseSuggestions, validateOrderLines } from '../backend/src/services/purchases.js';
import { getInventoryAlerts } from '../src/utils/inventory.js';

describe('kitAvailable sin componentes', () => {
  it('lista vacía -> 0', () => { expect(kitAvailable([], {})).toBe(0); });
});

describe('kits fuera de compras y alertas', () => {
  const k = { id: 'k', name: 'Combo', isKit: true, status: 'active', stock: 0, minStock: 5, supplierId: null };
  it('purchaseSuggestions no sugiere kits', () => {
    const r = purchaseSuggestions({ products: [k] });
    expect(r.noSupplier).toEqual([]);
    expect(r.reviewByHand).toEqual([]);
  });
  it('validateOrderLines rechaza un kit', () => {
    const r = validateOrderLines([{ productId: 'k', quantity: 1, unitCost: 5 }], { k });
    expect(r.error).toBe('Los kits no se compran; compra sus componentes.');
  });
  it('las alertas de existencia omiten los kits', () => {
    const a = getInventoryAlerts([{ id: 'k', isKit: true, stock: 0, stockThreshold: 5 }, { id: 'p', stock: 0, stockThreshold: 5 }]);
    expect(a.outOfStock.map((p) => p.id)).toEqual(['p']);
  });
});
