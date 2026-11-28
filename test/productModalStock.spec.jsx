import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/api/client.js', () => ({ default: {} }));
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
    it('editar solo el nombre no manda stock', async () => {
        const sent = await save(existing, () => fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Pan nuevo' } }));
        expect(sent.name).toBe('Pan nuevo');
        expect('stock' in sent).toBe(false);
    });

    it('cambiar la existencia a 12 manda stock: 12', async () => {
        const sent = await save(existing, () => fireEvent.change(document.querySelector('input[name="stock"]'), { target: { name: 'stock', value: '12' } }));
        expect(Number(sent.stock)).toBe(12);
    });

    it('un producto nuevo manda stock', async () => {
        const sent = await save({}, () => fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Nuevo' } }));
        expect('stock' in sent).toBe(true);
    });
});
