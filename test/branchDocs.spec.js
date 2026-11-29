// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { registerBranch, shiftBranch } from '../backend/src/services/branchDocs.js';

const settings = { cash: { registers: [{ id: 'c1', name: 'Caja 1' }, { id: 'c2', name: 'Caja 2', branchId: 'b2' }] } };

describe('registerBranch', () => {
  it('caja con sucursal', () => expect(registerBranch(settings, 'c2', 'main')).toBe('b2'));
  it('caja sin sucursal es de la Principal', () => expect(registerBranch(settings, 'c1', 'main')).toBe('main'));
  it('caja desconocida o sin caja: null', () => {
    expect(registerBranch(settings, 'x', 'main')).toBeNull();
    expect(registerBranch(settings, null, 'main')).toBeNull();
    expect(registerBranch({}, 'c1', 'main')).toBeNull();
  });
});

describe('shiftBranch', () => {
  it('usa la sucursal de la caja', () => expect(shiftBranch({ settings, registerId: 'c2', userBranchId: 'b3', defaultBranchId: 'main' })).toBe('b2'));
  it('sin caja: la del usuario, o la Principal', () => {
    expect(shiftBranch({ settings, userBranchId: 'b3', defaultBranchId: 'main' })).toBe('b3');
    expect(shiftBranch({ settings, defaultBranchId: 'main' })).toBe('main');
  });
});
