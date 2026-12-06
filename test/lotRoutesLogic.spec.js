import { describe, it, expect } from 'vitest';
import { splitReceiptLots, tracksLotsError, lotStatus, daysLeft, expiryWarningDays } from '../backend/src/services/lots.js';

describe('splitReceiptLots', () => {
  const ok = [{ code: 'A', expiresAt: '2027-01-10', quantity: 36 }, { code: 'B', expiresAt: '2027-02-10', quantity: 24 }];
  it('las cantidades van en unidad base y la suma debe ser la cantidad base de la línea', () => {
    const r = splitReceiptLots(ok, 60);
    expect(r.error).toBeUndefined();
    expect(r.parts.map((p) => p.baseQuantity)).toEqual([36, 24]);
  });
  it('rechaza si la suma no es lo recibido', () => {
    expect(splitReceiptLots(ok, 61).error).toMatch(/suma/);
  });
  it('sin fracciones rechaza una cantidad decimal; con fracciones la acepta', () => {
    const half = [{ code: 'A', expiresAt: '2027-01-10', quantity: 1.5 }];
    expect(splitReceiptLots(half, 1.5).error).toBeTruthy();
    expect(splitReceiptLots(half, 1.5, { allowFractions: true }).error).toBeUndefined();
  });
  it('exige código y vencimiento válido en cada lote', () => {
    expect(splitReceiptLots([{ code: 'A', quantity: 1 }], 1).error).toMatch(/vencimiento/);
    expect(splitReceiptLots([{ code: '', expiresAt: '2027-01-10', quantity: 1 }], 1).error).toMatch(/código/);
    expect(splitReceiptLots([{ code: 'A', expiresAt: '2027-02-30', quantity: 1 }], 1).error).toMatch(/vencimiento/);
  });
  it('sin lotes da error', () => {
    expect(splitReceiptLots(undefined, 1).error).toMatch(/lotes/);
    expect(splitReceiptLots([], 1).error).toMatch(/lotes/);
  });
});

describe('tracksLotsError', () => {
  it('un kit no controla lotes', () => {
    expect(tracksLotsError({ isKit: true, was: false, next: true, lotStock: 0 })).toBe('Un kit no puede controlar lotes');
  });
  it('apagar con existencia en lotes pide ajustar a 0', () => {
    expect(tracksLotsError({ isKit: false, was: true, next: false, lotStock: 4 })).toBe('Este producto tiene existencia en lotes; ajústala a 0 antes');
  });
  it('apagar sin lotes, encender y no cambiar pasan', () => {
    expect(tracksLotsError({ isKit: false, was: true, next: false, lotStock: 0 })).toBeNull();
    expect(tracksLotsError({ isKit: false, was: false, next: true, lotStock: 0 })).toBeNull();
    expect(tracksLotsError({ isKit: false, was: true, next: true, lotStock: 9 })).toBeNull();
  });
});

describe('lotStatus', () => {
  const t = '2026-12-05';
  it('clasifica vencido, por vencer y vigente', () => {
    expect(lotStatus('2026-12-04', t, 30)).toBe('vencido');
    expect(lotStatus('2026-12-05', t, 30)).toBe('por-vencer');
    expect(lotStatus('2027-01-04', t, 30)).toBe('por-vencer');
    expect(lotStatus('2027-01-05', t, 30)).toBe('vigente');
  });
  it('daysLeft y días por defecto', () => {
    expect(daysLeft(new Date('2026-12-10'), t)).toBe(5);
    expect(daysLeft('2026-12-01', t)).toBe(-4);
    expect(expiryWarningDays({})).toBe(30);
    expect(expiryWarningDays({ inventory: { expiryWarningDays: 15 } })).toBe(15);
  });
});
