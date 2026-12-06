import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

const rows = [{ lotId: 'l1', productName: 'Leche', variantName: null, code: 'L-1', expiresAt: '2026-11-01T00:00:00.000Z', daysLeft: -34, warehouseId: 'w1', warehouseName: 'Principal', quantity: 6 }];
vi.mock('../src/api/client.js', () => ({
    lots: { list: vi.fn().mockResolvedValue([]), writeOff: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
    default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [] }) } }
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
import { lots } from '../src/api/client.js';
import ExpiryView from '../src/views/ExpiryView.jsx';

describe('ExpiryView', () => {
    it('filtra por estado y muestra la fila con su vencimiento', async () => {
        lots.list.mockResolvedValue(rows);
        render(<ExpiryView currentUserProfile={{ id: 'u', role: 'admin' }} />);
        expect(await screen.findByText('Leche')).toBeTruthy();
        expect(screen.getByText('01/11/2026')).toBeTruthy();
        expect(screen.getByText('Vencido hace 34 días')).toBeTruthy();
        expect(lots.list).toHaveBeenLastCalledWith({ status: 'vencidos' });
        fireEvent.click(screen.getByText('Por vencer'));
        await waitFor(() => expect(lots.list).toHaveBeenLastCalledWith({ status: 'por-vencer' }));
        fireEvent.click(screen.getByText('Todos'));
        await waitFor(() => expect(lots.list).toHaveBeenLastCalledWith({ status: 'todos' }));
    });

    it('Dar de baja pide confirmar con la cantidad editable y llama a write-off', async () => {
        lots.list.mockResolvedValue(rows);
        render(<ExpiryView currentUserProfile={{ id: 'u', role: 'manager' }} />);
        fireEvent.click(await screen.findByText('Dar de baja'));
        expect(lots.writeOff).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('Cantidad a dar de baja'), { target: { value: '4' } });
        fireEvent.click(screen.getByText('Confirmar baja'));
        await waitFor(() => expect(lots.writeOff).toHaveBeenCalledWith('l1', { warehouseId: 'w1', quantity: 4 }));
    });

    it('un supervisor ve la lista sin acciones; un usuario de sucursal no corrige lotes', async () => {
        lots.list.mockResolvedValue(rows);
        const { unmount } = render(<ExpiryView currentUserProfile={{ id: 'u', role: 'supervisor' }} />);
        await screen.findByText('Leche');
        expect(screen.queryByText('Dar de baja')).toBeNull();
        unmount();
        render(<ExpiryView currentUserProfile={{ id: 'u', role: 'manager', branchId: 'b1' }} />);
        await screen.findByText('Dar de baja');
        expect(screen.queryByText('Corregir lote')).toBeNull();
    });

    it('Corregir lote manda código y vencimiento', async () => {
        lots.list.mockResolvedValue(rows);
        render(<ExpiryView currentUserProfile={{ id: 'u', role: 'admin' }} />);
        fireEvent.click(await screen.findByText('Corregir lote'));
        fireEvent.change(screen.getByLabelText('Vencimiento'), { target: { value: '2026-12-31' } });
        fireEvent.click(screen.getByText('Guardar'));
        await waitFor(() => expect(lots.update).toHaveBeenCalledWith('l1', { code: 'L-1', expiresAt: '2026-12-31' }));
    });
});
