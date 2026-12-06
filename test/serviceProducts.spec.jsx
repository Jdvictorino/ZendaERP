import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api/client.js', async (orig) => {
    const real = await orig();
    return { ...real, default: { ...real.default, warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [], workWarehouseId: null }) } } };
});
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../src/hooks/useApi.js', () => ({
    useApiCrud: (path) => ({
        data: path === '/products' ? [{ id: 's1', name: 'Corte', status: 'active', isKit: true, isService: true, durationMinutes: 30, stock: 0, available: null, salePrice: 500 }] : [],
        loading: false, error: null, refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
    }),
}));
vi.mock('../src/context/ScannerContext.jsx', () => ({ useScanner: () => ({ isConnected: false, linkedDeviceName: '', scannerSessionId: null, disconnectDevice: vi.fn(), registerScanHandler: vi.fn(), unregisterScanHandler: vi.fn(), initSession: vi.fn() }) }));
import ProductModal from '../src/components/modals/ProductModal.jsx';
import ProductsViewSQL from '../src/views/ProductsViewSQL.jsx';
import OrdersViewSQL from '../src/views/OrdersViewSQL.jsx';
import { kitUnavailable, withKitStock } from '../src/views/pos/catalogEntries.js';

const open = (onSave = vi.fn(), product) => {
    render(<ProductModal product={product} products={[]} onClose={() => {}} onSave={onSave} suppliers={[]} categories={[]} />);
    return onSave;
};
const submit = () => fireEvent.submit(document.querySelector('form'));

describe('Servicios en la ficha', () => {
    it('Es un servicio muestra duración y materiales, y oculta lo demás', () => {
        open();
        fireEvent.click(screen.getByLabelText('Es un servicio'));
        expect(screen.getByLabelText('Duración (minutos)')).toBeTruthy();
        expect(screen.getByText('Materiales (opcional)')).toBeTruthy();
        expect(document.querySelector('input[name="stock"]')).toBeNull();
        expect(screen.queryByText(/Permite fracciones/)).toBeNull();
        expect(screen.queryByText(/Controla lotes/)).toBeNull();
        expect(screen.queryByText('Empaques')).toBeNull();
        expect(screen.queryByLabelText('Es un kit (combo)')).toBeNull();
    });

    it('guarda isService, duración y materiales, sin stock', async () => {
        const onSave = open();
        fireEvent.change(document.querySelector('input[name="name"]'), { target: { name: 'name', value: 'Corte' } });
        fireEvent.click(screen.getByLabelText('Es un servicio'));
        fireEvent.change(screen.getByLabelText('Duración (minutos)'), { target: { value: '30' } });
        submit();
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        const sent = onSave.mock.calls[0][0];
        expect(sent).toMatchObject({ isService: true, durationMinutes: 30, components: [] });
        expect('stock' in sent).toBe(false);
    });

    it('una duración de 3 no guarda', () => {
        const onSave = open();
        fireEvent.click(screen.getByLabelText('Es un servicio'));
        fireEvent.change(screen.getByLabelText('Duración (minutos)'), { target: { value: '3' } });
        submit();
        expect(screen.getByText('La duración va de 5 a 600 minutos')).toBeTruthy();
        expect(onSave).not.toHaveBeenCalled();
    });

    it('al editar un servicio la casilla queda marcada y bloqueada', () => {
        open(vi.fn(), { id: 's1', name: 'Corte', isKit: true, isService: true, durationMinutes: 30, salePrice: 500, components: [] });
        const box = screen.getByLabelText('Es un servicio');
        expect(box.checked).toBe(true);
        expect(box.disabled).toBe(true);
        expect(screen.getByLabelText('Duración (minutos)').value).toBe('30');
    });
});

describe('Servicios en el POS y el listado', () => {
    it('un servicio nunca sale sin existencia', () => {
        expect(kitUnavailable({ isKit: true, isService: true, stock: 0 })).toBeNull();
        expect(withKitStock({ isKit: true, isService: true, available: null }).stock).toBeNull();
    });

    it('el listado muestra Servicio, existencia — y sin Ajustar stock ni Variantes', () => {
        render(<ProductsViewSQL companyProfile={{}} isMasterUser />);
        expect(screen.getAllByText('Servicio').length).toBeGreaterThan(0);
        expect(screen.getAllByLabelText('Sin existencia').length).toBeGreaterThan(0);
        expect(screen.queryByLabelText('Ajustar Stock')).toBeNull();
        expect(screen.queryByLabelText('Ajustar stock')).toBeNull();
        expect(screen.queryByLabelText('Variantes de Corte')).toBeNull();
    });

    it('Pedidos: un servicio con stock null aparece y se puede añadir', () => {
        render(<OrdersViewSQL companyProfile={{ currency: 'DOP' }} currentUserProfile={{ role: 'admin' }} setView={() => {}} />);
        expect(screen.getByText('30 min')).toBeTruthy();
        fireEvent.click(screen.getByText('Añadir'));
        expect(screen.getAllByText('Corte').length).toBeGreaterThan(1);
    });
});
