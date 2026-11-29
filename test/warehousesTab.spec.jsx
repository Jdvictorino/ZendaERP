import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const data = {
    branches: [{ id: 'b1', name: 'Casa Matriz', isDefault: true, isActive: true, address: { street: 'Calle 1' }, phone: '809' }],
    warehouses: [
        { id: 'w1', name: 'Principal', branchId: 'b1', isDefault: true, isActive: true },
        { id: 'w2', name: 'Tienda', branchId: 'b1', isDefault: false, isActive: true }
    ],
    workWarehouseId: 'w1'
};

vi.mock('../src/api/client.js', () => ({
    warehouses: { list: vi.fn(), create: vi.fn(), update: vi.fn(), createBranch: vi.fn(), updateBranch: vi.fn() }
}));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import toast from 'react-hot-toast';
import { warehouses } from '../src/api/client.js';
import WarehousesTab from '../src/components/settings/WarehousesTab.jsx';

beforeEach(() => { vi.clearAllMocks(); warehouses.list.mockResolvedValue(data); });

describe('WarehousesTab', () => {
    it('lista sucursales y almacenes; el Principal no ofrece Desactivar', async () => {
        render(<WarehousesTab />);
        expect(await screen.findByText('Casa Matriz')).toBeTruthy();
        expect(screen.getByText('Tienda')).toBeTruthy();
        expect(screen.getAllByText('Principal')).toHaveLength(3); // sucursal + almacén + marca
        expect(screen.getAllByText('Desactivar')).toHaveLength(1);
    });

    it('crea un almacén', async () => {
        warehouses.create.mockResolvedValue({ id: 'w3' });
        render(<WarehousesTab />);
        { const el = await screen.findByText('Nuevo almacén'); await act(async () => { fireEvent.click(el); }); }
        fireEvent.change(screen.getByLabelText('Nombre del almacén'), { target: { value: 'Bodega 2' } });
        await act(async () => { fireEvent.click(screen.getByText('Guardar')); });
        await waitFor(() => expect(warehouses.create).toHaveBeenCalledWith({ name: 'Bodega 2', branchId: 'b1' }));
    });

    it('desactivar muestra el error del servidor en un toast', async () => {
        warehouses.update.mockRejectedValue(new Error('No se puede desactivar "Tienda". Tiene existencia.'));
        render(<WarehousesTab />);
        { const el = await screen.findByText('Desactivar'); await act(async () => { fireEvent.click(el); }); }
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se puede desactivar "Tienda". Tiene existencia.'));
        expect(warehouses.update).toHaveBeenCalledWith('w2', { isActive: false });
    });
});
