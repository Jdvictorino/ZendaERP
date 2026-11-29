import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/api/client.js', () => ({
    default: { warehouses: { list: () => new Promise(() => {}) }, products: { get: () => new Promise(() => {}) } }
}));
import ProductModal from '../src/components/modals/ProductModal.jsx';
import { catalogEntries, kitUnavailable } from '../src/views/pos/catalogEntries.js';

const products = [
    { id: 'kit', name: 'Combo viejo', isKit: true, status: 'active', variants: [] },
    { id: 'self', name: 'Producto actual', status: 'active', variants: [] },
    { id: 'var', name: 'Camisa', status: 'active', variants: [{ id: 'v1' }] },
    { id: 'off', name: 'Pan inactivo', status: 'inactive', variants: [] },
    { id: 'pan', name: 'Pan', status: 'active', variants: [], allowFractions: false },
    { id: 'queso', name: 'Queso', status: 'active', variants: [], allowFractions: true },
];

const open = (onSave = vi.fn(), product = { id: 'self', name: 'Producto actual', purchasePrice: 0, salePrice: 10, stock: 0, packagings: [] }) => {
    render(<ProductModal product={product} products={products} onClose={() => {}} onSave={onSave} suppliers={[]} categories={[]} />);
    return onSave;
};

describe('ProductModal: kits', () => {
    it('la casilla muestra el editor y oculta los empaques', () => {
        open();
        expect(screen.getByText('Empaques')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        expect(screen.getByPlaceholderText('Buscar componente...')).toBeTruthy();
        expect(screen.queryByText('Empaques')).toBeNull();
    });

    it('el buscador no ofrece kits, variantes, el mismo producto ni inactivos', () => {
        open();
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        fireEvent.focus(screen.getByPlaceholderText('Buscar componente...'));
        const names = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
        expect(names).toEqual(['Pan', 'Queso']);
    });

    it('guarda isKit y components con cantidad 2', async () => {
        const onSave = open();
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        const search = screen.getByPlaceholderText('Buscar componente...');
        fireEvent.focus(search);
        fireEvent.click(screen.getByText('Pan'));
        fireEvent.change(screen.getByLabelText('Cantidad de Pan'), { target: { value: '2' } });
        fireEvent.submit(search.closest('form'));
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        const sent = onSave.mock.calls[0][0];
        expect(sent.isKit).toBe(true);
        expect(sent.components).toEqual([{ componentId: 'pan', quantity: 2 }]);
    });

    it('un kit existente carga su receta', () => {
        open(vi.fn(), { id: 'k', name: 'Combo', isKit: true, purchasePrice: 0, salePrice: 10, stock: 0, components: [{ componentId: 'pan', quantity: 2, name: 'Pan' }] });
        expect((screen.getByLabelText('Cantidad de Pan')).value).toBe('2');
    });
});

describe('POS: kits', () => {
    const kit = { id: 'k', name: 'Combo', isKit: true, salePrice: 100, unit: 'unidad', stock: 0, available: 3 };
    it('el catálogo usa el disponible en lugar de la existencia', () => {
        expect(catalogEntries([kit])[0].stock).toBe(3);
    });
    it('no deja agregar un kit con disponible 0', () => {
        expect(kitUnavailable(catalogEntries([{ ...kit, available: 0 }])[0])).toBe('Sin existencia de componentes');
        expect(kitUnavailable(catalogEntries([kit])[0])).toBeNull();
        expect(kitUnavailable({ id: 'x', stock: 0 })).toBeNull();
    });
});

describe('ProductModal: kits, ronda 1', () => {
    it('al convertir no manda stock y avisa si hay existencia o empaques', () => {
        const onSave = open(vi.fn(), { id: 'self', name: 'P', purchasePrice: 0, salePrice: 10, stock: 5, packagings: [{ id: 'k', name: 'Caja', factor: 6, unitCode: 6 }] });
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        expect(screen.getByText(/Este producto tiene existencia; déjala en 0/)).toBeTruthy();
        expect(screen.getByText(/Este producto tiene empaques; quítalos/)).toBeTruthy();
        expect(document.querySelector('input[name="stock"]')).toBeNull(); // en edición la existencia no se edita
        expect(onSave).not.toHaveBeenCalled();
    });

    it('no guarda un kit sin componentes ni con cantidad inválida', async () => {
        const onSave = open();
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        const search = screen.getByPlaceholderText('Buscar componente...');
        fireEvent.submit(search.closest('form'));
        fireEvent.focus(search);
        fireEvent.click(screen.getByText('Pan'));
        fireEvent.change(screen.getByLabelText('Cantidad de Pan'), { target: { value: '1.5' } });
        expect(screen.getByText('Este producto se vende solo en cantidades enteras.')).toBeTruthy();
        fireEvent.submit(search.closest('form'));
        await new Promise((r) => setTimeout(r, 20));
        expect(onSave).not.toHaveBeenCalled();
    });

    it('el costo de compra no es obligatorio en un kit', () => {
        open();
        const input = document.querySelector('input[name="purchasePrice"]');
        expect(input.required).toBe(true);
        fireEvent.click(screen.getByLabelText('Es un kit (combo)'));
        expect(input.required).toBe(false);
    });
});
