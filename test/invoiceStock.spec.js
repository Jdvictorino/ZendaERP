// @vitest-environment node
// Existencia al vender y al devolver: nunca negativa, y por variante cuando la línea es de una variante.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/routes/alerts.js', () => ({ createAlert: vi.fn() }));
vi.mock('../backend/src/services/ecfService.js', () => ({ ECF_RECEIVED: ['enviado', 'aceptado'] }));

const { takeSvc, addSvc } = vi.hoisted(() => ({ takeSvc: vi.fn(), addSvc: vi.fn() }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({ takeStock: takeSvc, addStock: addSvc, defaultWarehouse: async () => ({ id: 'pri' }) }));

const { takeStock, restoreStock, unreturnedLines, takeNcf, noteVoucher, stockToRestoreOnDelete, validateInvoiceLines } = await import('../backend/src/routes/invoices.js');

describe('validateInvoiceLines: variante', () => {
  const product = { id: 'p1', name: 'Taza', variants: [{ id: 'v1', name: 'Roja' }], packagings: [] };
  it('una variante que no es del producto (p. ej. de otra empresa) -> 400 sin revelar su nombre', () => {
    const r = validateInvoiceLines([{ productId: 'p1', variantId: 'ajena', quantity: 1, unitPrice: 10 }], new Map([['p1', product]]), 0);
    expect(r).toEqual({ error: 'La variante no corresponde al producto.' });
  });
  it('una variante sin producto -> mismo rechazo', () => {
    expect(validateInvoiceLines([{ variantId: 'v1', quantity: 1, unitPrice: 10 }], new Map(), 0)).toEqual({ error: 'La variante no corresponde al producto.' });
  });
});

// tx con los productos y variantes que sobreviven (restoreStock salta lo borrado después de la venta)
function fakeTx({ products = ['p1'], variants = ['v1'] } = {}) {
  const logs = [];
  return {
    logs,
    product: { findMany: async () => products.map((id) => ({ id })) },
    productVariant: { findMany: async () => variants.map((id) => ({ id })) },
    inventoryLog: { create: async ({ data }) => { logs.push(data); } },
  };
}

beforeEach(() => { takeSvc.mockReset(); addSvc.mockReset(); });

describe('takeStock', () => {
  it('descuenta en el almacén de la venta, en unidad base', async () => {
    await takeStock({}, 'almB', { productId: 'p1', quantity: 2, packagingFactor: 12 });
    expect(takeSvc).toHaveBeenCalledWith({}, { warehouseId: 'almB', productId: 'p1', variantId: null, quantity: 24 });
  });

  it('una línea de variante pasa la variante', async () => {
    await takeStock({}, 'almB', { productId: 'p1', variantId: 'v1', quantity: 1 });
    expect(takeSvc).toHaveBeenCalledWith({}, { warehouseId: 'almB', productId: 'p1', variantId: 'v1', quantity: 1 });
  });

  it('propaga el rechazo por existencia insuficiente', async () => {
    takeSvc.mockRejectedValue(Object.assign(new Error('Stock insuficiente'), { status: 409 }));
    await expect(takeStock({}, 'almB', { productId: 'p1', quantity: 1 })).rejects.toMatchObject({ status: 409 });
  });
});

describe('restoreStock', () => {
  it('devuelve al almacén de la factura y deja el registro en el historial', async () => {
    const tx = fakeTx();
    const invoice = { id: 'i1', warehouseId: 'almB', items: [{ productId: 'p1', quantity: 3 }, { productId: 'p1', variantId: 'v1', quantity: 2 }, { productId: null, quantity: 9 }] };
    await restoreStock(tx, invoice, 'u1', 'Anulación', 'invoice_cancel');
    expect(addSvc.mock.calls.map(([, x]) => [x.warehouseId, x.variantId ?? null, x.quantity])).toEqual([['almB', null, 3], ['almB', 'v1', 2]]);
    expect(tx.logs).toHaveLength(2);
  });

  it('una factura vieja (sin almacén) vuelve al Principal', async () => {
    await restoreStock(fakeTx(), { id: 'i1', warehouseId: null, items: [{ productId: 'p1', quantity: 1 }] }, 'u1', 'x', 'invoice_cancel');
    expect(addSvc.mock.calls[0][1].warehouseId).toBe('pri');
  });

  it('salta un producto borrado después de la venta, sin registro', async () => {
    const tx = fakeTx({ products: [] });
    await restoreStock(tx, { id: 'i1', items: [{ productId: 'p1', quantity: 1 }] }, 'u1', 'x', 'invoice_cancel');
    expect(addSvc).not.toHaveBeenCalled();
    expect(tx.logs).toHaveLength(0);
  });
});

// Empresa en memoria: B01/B02 cuentan en columnas, B03/B04 en settings.ncfSequences
function ncfTx(sequences, columns = {}) {
  const state = { settings: { ncfSequences: sequences }, ncfB01Prefix: null, ncfB01SequenceNext: 1, ncfB02Prefix: null, ncfB02SequenceNext: 1, ...columns };
  return {
    state,
    $queryRaw: async () => [],
    $executeRaw: async (strings, path, value) => { state.settings.ncfSequences[Number(path[1])].next = value; },
    company: { findUnique: async () => state, update: async ({ data }) => Object.assign(state, data) },
  };
}

describe('takeNcf', () => {
  it('B02 usa el contador de la empresa y se detiene al llegar al fin del rango', async () => {
    const tx = ncfTx([{ code: 'B02', prefix: 'B02', start: 1, end: 2, next: 1, active: true }], { ncfB02Prefix: 'B02', ncfB02SequenceNext: 2 });
    await expect(takeNcf(tx, 'c1', 'B02')).resolves.toEqual({ number: 'B0200000002', expiresAt: null });
    expect(tx.state.ncfB02SequenceNext).toBe(3);
    await expect(takeNcf(tx, 'c1', 'B02')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Se agotó') });
  });

  it('B04 cuenta en la configuración', async () => {
    const tx = ncfTx([{ code: 'B04', prefix: 'B04', start: 1, end: 50, next: 7, active: true }]);
    await expect(takeNcf(tx, 'c1', 'B04')).resolves.toEqual({ number: 'B0400000007', expiresAt: null });
    expect(tx.state.settings.ncfSequences[0].next).toBe(8);
  });

  it('una secuencia inactiva o sin configurar no emite', async () => {
    await expect(takeNcf(ncfTx([{ code: 'B01', prefix: 'B01', start: 1, end: 9, next: 1, active: false }], { ncfB01Prefix: 'B01' }), 'c1', 'B01'))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining('inactiva') });
    await expect(takeNcf(ncfTx([]), 'c1', 'B04')).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Falta configurar') });
  });

  it('sin rango guardado, B01 sigue como antes (sin límite)', async () => {
    const tx = ncfTx([], { ncfB01Prefix: 'B01', ncfB01SequenceNext: 500 });
    await expect(takeNcf(tx, 'c1', 'B01')).resolves.toEqual({ number: 'B0100000500', expiresAt: null });
  });
});

describe('vencimiento de secuencias (Norma 06-2018)', () => {
  it('una secuencia B01 vencida no emite; B02 no vence', async () => {
    const vencida = [{ code: 'B01', prefix: 'B01', start: 1, end: 99, next: 1, active: true, expiresAt: '2020-12-31' }];
    await expect(takeNcf(ncfTx(vencida, { ncfB01Prefix: 'B01' }), 'c1', 'B01')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('venció el 31-12-2020') });
    const consumo = [{ code: 'B02', prefix: 'B02', start: 1, end: 99, next: 1, active: true, expiresAt: '2020-12-31' }];
    await expect(takeNcf(ncfTx(consumo, { ncfB02Prefix: 'B02' }), 'c1', 'B02')).resolves.toEqual({ number: 'B0200000001', expiresAt: null });
  });

  it('devuelve el vencimiento para imprimirlo en la factura', async () => {
    const vigente = [{ code: 'B01', prefix: 'B01', start: 1, end: 99, next: 4, active: true, expiresAt: '2999-12-31' }];
    await expect(takeNcf(ncfTx(vigente, { ncfB01Prefix: 'B01', ncfB01SequenceNext: 4 }), 'c1', 'B01')).resolves.toEqual({ number: 'B0100000004', expiresAt: '2999-12-31' });
  });
});

describe('noteVoucher: comprobante de la nota según la factura', () => {
  const company = (ecfEnabled, sequences = []) => ({ ecfEnabled, settings: { ncfSequences: sequences } });
  it('factura electrónica: nota electrónica', () => expect(noteVoucher({ ncfType: 'E31' }, company(true), 'B04')).toBe('ecf'));
  it('factura en papel: B04, o e-CF si ya emite electrónicos y no tiene B04', () => {
    expect(noteVoucher({ ncfType: 'B01' }, company(false), 'B04')).toBe('paper');
    expect(noteVoucher({ ncfType: 'B01' }, company(true, [{ code: 'B04', active: true }]), 'B04')).toBe('paper');
    expect(noteVoucher({ ncfType: 'B02' }, company(true), 'B04')).toBe('ecf');
  });
  it('venta sin comprobante fiscal: sin NCF', () => expect(noteVoucher({ ncfType: 'NoFiscal' }, company(true), 'B04')).toBe(null));
});

describe('unreturnedLines: lo que queda por devolver al anular', () => {
  it('descuenta lo que ya devolvieron las notas de crédito parciales (no se devuelve dos veces)', () => {
    const items = [{ id: 'a', productId: 'p1', quantity: 5 }, { id: 'b', productId: 'p1', variantId: 'v1', quantity: 2 }];
    const notes = [{ items: [{ itemId: 'a', quantity: 2 }] }, { items: [{ itemId: 'a', quantity: 1 }, { itemId: 'b', quantity: 2 }] }];
    expect(unreturnedLines(items, notes)).toEqual([{ id: 'a', productId: 'p1', quantity: 2, returnedBefore: 3 }]);
  });
  it('sin notas devuelve todas las líneas', () => {
    const items = [{ id: 'a', quantity: 3 }];
    expect(unreturnedLines(items, [])).toEqual(items.map((i) => ({ ...i, returnedBefore: 0 })));
  });
});

test('al eliminar una factura solo vuelve al inventario lo que no había vuelto', () => {
  const items = [{ id: 'a', productId: 'p1', quantity: 3 }, { id: 'b', productId: 'p1', quantity: 1 }];
  const notes = [{ items: [{ itemId: 'a', quantity: 2 }] }];
  expect(stockToRestoreOnDelete({ status: 'Anulado', items, creditNotes: notes })).toEqual([]);
  expect(stockToRestoreOnDelete({ status: 'Pagado', items, creditNotes: [] }).map((i) => i.quantity)).toEqual([3, 1]);
  expect(stockToRestoreOnDelete({ status: 'Pagado', items, creditNotes: notes }).map((i) => [i.id, i.quantity])).toEqual([['a', 1], ['b', 1]]);
});
