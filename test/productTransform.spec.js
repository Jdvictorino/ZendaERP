import { transformProductData } from '../backend/src/routes/products.js';

describe('transformProductData', () => {
  it('al crear, costo y mínimo faltantes quedan en 0', () => {
    expect(transformProductData({ name: 'A' }, true)).toMatchObject({ costPrice: 0, minStock: 0 });
  });
  it('en un PUT parcial no inventa costo ni mínimo (no borra el promedio)', () => {
    const r = transformProductData({ name: 'A' });
    expect('costPrice' in r && r.costPrice !== undefined).toBe(false);
    expect(r.minStock).toBeUndefined();
  });
  it('guarda el ITBIS reducido junto con la clasificación del ISC de compra', () => {
    expect(transformProductData({ taxRate: 16, iscIncluded: true }, true)).toMatchObject({
      taxRate: 16, isTaxable: true, iscIncluded: true,
    });
    expect(transformProductData({ taxStatus: 'Gravado (16%)' })).toEqual({ taxRate: 16, isTaxable: true });
    expect(transformProductData({ taxStatus: 'Exento (0%)' })).toEqual({ taxRate: 0, isTaxable: false });
  });
  it('una edición parcial conserva los impuestos y una tasa desconocida falla', () => {
    expect(transformProductData({ name: 'Café' })).toEqual({ name: 'Café' });
    expect(() => transformProductData({ taxRate: 10 })).toThrow(/Impuesto inválido/);
    expect(() => transformProductData({ taxStatus: 'Selectivo (10%)' })).toThrow(/Impuesto inválido/);
  });
  it('purchasePrice sigue valiendo como costPrice', () => {
    expect(transformProductData({ purchasePrice: 6.1235 }).costPrice).toBe(6.1235);
  });
});

import { dropStockForKit } from '../backend/src/routes/products.js';
describe('dropStockForKit', () => {
  it('un PUT con isKit y stock 0 sobre un producto con existencia 5 no lleva stock (se valida el guardado)', () => {
    expect('stock' in dropStockForKit({ isKit: false, stock: 5 }, { isKit: true, stock: 0 })).toBe(false);
  });
  it('un kit existente ignora stock del cuerpo', () => {
    expect('stock' in dropStockForKit({ isKit: true, stock: 0 }, { name: 'A', stock: 3 })).toBe(false);
  });
  it('un producto normal conserva stock', () => {
    expect(dropStockForKit({ isKit: false, stock: 5 }, { stock: 2 })).toEqual({ stock: 2 });
  });
});
