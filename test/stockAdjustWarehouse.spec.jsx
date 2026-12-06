import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

const data = {
    '/products': [{ id: 'p1', name: 'Pan', unit: 'unidad', salePrice: 100, purchasePrice: 50, stock: 10, status: 'active', packagings: [], variants: [] }],
    '/suppliers': [], '/categories': []
};
vi.mock('../src/hooks/useApi.js', () => ({
    useApiCrud: (endpoint) => ({ data: data[endpoint], refetch: vi.fn(), loading: false, create: vi.fn(), update: vi.fn(), remove: vi.fn() })
}));
vi.mock('../src/api/client.js', () => ({
    default: {
        warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) },
        products: { get: vi.fn().mockResolvedValue({ id: 'p1', stockByWarehouse: [{ warehouseId: 'w2', variantId: null, quantity: 4 }] }), adjustStock: vi.fn().mockResolvedValue({}) }
    }
}));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import toast from 'react-hot-toast';
import api from '../src/api/client.js';
import ProductsViewSQL from '../src/views/ProductsViewSQL.jsx';

describe('Ajustar stock por almacén', () => {
    it('manda el warehouseId elegido a adjustStock y muestra la existencia de ese almacén', async () => {
        render(<ProductsViewSQL companyProfile={{}} isMasterUser />);
        fireEvent.click((await screen.findAllByLabelText('Ajustar Stock'))[0]);
        const sel = await screen.findByLabelText('Almacén');
        await waitFor(() => expect(sel.value).toBe('w1'));
        fireEvent.change(sel, { target: { value: 'w2' } });
        expect(await screen.findByText('4')).toBeTruthy();
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(api.products.adjustStock).toHaveBeenCalledWith('p1', 1, 'Ajuste manual de stock', 'w2'));
    });

    it('muestra el mensaje del servidor cuando responde 409 (lote repetido o vencido)', async () => {
        api.products.adjustStock.mockRejectedValueOnce(Object.assign(new Error('El lote X ya existe con vencimiento 01/01/2027'), { status: 409 }));
        render(<ProductsViewSQL companyProfile={{}} isMasterUser />);
        fireEvent.click((await screen.findAllByLabelText('Ajustar Stock'))[0]);
        await screen.findByLabelText('Almacén');
        fireEvent.click(screen.getByText('Confirmar'));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('El lote X ya existe con vencimiento 01/01/2027'));
    });
});
