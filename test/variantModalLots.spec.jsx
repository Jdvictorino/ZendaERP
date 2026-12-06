import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api/client.js', () => ({
    products: { getVariants: vi.fn().mockResolvedValue({ data: [] }), createVariant: vi.fn(), deleteVariant: vi.fn() }
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
import toast from 'react-hot-toast';
import { products } from '../src/api/client.js';
import VariantModal from '../src/components/modals/VariantModal.jsx';

const fill = () => {
    fireEvent.change(screen.getByPlaceholderText(/Nombre/), { target: { value: 'Rojo' } });
    fireEvent.change(screen.getByLabelText('Precio de venta (sin ITBIS)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Color (hex)'), { target: { value: '#ff0000' } });
    fireEvent.submit(screen.getByPlaceholderText(/Nombre/).closest('form'));
};

describe('VariantModal con lotes', () => {
    it('oculta la existencia inicial, no manda stock y muestra el mensaje del 409', async () => {
        products.createVariant.mockRejectedValueOnce(Object.assign(new Error('Mensaje del servidor'), { status: 409 }));
        render(<VariantModal product={{ id: 'p1', name: 'Yogur', tracksLots: true }} onClose={() => {}} companyProfile={{}} />);
        expect(screen.queryByLabelText('Existencia inicial')).toBeNull();
        expect(screen.getByText('La existencia de esta variante se carga con Ajustar stock, con su lote')).toBeTruthy();
        fill();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Mensaje del servidor'));
        expect(products.createVariant.mock.calls[0][1]).not.toHaveProperty('stock');
    });
});
