import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const wh = {
    branches: [{ id: 'b1', name: 'Casa Matriz' }],
    warehouses: [
        { id: 'w1', name: 'Principal', branchId: 'b1', isActive: true },
        { id: 'w2', name: 'Tienda', branchId: 'b1', isActive: true }
    ],
    workWarehouseId: 'w1'
};
const draft = {
    id: 't1', number: 4, status: 'borrador', fromWarehouseName: 'Principal', toWarehouseName: 'Tienda', createdAt: '2026-11-01T10:00:00Z',
    lines: [{ id: 'l1', productId: 'p1', name: 'Aceite', quantity: 3, unit: 'unidad' }]
};

vi.mock('../src/api/client.js', () => ({
    stockTransfers: { list: vi.fn(), get: vi.fn(), create: vi.fn(), send: vi.fn(), receive: vi.fn(), cancel: vi.fn() },
    warehouses: { list: vi.fn() },
    products: { list: vi.fn() },
    default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [] }) } } // lo usa el filtro de sucursal
}));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import { stockTransfers, warehouses, products } from '../src/api/client.js';
import StockTransfersView from '../src/views/StockTransfersView.jsx';
import { useNavigationItems } from '../src/hooks/useNavigationItems.js';

beforeEach(() => {
    vi.clearAllMocks();
    warehouses.list.mockResolvedValue(wh);
    products.list.mockResolvedValue({ data: [
        { id: 'p1', name: 'Aceite', code: 'A1', status: 'active' },
        { id: 'p2', name: 'Camisa', code: 'C1', status: 'active', variants: [{ id: 'v1', name: 'Roja' }] },
        { id: 'p3', name: 'Kit regalo', isKit: true }
    ] });
});

describe('StockTransfersView', () => {
    it('un usuario de sucursal elige el destino entre todos los almacenes', async () => {
        warehouses.list.mockResolvedValue({ ...wh, allWarehouses: [{ id: 'w1', name: 'Principal', branchName: 'Casa Matriz' }, { id: 'w9', name: 'Bodega Norte', branchName: 'Norte' }] });
        stockTransfers.list.mockResolvedValue([]);
        render(<StockTransfersView currentUserProfile={{ role: 'supervisor' }} />);
        { const el = await screen.findByText('Nueva transferencia'); await act(async () => { fireEvent.click(el); }); }
        await screen.findByLabelText('Destino');
        expect(screen.getByRole('option', { name: 'Bodega Norte (Norte)' })).toBeTruthy();
        expect(screen.getByLabelText('Origen').textContent).not.toContain('Bodega Norte');
    });
    it('quien ve todo ve la sucursal de cada destino (con más de una sucursal)', async () => {
        warehouses.list.mockResolvedValue({ ...wh, branches: [...wh.branches, { id: 'b2', name: 'Norte' }],
            warehouses: [...wh.warehouses, { id: 'w9', name: 'Bodega Norte', branchId: 'b2', isActive: true }] });
        stockTransfers.list.mockResolvedValue([]);
        render(<StockTransfersView currentUserProfile={{ role: 'admin' }} />);
        { const el = await screen.findByText('Nueva transferencia'); await act(async () => { fireEvent.click(el); }); }
        await screen.findByLabelText('Destino');
        expect(screen.getByRole('option', { name: 'Bodega Norte (Norte)' })).toBeTruthy();
        expect(screen.getByRole('option', { name: 'Tienda (Casa Matriz)' })).toBeTruthy();
    });
    it('una transferencia nueva manda origen, destino y líneas', async () => {
        stockTransfers.list.mockResolvedValue([]);
        stockTransfers.create.mockResolvedValue({ ...draft });
        stockTransfers.get.mockResolvedValue(draft);
        render(<StockTransfersView currentUserProfile={{ role: 'supervisor' }} />);
        { const el = await screen.findByText('Nueva transferencia'); await act(async () => { fireEvent.click(el); }); }
        await screen.findByLabelText('Origen');
        fireEvent.change(screen.getByLabelText('Origen'), { target: { value: 'w1' } });
        fireEvent.change(screen.getByLabelText('Destino'), { target: { value: 'w2' } });
        fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'a' } });
        expect(screen.queryByText('Kit regalo')).toBeNull();
        fireEvent.click(await screen.findByText('Aceite'));
        fireEvent.change(screen.getByLabelText('Cantidad de Aceite'), { target: { value: '3' } });
        await act(async () => { fireEvent.click(screen.getByText('Guardar borrador')); });
        await waitFor(() => expect(stockTransfers.create).toHaveBeenCalledWith({
            fromWarehouseId: 'w1', toWarehouseId: 'w2', lines: [{ productId: 'p1', quantity: 3 }]
        }));
    });

    it('un producto con variantes se elige por variante', async () => {
        stockTransfers.list.mockResolvedValue([]);
        render(<StockTransfersView currentUserProfile={{ role: 'supervisor' }} />);
        { const el = await screen.findByText('Nueva transferencia'); await act(async () => { fireEvent.click(el); }); }
        fireEvent.change(await screen.findByLabelText('Buscar producto'), { target: { value: 'cam' } });
        expect(await screen.findByText('Camisa – Roja')).toBeTruthy();
    });

    it('Enviar llama send tras confirmar', async () => {
        stockTransfers.list.mockResolvedValue([draft]);
        stockTransfers.get.mockResolvedValue(draft);
        stockTransfers.send.mockResolvedValue({ ...draft, status: 'enviada' });
        render(<StockTransfersView currentUserProfile={{ role: 'supervisor' }} />);
        { const el = await screen.findByText('#4'); await act(async () => { fireEvent.click(el); }); }
        { const el = await screen.findByText('Enviar'); await act(async () => { fireEvent.click(el); }); }
        await waitFor(() => expect(stockTransfers.send).toHaveBeenCalledWith('t1'));
    });

    it('Cancelar borrador solo para admin y gerente', async () => {
        stockTransfers.list.mockResolvedValue([draft]);
        stockTransfers.get.mockResolvedValue(draft);
        const { unmount } = render(<StockTransfersView currentUserProfile={{ role: 'supervisor' }} />);
        { const el = await screen.findByText('#4'); await act(async () => { fireEvent.click(el); }); }
        await screen.findByText('Enviar');
        expect(screen.queryByText('Cancelar transferencia')).toBeNull();
        unmount();
        render(<StockTransfersView currentUserProfile={{ role: 'manager' }} />);
        { const el = await screen.findByText('#4'); await act(async () => { fireEvent.click(el); }); }
        expect(await screen.findByText('Cancelar transferencia')).toBeTruthy();
    });
});

describe('menú', () => {
    const labels = (role) => renderHook(() => useNavigationItems(role, false)).result.current
        .flatMap((i) => [i, ...(i.children || [])]).map((i) => i.label);
    it('Transferencias para supervisor y no para cajero', () => {
        expect(labels('supervisor')).toContain('Transferencias');
        expect(labels('cashier')).not.toContain('Transferencias');
    });
});
