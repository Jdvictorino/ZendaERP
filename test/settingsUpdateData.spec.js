import { describe, it, expect, vi } from 'vitest';
import router, { companyUpdateData, settingsFields, mergeCash } from '../backend/src/routes/settings.js';
import { DEFAULT_CUSTOMER_CATEGORIES } from '../backend/src/services/categoryPrices.js';

describe('companyUpdateData', () => {
  it('un guardado parcial no toca las columnas de la empresa', () => {
    expect(companyUpdateData({ withholdings: [] })).toEqual({});
  });
  it('el cuerpo completo escribe todo como antes', () => {
    const d = companyUpdateData({ companyName: 'ACME', rnc: '', phone: '809', address: { street: 'C1', city: 'SD' }, currency: '', email: 'a@b.c', logoUrl: 'x.png' });
    expect(d).toEqual({ name: 'ACME', rnc: null, phone: '809', address: 'C1, SD', currency: 'DOP', email: 'a@b.c', logoUrl: 'x.png' });
  });
  it('collectionReminders vive en settings: no toca las columnas de la empresa', () => {
    expect(companyUpdateData({ collectionReminders: { auto: true, stages: [0] } })).toEqual({});
  });
  it('un PUT sin collectionReminders no lo escribe', () => {
    expect(companyUpdateData({ name: 'ACME' })).not.toHaveProperty('collectionReminders');
  });
});

describe('ajustes y usuarios de sucursal', () => {
  const route = (path) => router.stack.find((l) => l.route?.path === path && l.route.methods.put).route;
  it.each(['/', '/collection-reminders'])('PUT %s rechaza a un limitado antes de guardar', (path) => {
    const deny = route(path).stack.at(-2).handle;
    const res = { status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    const next = vi.fn();
    deny({ user: { role: 'manager', isAdmin: false, branchId: 'b1' } }, res, next);
    expect(res.code).toBe(403);
    expect(next).not.toHaveBeenCalled();
    deny({ user: { role: 'manager', isAdmin: false, branchId: null } }, res, next);
    expect(next).toHaveBeenCalled();
  });
});

describe('settingsFields (respuesta de GET y PUT)', () => {
  it('una empresa sin nada guardado recibe los valores por defecto, no vacíos', () => {
    const f = settingsFields({});
    expect(f.customerCategories).toEqual(DEFAULT_CUSTOMER_CATEGORIES);
    expect(f.pricing).toEqual({ categoryDiscounts: {}, maxDiscountPercent: 5 });
    expect(f.cash).toEqual({ tolerance: 0, requireSupervisorBeyondTolerance: true, registers: [], printing: { mode: 'html', printerName: '' } });
  });
});

describe('mergeCash (PUT con cash)', () => {
  const saved = { tolerance: 5, requireSupervisorBeyondTolerance: false, registers: [{ id: 'REG-1', branchId: 'b1' }], printing: { mode: 'html', printerName: '' } };
  it('guardar solo la impresora no cambia las cajas ni la tolerancia', () => {
    const out = mergeCash(saved, { printing: { mode: 'escpos', printerName: 'EPSON' } });
    expect(out.registers).toEqual(saved.registers);
    expect(out.tolerance).toBe(5);
    expect(out.printing).toEqual({ mode: 'escpos', printerName: 'EPSON' });
  });
  it('guardar las cajas conserva la impresora', () => {
    expect(mergeCash(saved, { tolerance: 0, registers: [] }).printing).toEqual(saved.printing);
  });
  it('un cash vacío (o sin nada guardado) no borra nada', () => {
    expect(mergeCash(saved, {})).toEqual(saved);
    expect(mergeCash(undefined, { tolerance: 1 })).toEqual({ tolerance: 1 });
  });
});
