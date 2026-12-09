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

describe('ProductModal: impuestos', () => {
    it('conserva 16% al editar y permite marcar el ISC incluido sin cambiar el ITBIS', async () => {
        const onSave = vi.fn();
        render(<ProductModal product={{ id: 'cafe', name: 'Café', taxRate: '16', isTaxable: true, salePrice: 100, variants: [{ id: 'v1' }] }}
            onClose={() => {}} onSave={onSave} suppliers={[]} categories={[]} />);
        expect(screen.getByLabelText('ITBIS').value).toBe('16');
        fireEvent.click(screen.getByLabelText('ISC incluido en el costo'));
        fireEvent.click(screen.getByText('Guardar'));
        await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ taxRate: 16, iscIncluded: true })));
    });
});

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

    it('el desglose incluye la mercancía en tránsito (almacén fuera de la lista)', async () => {
        api.products.get.mockResolvedValueOnce({ id: 'p1', stockByWarehouse: [
            { warehouseId: 'w1', warehouseName: 'Principal', variantId: null, quantity: 6 }, { warehouseId: 'tr', warehouseName: 'En tránsito', variantId: null, quantity: 4 }] });
        render(<ProductModal product={existing} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        await waitFor(() => expect(screen.getByLabelText('Existencia por almacén').textContent).toMatch(/Principal.*6Depósito.*0En tránsito.*4/));
    });

    it('mientras carga dice Cargando y si falla avisa, nunca 0', async () => {
        let fail;
        api.products.get.mockReturnValueOnce(new Promise((_r, rej) => { fail = rej; }));
        render(<ProductModal product={existing} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        expect(screen.getByText('Cargando existencia por almacén…')).toBeTruthy();
        expect(screen.queryByLabelText('Existencia por almacén')).toBeNull();
        await act(async () => { fail(new Error('red')); });
        expect(screen.getByRole('alert').textContent).toBe('No se pudo cargar la existencia por almacén.');
        expect(screen.queryByLabelText('Existencia por almacén')).toBeNull();
    });

    it('con variantes no muestra el desglose del producto: avisa que va por variante', async () => {
        api.products.get.mockClear();
        render(<ProductModal product={{ ...existing, variants: [{ id: 'v1', name: 'Roja' }] }} products={[]} onClose={() => {}} onSave={vi.fn()} suppliers={[]} categories={[]} />);
        await act(async () => {});
        expect(screen.getByText('La existencia de este producto se maneja por variante.')).toBeTruthy();
        expect(screen.queryByLabelText('Existencia por almacén')).toBeNull();
        expect(api.products.get).not.toHaveBeenCalled();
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
        expect(screen.getByText('Entra a tu almacén de trabajo.')).toBeTruthy();
    });
});

describe('ProductModal: lotes', () => {
    it('al crear con lotes manda tracksLots y el lote inicial', async () => {
        const sent = await save(null, () => {
            fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Leche' } });
            fireEvent.change(document.querySelector('input[name="stock"]'), { target: { name: 'stock', value: '6' } });
            fireEvent.click(screen.getByLabelText('Controla lotes y vencimiento'));
            fireEvent.change(screen.getByLabelText('Lote inicial'), { target: { value: 'L-1' } });
            fireEvent.change(screen.getByLabelText('Vencimiento del lote inicial'), { target: { value: '2027-02-01' } });
        });
        expect(sent.tracksLots).toBe(true);
        expect(sent.initialLot).toEqual({ code: 'L-1', expiresAt: '2027-02-01' });
    });

    it('editar sin tocar la casilla no manda tracksLots, y sigue sin mandar stock', async () => {
        const sent = await save({ ...existing, tracksLots: true }, () => fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Otro' } }));
        expect('tracksLots' in sent).toBe(false);
        expect('stock' in sent).toBe(false);
    });
});
