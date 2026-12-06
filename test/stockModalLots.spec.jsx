import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/api/client.js', () => ({
    default: {
        warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }], workWarehouseId: 'w1' }) },
        products: { get: vi.fn().mockResolvedValue({ id: 'p1', stockByWarehouse: [{ warehouseId: 'w1', variantId: null, quantity: 5, lots: [{ lotId: 'l1', code: 'V-1', expiresAt: '2026-01-01', quantity: 5, expired: true }] }] }) }
    }
}));
import api from '../src/api/client.js';
import StockModal from '../src/components/modals/StockModal.jsx';

const product = { id: 'p1', name: 'Leche', stock: 5, tracksLots: true };

describe('StockModal con lotes', () => {
    it('una entrada manda el lote nuevo con su vencimiento', async () => {
        const onSave = vi.fn();
        render(<StockModal product={product} onClose={() => {}} onSave={onSave} />);
        await waitFor(() => expect(screen.getByLabelText('Almacén').value).toBe('w1'));
        fireEvent.change(screen.getByLabelText('Código del lote'), { target: { value: 'N-9' } });
        fireEvent.change(screen.getByLabelText('Vencimiento del lote'), { target: { value: '2027-05-01' } });
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(onSave).toHaveBeenCalledWith(1, 'Ajuste manual de stock', 'w1', { lot: { code: 'N-9', expiresAt: '2027-05-01' } }));
    });

    it('una salida reparte sola o elige un lote vencido marcado', async () => {
        const onSave = vi.fn();
        render(<StockModal product={product} onClose={() => {}} onSave={onSave} />);
        await waitFor(() => expect(screen.getByLabelText('Almacén').value).toBe('w1'));
        fireEvent.change(screen.getByLabelText('Cantidad a Añadir'), { target: { value: '-2' } });
        expect(await screen.findByText('V-1 (vencido) · 5')).toBeTruthy();
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(onSave).toHaveBeenCalledWith(-2, 'Ajuste manual de stock', 'w1', undefined));
        fireEvent.change(screen.getByLabelText('Lote de la salida'), { target: { value: 'l1' } });
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(-2, 'Ajuste manual de stock', 'w1', { lotId: 'l1' }));
    });

    it('con variantes elige la variante, ve solo sus lotes y manda variantId', async () => {
        api.products.get.mockResolvedValueOnce({ id: 'p1', stockByWarehouse: [
            { warehouseId: 'w1', variantId: 'v1', quantity: 2, lots: [{ lotId: 'a', code: 'ROJO-1', expiresAt: '2027-01-01', quantity: 2, expired: false }] },
            { warehouseId: 'w1', variantId: 'v2', quantity: 3, lots: [{ lotId: 'b', code: 'AZUL-1', expiresAt: '2027-01-01', quantity: 3, expired: false }] }] });
        const onSave = vi.fn();
        render(<StockModal product={{ ...product, variants: [{ id: 'v1', name: 'Rojo' }, { id: 'v2', name: 'Azul' }] }} onClose={() => {}} onSave={onSave} />);
        await waitFor(() => expect(screen.getByLabelText('Almacén').value).toBe('w1'));
        fireEvent.change(screen.getByLabelText('Variante'), { target: { value: 'v2' } });
        fireEvent.change(screen.getByLabelText('Cantidad a Añadir'), { target: { value: '-1' } });
        expect(await screen.findByText('AZUL-1 · 3')).toBeTruthy();
        expect(screen.queryByText('ROJO-1 · 2')).toBeNull();
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(onSave).toHaveBeenCalledWith(-1, 'Ajuste manual de stock', 'w1', { variantId: 'v2' }));
    });

    it('un producto con lotes no acepta cantidad 0', async () => {
        const onSave = vi.fn();
        render(<StockModal product={product} onClose={() => {}} onSave={onSave} />);
        fireEvent.change(screen.getByLabelText('Cantidad a Añadir'), { target: { value: '0' } });
        fireEvent.click(screen.getByText('Confirmar'));
        expect((await screen.findByRole('alert')).textContent).toBe('La cantidad no puede ser 0.');
        expect(onSave).not.toHaveBeenCalled();
    });
});
