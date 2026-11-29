import { describe, it, expect } from 'vitest';
import { branchStock, canTransferAction } from '../backend/src/services/branchStock.js';

describe('branchStock', () => {
  const rows = [
    { warehouseId: 'a1', productId: 'p', variantId: null, quantity: 5 },
    { warehouseId: 'a2', productId: 'p', variantId: null, quantity: '3' },
    { warehouseId: 'b1', productId: 'p', variantId: null, quantity: 100 },
    { warehouseId: 'tr', productId: 'p', variantId: null, quantity: 7 },
    { warehouseId: 'a1', productId: 'q', variantId: 'v1', quantity: 2 },
    { warehouseId: 'a2', productId: 'q', variantId: 'v1', quantity: 4 }
  ];
  it('suma solo los almacenes de la sucursal y deja fuera el tránsito', () => {
    const m = branchStock(rows, ['a1', 'a2']);
    expect(m.get('p:')).toBe(8);
    expect(m.get('q:v1')).toBe(6);
    expect(m.has('q:')).toBe(false);
  });
  it('la existencia del producto con variantes no incluye la de sus variantes', () => {
    const m = branchStock(rows, ['a1', 'a2']);
    expect(m.get('q:') ?? 0).toBe(0);
    expect(m.get('q:v1')).toBe(6);
  });
  it('sin almacenes no hay existencia', () => {
    expect(branchStock(rows, []).size).toBe(0);
  });
});

describe('canTransferAction', () => {
  const lim = { branchId: 'B1', role: 'cashier' };
  const all = { branchId: null, role: 'admin' };
  const branchOf = { w1: 'B1', w2: 'B2', w3: 'B1' };
  const t = (from, to) => ({ fromWarehouseId: from, toWarehouseId: to });
  it('quien ve todo siempre puede', () => {
    for (const a of ['view', 'create', 'send', 'cancel', 'receive']) expect(canTransferAction(all, t('w2', 'w2'), a, branchOf)).toBe(true);
  });
  it('enviar, cancelar y crear exigen el origen propio', () => {
    for (const a of ['create', 'send', 'cancel']) {
      expect(canTransferAction(lim, t('w1', 'w2'), a, branchOf)).toBe(true);
      expect(canTransferAction(lim, t('w2', 'w1'), a, branchOf)).toBe(false);
    }
  });
  it('recibir exige el destino propio', () => {
    expect(canTransferAction(lim, t('w2', 'w1'), 'receive', branchOf)).toBe(true);
    expect(canTransferAction(lim, t('w1', 'w2'), 'receive', branchOf)).toBe(false);
  });
  it('ver exige origen o destino propio', () => {
    expect(canTransferAction(lim, t('w2', 'w1'), 'view', branchOf)).toBe(true);
    expect(canTransferAction(lim, t('w2', 'w2'), 'view', branchOf)).toBe(false);
  });
});
