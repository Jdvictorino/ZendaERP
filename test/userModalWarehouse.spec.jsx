import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api/client.js', () => ({
    default: {
        put: vi.fn().mockResolvedValue({}),
        post: vi.fn(),
        warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }, { id: 'viejo', name: 'Viejo', isActive: false }] }) }
    }
}));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import api from '../src/api/client.js';
import UserModal from '../src/components/modals/UserModal.jsx';

const cashier = (warehouseId) => ({ id: 'u2', firstName: 'Ana', lastName: 'Pérez', role: 'cashier', warehouseId });
const open = (user) => render(<UserModal adminUser={{ id: 'u1' }} currentUserUid="u1" userToEdit={user} onClose={() => {}} companyProfile={{ name: 'Tienda' }} />);
const saved = async () => {
    fireEvent.submit(document.querySelector('form'));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    return api.put.mock.calls[0][1];
};

beforeEach(() => { api.put.mockClear(); });

describe('UserModal: almacén de trabajo', () => {
    it('con un almacén desactivado lo muestra como Principal y guarda sin warehouseId', async () => {
        open(cashier('viejo'));
        const sel = screen.getByLabelText('Almacén de trabajo');
        await waitFor(() => expect(sel.value).toBe(''));
        expect('warehouseId' in await saved()).toBe(false);
    });

    it('sin cambiar el almacén no lo manda', async () => {
        open(cashier('w2'));
        await waitFor(() => expect(screen.getByLabelText('Almacén de trabajo').value).toBe('w2'));
        expect('warehouseId' in await saved()).toBe(false);
    });

    it('si lo cambia, manda el nuevo', async () => {
        open(cashier('viejo'));
        const sel = screen.getByLabelText('Almacén de trabajo');
        await screen.findByText('Depósito');
        fireEvent.change(sel, { target: { name: 'warehouseId', value: 'w2' } });
        expect((await saved()).warehouseId).toBe('w2');
    });
});
