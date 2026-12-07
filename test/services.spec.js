// @vitest-environment node
// Servicios (productos con duración y materiales opcionales): kits.js y reglas de products.js.
import { validateKit, planSaleTakes } from '../backend/src/services/kits.js';
import { vi } from 'vitest';
import prisma from '../backend/src/db.js';
import { serviceError, dropDurationUnlessService, attachKits } from '../backend/src/routes/products.js';

const kit = { stock: 0 };
const svc = (over = {}) => ({ isKit: true, isService: true, status: 'active', name: 'Corte', kitComponents: [], ...over });

describe('validateKit con servicio', () => {
  it('una lista vacía es válida', () => {
    expect(validateKit({ kit, components: [], productsById: {}, kitId: 'k', isService: true })).toBeNull();
  });
  it('un servicio no puede ser componente', () => {
    const productsById = { s: { name: 'Corte', isKit: true, isService: true, status: 'active' } };
    expect(validateKit({ kit, components: [{ componentId: 's', quantity: 1 }], productsById, kitId: 'k', isService: true }))
      .toBe('Corte es un kit; un kit no puede contener otro kit.');
  });
  it('un producto con existencia no se convierte en servicio, con el mismo aviso que el kit', () => {
    expect(validateKit({ kit: { stock: 5 }, components: [], productsById: {}, kitId: 'k', isService: true }))
      .toBe('Para convertir el producto en servicio su existencia debe ser 0.');
    expect(validateKit({ kit: { stock: 5 }, components: [{ componentId: 'a', quantity: 1 }], productsById: { a: { name: 'A', status: 'active' } }, kitId: 'k' }))
      .toBe('Para convertir el producto en kit su existencia debe ser 0.');
  });
  it('un kit normal sigue exigiendo componentes', () => {
    expect(validateKit({ kit, components: [], productsById: {}, kitId: 'k' })).toBe('El kit necesita al menos un componente.');
  });
});

describe('planSaleTakes con servicio', () => {
  const sale = [{ productId: 's1', quantity: 2 }];
  it('sin receta no descuenta nada y no da error', () => {
    const r = planSaleTakes(sale, new Map([['s1', svc()]]));
    expect(r.error).toBeUndefined();
    expect(r.plans[0]).toEqual({ kitName: 'Corte', snapshot: [], takes: [] });
  });
  it('un kit normal con receta vacía sigue dando error', () => {
    expect(planSaleTakes(sale, new Map([['s1', svc({ isService: false })]])).error).toBe('El kit "Corte" no tiene componentes.');
  });
  it('con material descuenta por la cantidad vendida', () => {
    const p = svc({ kitComponents: [{ componentId: 'tinte', quantity: 1, component: { status: 'active', name: 'Tinte' } }] });
    expect(planSaleTakes(sale, new Map([['s1', p]])).plans[0].takes).toEqual([{ productId: 'tinte', quantity: 2 }]);
  });
});

describe('serviceError (reglas de la ruta)', () => {
  it('sin duración da 400', () => {
    expect(serviceError(null, { isService: true })).toBe('Indica la duración del servicio (5 a 600 minutos)');
  });
  it('con 30 minutos es válido', () => {
    expect(serviceError(null, { isService: true, durationMinutes: 30 })).toBeNull();
  });
  it('rechaza fracciones, lotes y empaques', () => {
    const ok = { isService: true, durationMinutes: 30 };
    expect(serviceError(null, { ...ok, allowFractions: true })).toMatch(/enteras/);
    expect(serviceError(null, { ...ok, tracksLots: true })).toMatch(/lotes/);
    expect(serviceError(null, ok, [{}])).toMatch(/empaques/);
  });
  it('un servicio no vuelve a producto normal', () => {
    expect(serviceError({ isService: true, durationMinutes: 30 }, { isService: false })).toBe('Un servicio no se puede convertir en producto');
    expect(serviceError({ isService: true, durationMinutes: 30 }, { isKit: false })).toBe('Un servicio no se puede convertir en producto');
  });
  it('un producto normal no se evalúa', () => {
    expect(serviceError(null, { name: 'A' })).toBeNull();
  });
});

describe('ronda de correcciones', () => {
  it('un null explícito en la duración se rechaza aunque el servicio ya tuviera una', () => {
    expect(serviceError({ isService: true, durationMinutes: 30 }, { durationMinutes: null })).toBe('Indica la duración del servicio (5 a 600 minutos)');
    expect(serviceError({ isService: true, durationMinutes: null }, { isService: true, durationMinutes: 30 })).toBeNull();
  });
  it('un producto normal no guarda duración', () => {
    expect(dropDurationUnlessService(null, { durationMinutes: 30 }).durationMinutes).toBeNull();
    expect(dropDurationUnlessService({ isService: false }, { durationMinutes: 30 }).durationMinutes).toBeNull();
    expect(dropDurationUnlessService(null, { isService: true, durationMinutes: 30 }).durationMinutes).toBe(30);
    expect(dropDurationUnlessService({ isService: true }, { durationMinutes: 45 }).durationMinutes).toBe(45);
    expect('durationMinutes' in dropDurationUnlessService(null, { name: 'A' })).toBe(false);
  });
  it('attachKits: un servicio devuelve available null y sus materiales', async () => {
    const findMany = vi.fn().mockResolvedValue([{ kitId: 's', componentId: 'tinte', quantity: 1, component: { name: 'Tinte', stock: 0, status: 'active' } }]);
    const saved = prisma.productComponent;
    prisma.productComponent = { findMany };
    const [r] = await attachKits([{ id: 's', isKit: true, isService: true }]);
    prisma.productComponent = saved;
    expect(r.available).toBeNull();
    expect(r.components).toEqual([{ componentId: 'tinte', quantity: 1, name: 'Tinte' }]);
  });
});
