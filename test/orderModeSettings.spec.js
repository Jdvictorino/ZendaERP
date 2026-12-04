import { describe, it, expect } from 'vitest';
import { orderModeError } from '../backend/src/services/orderModes.js';

describe('modo de pedidos en PUT /settings', () => {
  it('acepta un modo habilitado y el actual sin cambios', () => {
    expect(orderModeError({ availableOrderModes: ['craft', 'distributor'] }, 'distributor')).toBeNull();
    expect(orderModeError({}, 'craft')).toBeNull();
  });
  it('acepta el modo ya guardado aunque la licencia no lo liste (empresa antigua)', () => {
    expect(orderModeError({ orderMode: 'distributor' }, 'distributor')).toBeNull();
    expect(orderModeError({ orderMode: 'distributor' }, 'craft')).toBeNull();
  });
  it('rechaza un modo que la licencia no habilita', () => {
    expect(orderModeError({ availableOrderModes: ['craft'] }, 'distributor')).toBe('Ese modo de pedidos no está habilitado para tu licencia');
    expect(orderModeError({}, 'distributor')).toMatch(/no está habilitado/);
  });
});
