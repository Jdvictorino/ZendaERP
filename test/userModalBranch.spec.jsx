import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api/client.js', () => ({
    default: {
        put: vi.fn().mockResolvedValue({}),
        post: vi.fn().mockResolvedValue({}),
        warehouses: { list: vi.fn().mockResolvedValue({
            branches: [{ id: 'b1', name: 'Principal', isActive: true }, { id: 'b2', name: 'Norte', isActive: true }, { id: 'b3', name: 'Cerrada', isActive: false }],
            warehouses: [
                { id: 'w1', name: 'Almacén Principal', branchId: 'b1', isActive: true },
                { id: 'w2', name: 'Almacén Norte', branchId: 'b2', isActive: true },
            ],
        }) }
    }
}));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import api from '../src/api/client.js';
import UserModal from '../src/components/modals/UserModal.jsx';

const open = (user) => render(<UserModal adminUser={{ id: 'u1' }} currentUserUid="u1" userToEdit={user} onClose={() => {}} companyProfile={{ name: 'Tienda' }} />);
const submit = () => fireEvent.submit(document.querySelector('form'));
const set = (name, value) => fireEvent.change(document.querySelector(`[name=${name}]`), { target: { name, value } });
beforeEach(() => { api.put.mockClear(); api.post.mockClear(); });

describe('UserModal: sucursal', () => {
    it('ofrece Todas y solo las sucursales activas', async () => {
        open({ id: 'u2', firstName: 'Ana', lastName: 'P', role: 'cashier' });
        await screen.findByRole('option', { name: 'Norte' });
        const opts = [...screen.getByLabelText('Sucursal').options].map((o) => o.text);
        expect(opts).toEqual(['Todas', 'Principal', 'Norte']);
    });

    it('al crear manda la sucursal elegida', async () => {
        open(null);
        await screen.findByRole('option', { name: 'Norte' });
        set('branchId', 'b2');
        set('email', 'a@b.com'); set('password', 'tres palmas junto al mar'); set('confirmPassword', 'tres palmas junto al mar');
        set('firstName', 'Ana'); set('lastName', 'P'); set('cargo', 'Cajero');
        submit();
        await waitFor(() => expect(api.post).toHaveBeenCalled());
        expect(api.post.mock.calls[0][1].branchId).toBe('b2');
    });

    it('al editar solo manda branchId si cambió, y null para Todas', async () => {
        open({ id: 'u2', firstName: 'Ana', lastName: 'P', role: 'cashier', branchId: 'b2' });
        const sel = await screen.findByLabelText('Sucursal');
        await waitFor(() => expect(sel.value).toBe('b2'));
        submit();
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect('branchId' in api.put.mock.calls[0][1]).toBe(false);
        set('branchId', '');
        submit();
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
        expect(api.put.mock.calls[1][1].branchId).toBeNull();
    });

    it('el almacén de trabajo se limita a la sucursal elegida', async () => {
        open({ id: 'u2', firstName: 'Ana', lastName: 'P', role: 'cashier', branchId: 'b2', warehouseId: 'w2' });
        await screen.findByRole('option', { name: 'Almacén Norte' });
        expect(screen.queryByRole('option', { name: 'Almacén Principal' })).toBeNull();
        set('branchId', '');
        expect(screen.getByRole('option', { name: 'Almacén Principal' })).toBeTruthy();
    });
});
