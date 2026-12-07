import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useNavigationItems } from '../src/hooks/useNavigationItems.js';
import { isLimitedUser } from '../src/hooks/useBranchScope.js';

const ids = (role, limited) => renderHook(() => useNavigationItems(role, false, limited)).result.current
    .flatMap((i) => [i, ...(i.children || [])]).map((i) => i.id);
const FINANCE = ['finance-accounts-receivable', 'finance-accounts-payable', 'finance-expenses', 'finance-fiscal-management', 'finance-accounting'];

describe('menú de usuario de sucursal', () => {
    it('"Fila" sale solo con el módulo del salón', () => {
        const on = (salonOn) => renderHook(() => useNavigationItems('manager', false, false, salonOn)).result.current.map((i) => i.id);
        expect(on(false)).not.toContain('salon-queue');
        expect(on(true)).toContain('salon-queue');
        expect(on(false)).not.toContain('salon-agenda');
        expect(on(true)).toContain('salon-agenda');
    });
    it('un gerente limitado no ve las pantallas financieras y uno sin sucursal sí', () => {
        const limited = ids('manager', true);
        FINANCE.filter((f) => f !== 'finance-accounting').forEach((f) => expect(limited).not.toContain(f));
        expect(limited).toContain('products');
        const open = ids('manager', false);
        FINANCE.filter((f) => f !== 'finance-accounting').forEach((f) => expect(open).toContain(f));
    });
    it('un limitado no ve Configuración; uno sin sucursal sí', () => {
        expect(ids('manager', true)).not.toContain('settings');
        expect(ids('manager', false)).toContain('settings');
    });
    it('isLimitedUser', () => {
        expect(isLimitedUser({ branchId: 'b1', role: 'manager' })).toBe(true);
        expect(isLimitedUser({ branchId: 'b1', role: 'admin' })).toBe(false);
        expect(isLimitedUser({ branchId: 'b1', role: 'manager', isAdmin: true })).toBe(false);
        expect(isLimitedUser({ branchId: null, role: 'manager' })).toBe(false);
        expect(isLimitedUser(null)).toBe(false);
    });
});
