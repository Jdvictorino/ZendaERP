import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
vi.mock('../src/api/client.js', () => ({ default: { warehouses: { list: vi.fn()
    .mockResolvedValueOnce({ branches: [{ id: 'b1', name: 'A', isActive: true }], activeBranchCount: 1 })
    .mockResolvedValue({ branches: [{ id: 'b1', name: 'A', isActive: true }], activeBranchCount: 3 }) } } }));
import { useBranchScope, rememberUser, storedUserIsLimited } from '../src/hooks/useBranchScope.js';

describe('useBranchScope', () => {
    it('expone activeBranchCount del servidor y recarga al cambiar las sucursales', async () => {
        const { result } = renderHook(() => useBranchScope({ id: 'u1', branchId: 'b1', role: 'manager' }));
        await waitFor(() => expect(result.current.activeBranchCount).toBe(1));
        act(() => { window.dispatchEvent(new Event('zenda:branches-changed')); });
        await waitFor(() => expect(result.current.activeBranchCount).toBe(3));
        expect(result.current.isLimited).toBe(true);
    });
    it('rememberUser reescribe el usuario guardado (checkAuth con /auth/me)', () => {
        try {
            rememberUser({ id: 'u1', role: 'manager', branchId: null });
            expect(storedUserIsLimited()).toBe(false);
            rememberUser({ id: 'u1', role: 'manager', branchId: 'b2' }); // el admin le asignó sucursal
            expect(storedUserIsLimited()).toBe(true);
        } finally { localStorage.removeItem('user'); }
    });
});
