import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api/client.js', async (orig) => {
    const real = await orig();
    const products = { ...real.products, getVariants: vi.fn(), createVariant: vi.fn(), updateVariant: vi.fn(), deleteVariant: vi.fn() };
    return { ...real, products, default: { ...real.default, products } };
});
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));
const refetch = vi.fn();
vi.mock('../src/hooks/useApi.js', () => ({
    useApiCrud: (path) => ({
        data: path === '/products' ? [
            { id: 'p1', name: 'Camisa', status: 'active', stock: 5, salePrice: 10 },
            { id: 'k1', name: 'Combo', status: 'active', isKit: true, available: 2, salePrice: 20 },
        ] : [],
        loading: false, error: null, refetch, create: vi.fn(), update: vi.fn(), remove: vi.fn(),
    }),
}));
import toast from 'react-hot-toast';
import { products } from '../src/api/client.js';
import VariantModal from '../src/components/modals/VariantModal.jsx';
import ProductsViewSQL from '../src/views/ProductsViewSQL.jsx';

const rojo = { id: 'v1', name: 'Rojo', salePrice: 12, stock: 3, imageUrl: '', attributes: { color: '#ff0000' } };
beforeEach(() => { vi.clearAllMocks(); products.getVariants.mockResolvedValue({ data: [rojo] }); });

const fill = (color) => {
    fireEvent.change(screen.getByLabelText('Nombre del color'), { target: { value: 'Azul' } });
    fireEvent.change(screen.getByLabelText('Precio de venta (sin ITBIS)'), { target: { value: '10' } });
    if (color) fireEvent.change(screen.getByLabelText('Color (hex)'), { target: { value: color } });
    fireEvent.submit(screen.getByLabelText('Nombre del color').closest('form'));
};

describe('Variantes de color', () => {
    it('el botón Variantes sale en un producto normal y no en un kit', () => {
        render(<ProductsViewSQL companyProfile={{}} isMasterUser />);
        expect(screen.getAllByLabelText('Variantes de Camisa').length).toBeGreaterThan(0);
        expect(screen.queryByLabelText('Variantes de Combo')).toBeNull();
    });

    it('crear manda attributes.color en hex', async () => {
        products.createVariant.mockResolvedValue({ id: 'v2', name: 'Azul', salePrice: 10, stock: 0, attributes: { color: '#0000ff' } });
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} />);
        fill('#0000FF');
        await waitFor(() => expect(products.createVariant).toHaveBeenCalled());
        expect(products.createVariant.mock.calls[0][1].attributes.color).toBe('#0000ff');
    });

    it('un hex inválido muestra el error y no guarda', () => {
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} />);
        fill('rojo');
        expect(screen.getByText('El color debe ser un hex válido (#RRGGBB)')).toBeTruthy();
        expect(products.createVariant).not.toHaveBeenCalled();
    });

    it('la lista muestra la muestra de color y Eliminar solo a admin o gerente', async () => {
        const { unmount } = render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} role="supervisor" />);
        expect(await screen.findByLabelText('Color #ff0000')).toBeTruthy();
        expect(screen.queryByLabelText('Eliminar Rojo')).toBeNull();
        expect(screen.getByLabelText('Editar Rojo')).toBeTruthy();
        unmount();
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} role="manager" />);
        expect(await screen.findByLabelText('Eliminar Rojo')).toBeTruthy();
    });

    it('la existencia inicial se manda entera aunque el producto admita fracciones', async () => {
        products.createVariant.mockResolvedValue({ id: 'v3', name: 'Azul', salePrice: 10, stock: 2 });
        render(<VariantModal product={{ id: 'p1', name: 'Tela', allowFractions: true, unit: 'm' }} onClose={() => {}} companyProfile={{}} />);
        fireEvent.change(screen.getByLabelText('Existencia inicial'), { target: { value: '2.7' } });
        fill('#0000ff');
        await waitFor(() => expect(products.createVariant).toHaveBeenCalled());
        expect(products.createVariant.mock.calls[0][1].stock).toBe(2);
    });

    it('sin color elegido pide uno', () => {
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} />);
        fill();
        expect(screen.getByText('Elige un color para la variante')).toBeTruthy();
        expect(products.createVariant).not.toHaveBeenCalled();
    });

    it('editar manda attributes.color y no stock', async () => {
        products.updateVariant.mockResolvedValue({ ...rojo, name: 'Rojo 2' });
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} role="admin" />);
        fireEvent.click(await screen.findByLabelText('Editar Rojo'));
        fireEvent.change(screen.getByLabelText('Nombre del color'), { target: { value: 'Rojo 2' } });
        fireEvent.submit(screen.getByLabelText('Nombre del color').closest('form'));
        await waitFor(() => expect(products.updateVariant).toHaveBeenCalled());
        const [pid, vid, payload] = products.updateVariant.mock.calls[0];
        expect([pid, vid]).toEqual(['p1', 'v1']);
        expect(payload.attributes.color).toBe('#ff0000');
        expect(payload).not.toHaveProperty('stock');
    });

    it('el admin confirma y se elimina la variante', async () => {
        products.deleteVariant.mockResolvedValue({});
        render(<VariantModal product={{ id: 'p1', name: 'Camisa' }} onClose={() => {}} companyProfile={{}} role="admin" />);
        fireEvent.click(await screen.findByLabelText('Eliminar Rojo'));
        await waitFor(() => expect(products.deleteVariant).toHaveBeenCalledWith('p1', 'v1'));
    });
});
