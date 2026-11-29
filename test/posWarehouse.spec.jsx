import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { forWarehouse, catalogEntries } from '../src/views/pos/catalogEntries.js';

const calls = [];
const data = {
    '/products': [{ id: 'p1', name: 'Pan', unit: 'unidad', salePrice: 100, stock: 10, warehouseStock: 0, isTaxable: false, taxRate: 0, status: 'active', packagings: [] }],
    '/customers': [{ id: 'c1', name: 'Cliente Uno', status: 'active' }],
    '/shifts': [{ id: 's1', status: 'open', movements: [] }],
    '/invoices': []
};
vi.mock('../src/hooks/useApi.js', () => ({
    useApiCrud: (endpoint, opts) => { calls.push([endpoint, opts?.params]); return { data: data[endpoint], refetch: vi.fn() }; }
}));
vi.mock('../src/api/client.js', () => ({
    default: {
        ecf: { getConfig: vi.fn().mockResolvedValue({}), getSequences: vi.fn().mockResolvedValue([]) },
        invoices: { create: vi.fn().mockResolvedValue({ id: 'i1' }), bill: vi.fn().mockResolvedValue({}) },
        customers: { create: vi.fn() },
        warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) }
    }
}));
vi.mock('../src/context/ScannerContext.jsx', () => ({ useScanner: () => ({ registerScanHandler: vi.fn(), unregisterScanHandler: vi.fn() }) }));
vi.mock('../src/hooks/useApproval.js', () => ({ default: () => ({ withApproval: (_k, fn) => fn(), approvalModal: null }) }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import api from '../src/api/client.js';
import toast from 'react-hot-toast';
import POSBillingOrdersView from '../src/views/POSBillingOrdersView.jsx';

beforeEach(() => { vi.clearAllMocks(); calls.length = 0; });

describe('catálogo por almacén', () => {
    it('la existencia del almacén reemplaza a la total (producto, variante y kit)', () => {
        const [e] = catalogEntries(forWarehouse(data['/products']));
        expect(e.stock).toBe(0);
        const kit = forWarehouse([{ id: 'k', isKit: true, stock: 0, available: 5, warehouseAvailable: 2 }])[0];
        expect(kit.available).toBe(2);
        const v = forWarehouse([{ id: 'p', stock: 9, warehouseStock: 4, variants: [{ id: 'v', stock: 9, warehouseStock: 3 }] }])[0];
        expect(v.stock).toBe(4);
        expect(v.variants[0].stock).toBe(3);
    });
});

const renderPos = (role) => render(<POSBillingOrdersView companyProfile={{}} currentUserProfile={{ role, name: 'U' }} setView={() => {}} />);

describe('POS: almacén', () => {
    it('el gerente ve el selector y el cajero no', async () => {
        const { unmount } = renderPos('manager');
        expect(await screen.findByLabelText('Almacén')).toBeTruthy();
        unmount();
        renderPos('cashier');
        await waitFor(() => expect(api.warehouses.list).toHaveBeenCalledTimes(2));
        expect(screen.queryByLabelText('Almacén')).toBeNull();
    });

    it('cambiar el almacén recarga los productos con warehouseId', async () => {
        renderPos('admin');
        fireEvent.change(await screen.findByLabelText('Almacén'), { target: { value: 'w2' } });
        await waitFor(() => expect(calls.some(([e, p]) => e === '/products' && p?.warehouseId === 'w2')).toBe(true));
    });

    it('con 0 en el almacén y 10 en total no se puede vender', async () => {
        renderPos('manager');
        await screen.findByLabelText('Almacén');
        fireEvent.change(screen.getAllByLabelText('Buscar producto')[0], { target: { value: 'Pan' } });
        fireEvent.click((await screen.findAllByText(/Existencia: 0/))[0]);
        fireEvent.change(document.querySelector('#pos-d-cliente'), { target: { value: 'Cliente' } });
        fireEvent.mouseDown((await screen.findAllByText('Cliente Uno'))[0]);
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Stock insuficiente')));
        expect(api.invoices.create).not.toHaveBeenCalled();
    });

    it('el cajero manda su almacén de trabajo en la venta', async () => {
        data['/products'][0].warehouseStock = 5;
        renderPos('cashier');
        await waitFor(() => expect(api.warehouses.list).toHaveBeenCalled());
        fireEvent.change(screen.getAllByLabelText('Buscar producto')[0], { target: { value: 'Pan' } });
        fireEvent.click((await screen.findAllByText(/Existencia: 5/))[0]);
        fireEvent.change(document.querySelector('#pos-d-cliente'), { target: { value: 'Cliente' } });
        fireEvent.mouseDown((await screen.findAllByText('Cliente Uno'))[0]);
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(api.invoices.create).toHaveBeenCalled());
        expect(api.invoices.create.mock.calls[0][0].warehouseId).toBe('w1');
        // el catálogo se pidió con el mismo almacén que la venta
        expect(calls.filter(([e]) => e === '/products').at(-1)[1]).toEqual({ warehouseId: 'w1' });
        data['/products'][0].warehouseStock = 0;
    });

    it('la venta manda el warehouseId elegido', async () => {
        data['/products'][0].warehouseStock = 5;
        renderPos('manager');
        const sel = await screen.findByLabelText('Almacén');
        await waitFor(() => expect(sel.value).toBe('w1'));
        fireEvent.change(sel, { target: { value: 'w2' } });
        fireEvent.change(screen.getAllByLabelText('Buscar producto')[0], { target: { value: 'Pan' } });
        fireEvent.click((await screen.findAllByText(/Existencia: 5/))[0]);
        fireEvent.change(document.querySelector('#pos-d-cliente'), { target: { value: 'Cliente' } });
        fireEvent.mouseDown((await screen.findAllByText('Cliente Uno'))[0]);
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(api.invoices.create).toHaveBeenCalled());
        expect(api.invoices.create.mock.calls[0][0].warehouseId).toBe('w2');
        data['/products'][0].warehouseStock = 0;
    });
});
