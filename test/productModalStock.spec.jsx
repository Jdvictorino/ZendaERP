import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/api/client.js', () => ({
    default: {
        warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) },
        products: { get: vi.fn().mockResolvedValue({ id: 'p1', stockByWarehouse: [{ warehouseId: 'w1', warehouseName: 'Principal', variantId: null, quantity: 10 }] }) }
    }
}));
import api from '../src/api/client.js';
import ProductModal from '../src/components/modals/ProductModal.jsx';

const existing = { id: 'p1', name: 'Pan', purchasePrice: 5, salePrice: 10, stock: 10, packagings: [] };

const save = async (product, edit) => {
    const onSave = vi.fn();
    render(<ProductModal product={product} products={[]} onClose={() => {}} onSave={onSave} suppliers={[]} categories={[]} />);
    edit();
    fireEvent.submit(document.querySelector('form'));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return onSave.mock.calls[0][0];
};

describe('ProductModal: existencia', () => {
    it('editar nunca manda stock', async () => {
        const sent = await save(existing, () => fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Pan nuevo' } }));
        expect(sent.name).toBe('Pan nuevo');
        expect('stock' in sent).toBe(false);
    });

    it('en edición no hay campo de existencia: muestra el total, el desglose y la nota', async () => {
        render(<ProductModal product={existing} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        expect(document.querySelector('input[name="stock"]')).toBeNull();
        expect(screen.getByText('Existencia total')).toBeTruthy();
        expect(await screen.findByText('Principal')).toBeTruthy();
        expect(screen.getByText('Depósito')).toBeTruthy(); // sin fila: 0
        expect(screen.getByText('Para cambiarla usa Ajustar stock.')).toBeTruthy();
        expect(screen.getByLabelText('Existencia por almacén').textContent).toMatch(/Principal.*10/);
    });

    it('el desglose no suma las filas de variantes', async () => {
        api.products.get.mockResolvedValueOnce({ id: 'p1', stockByWarehouse: [
            { warehouseId: 'w1', variantId: null, quantity: 10 }, { warehouseId: 'w1', variantId: 'v1', quantity: 3 }] });
        render(<ProductModal product={existing} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        await waitFor(() => expect(screen.getByLabelText('Existencia por almacén').textContent).toMatch(/Principal.*10Depósito/));
    });

    it('un kit no muestra existencia ni pide el desglose', async () => {
        api.products.get.mockClear();
        render(<ProductModal product={{ ...existing, id: 'k1', isKit: true, stock: 0 }} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        await act(async () => {});
        expect(screen.queryByText('Existencia total')).toBeNull();
        expect(screen.queryByLabelText('Existencia por almacén')).toBeNull();
        expect(api.products.get).not.toHaveBeenCalled();
    });

    it('un producto nuevo manda stock (existencia inicial)', async () => {
        const sent = await save({}, () => fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Nuevo' } }));
        expect('stock' in sent).toBe(true);
        expect(screen.getByLabelText('Existencia inicial')).toBeTruthy();
    });
});
