// @vitest-environment node
// Venta, anulación y devolución de kits: deducciones por componente y foto de la receta.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: ['enviado', 'aceptado'] }));

const { takeSvc, addSvc } = vi.hoisted(() => ({ takeSvc: vi.fn(), addSvc: vi.fn() }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({ takeStock: takeSvc, addStock: addSvc, defaultWarehouse: async () => ({ id: 'pri' }) }));

const { kitRestoreLines, planSaleTakes } = await import('../backend/src/services/kits.js');
const { restoreStock, validateInvoiceLines } = await import('../backend/src/routes/invoices.js');

const foto = [{ componentId: 'a', quantity: 2 }, { componentId: 'b', quantity: 1 }];

describe('kitRestoreLines', () => {
  const line = { productId: 'k', quantity: 3, kitComponents: foto };
  it('devolución parcial: proporcional a lo devuelto', () => {
    expect(kitRestoreLines(line, 1)).toEqual([{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }]);
  });
  it('devolución total', () => {
    expect(kitRestoreLines(line, 3)).toEqual([{ productId: 'a', quantity: 6 }, { productId: 'b', quantity: 3 }]);
  });
  it('sin foto devuelve la línea misma', () => {
    const old = { productId: 'p', quantity: 3 };
    expect(kitRestoreLines(old, 3)).toEqual([old]);
  });
});

describe('planSaleTakes', () => {
  const kitProduct = { id: 'k', name: 'Desayuno', isKit: true, status: 'active', kitComponents: [
    { componentId: 'a', quantity: 2, component: { name: 'Pan', status: 'active' } },
    { componentId: 'b', quantity: 1, component: { name: 'Café', status: 'active' } },
  ] };
  const normal = { id: 'p', name: 'Taza', isKit: false, status: 'active' };
  const byId = new Map([['k', kitProduct], ['p', normal]]);

  it('mezcla kit y producto normal', () => {
    const r = planSaleTakes([{ productId: 'k', quantity: 3 }, { productId: 'p', quantity: 2, packagingFactor: 6 }, { productName: 'Servicio', quantity: 1 }], byId);
    expect(r.plans[0]).toEqual({ kitName: 'Desayuno', snapshot: foto, takes: [{ productId: 'a', quantity: 6 }, { productId: 'b', quantity: 3 }] });
    expect(r.plans[1].snapshot).toBeNull();
    expect(r.plans[1].takes).toEqual([{ productId: 'p', variantId: undefined, quantity: 2, packagingFactor: 6 }]);
    expect(r.plans[2].takes).toEqual([]);
  });
  it('rechaza un kit inactivo o con un componente inactivo, nombrándolo', () => {
    expect(planSaleTakes([{ productId: 'k', quantity: 1 }], new Map([['k', { ...kitProduct, status: 'inactive' }]])).error).toContain('Desayuno');
    const bad = { ...kitProduct, kitComponents: [{ ...kitProduct.kitComponents[0], component: { name: 'Pan', status: 'inactive' } }] };
    expect(planSaleTakes([{ productId: 'k', quantity: 1 }], new Map([['k', bad]])).error).toContain('Pan');
  });
});

describe('validateInvoiceLines con kits', () => {
  const kitP = { id: 'k', isKit: true, variants: [], packagings: [] };
  it('rechaza empaque o variante en una línea de kit', () => {
    expect(validateInvoiceLines([{ productId: 'k', quantity: 1, packagingId: 'x' }], new Map([['k', kitP]]), 0).error).toMatch(/kit/i);
    expect(validateInvoiceLines([{ productId: 'k', quantity: 1, variantId: 'x' }], new Map([['k', kitP]]), 0).error).toMatch(/kit/i);
  });
  it('un kit con allowFractions no admite cantidades con fracción', () => {
    const frac = { ...kitP, allowFractions: true, unit: 'unidad' };
    expect(validateInvoiceLines([{ productId: 'k', quantity: 1.5 }], new Map([['k', frac]]), 0).error).toBeTruthy();
  });
});

describe('restoreStock con kits', () => {
  const txWith = (alive, logs) => ({ product: { findMany: async () => alive.map((id) => ({ id })) }, productVariant: { findMany: async () => [] }, inventoryLog: { create: async ({ data }) => { logs.push(data); } } });
  const restored = () => addSvc.mock.calls.map(([, x]) => [x.warehouseId, x.productId, x.quantity]);
  beforeEach(() => addSvc.mockReset());

  it('devuelve los componentes al almacén de la factura según la foto, con un registro por componente', async () => {
    const logs = [];
    await restoreStock(txWith(['a', 'b', 'p'], logs), { id: 'i', warehouseId: 'almB', items: [{ productId: 'k', quantity: 3, kitComponents: foto }, { productId: 'p', quantity: 1 }] }, 'u', 'Anulación', 'invoice_cancel');
    expect(restored()).toEqual([['almB', 'a', 6], ['almB', 'b', 3], ['almB', 'p', 1]]);
    expect(logs.map((l) => l.productId)).toEqual(['a', 'b', 'p']);
  });
  it('salta un componente borrado después de la venta, sin error ni registro', async () => {
    const logs = [];
    await restoreStock(txWith(['b'], logs), { id: 'i', companyId: 'c', items: [{ productId: 'k', quantity: 1, kitComponents: foto }] }, 'u', 'Anulación', 'invoice_cancel');
    expect(restored()).toEqual([['pri', 'b', 1]]);
    expect(logs.map((l) => l.productId)).toEqual(['b']);
  });
});
