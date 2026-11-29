import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api/client.js', () => ({
    default: { warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) } },
    purchaseOrders: {
        list: vi.fn().mockResolvedValue([
            { id: 'o1', number: 'OC-0001', status: 'borrador', supplierId: 's1', supplier: { id: 's1', name: 'Distribuidora Sol' }, warehouse: { id: 'w2', name: 'Depósito' }, total: '118.00', _count: { items: 1 } },
            { id: 'o2', number: 'OC-0002', status: 'parcial', supplierId: 's1', supplier: { id: 's1', name: 'Distribuidora Sol' }, total: '50.00', _count: { items: 2 } }
        ]),
        get: vi.fn(), create: vi.fn(), update: vi.fn(), send: vi.fn(), cancel: vi.fn(), receive: vi.fn(), invoice: vi.fn(), suggestions: vi.fn()
    },
    products: { list: vi.fn().mockResolvedValue({ data: [], pagination: {} }) },
    warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) },
    suppliers: { list: vi.fn().mockResolvedValue({ data: [{ id: 's1', name: 'Distribuidora Sol', status: 'active' }] }) }
}));
vi.mock('../src/utils/pdfGenerator.js', () => ({ generatePDF: vi.fn() }));

import api, { purchaseOrders } from '../src/api/client.js';
import PurchasesView from '../src/views/PurchasesView.jsx';
import ReceiveModal from '../src/components/purchases/ReceiveModal.jsx';
import PurchaseOrderForm from '../src/components/purchases/PurchaseOrderForm.jsx';

describe('PurchasesView', () => {
    it('lista las órdenes con su estado y acciones según el rol', async () => {
        render(<PurchasesView companyProfile={{}} currentUserProfile={{ role: 'manager' }} />);
        expect(await screen.findByText('OC-0001')).toBeTruthy();
        expect(screen.getByText('OC-0002')).toBeTruthy();
        expect(screen.getAllByText('Depósito').length).toBe(1); // columna Llega a de OC-0001
        expect(screen.getAllByText('Borrador').length).toBeGreaterThan(0); // también está en el filtro
        expect(screen.getAllByText('Recibida parcial').length).toBe(2); // filtro + badge
        expect(await screen.findByRole('option', { name: 'Distribuidora Sol' })).toBeTruthy(); // proveedores leídos de .data
        expect(screen.getByLabelText('Enviar OC-0001')).toBeTruthy();
        expect(screen.getByLabelText('Recibir OC-0002')).toBeTruthy();
    });

    it('el contador ve la lista sin acciones de escritura', async () => {
        render(<PurchasesView companyProfile={{}} currentUserProfile={{ role: 'accountant' }} />);
        await screen.findByText('OC-0001');
        expect(screen.queryByLabelText('Enviar OC-0001')).toBeNull();
        expect(screen.queryByText('Nueva orden')).toBeNull();
        expect(screen.getByLabelText('Registrar factura de OC-0002')).toBeTruthy();
    });

    it('un usuario de sucursal no ve Registrar factura', async () => {
        render(<PurchasesView companyProfile={{}} currentUserProfile={{ role: 'accountant', branchId: 'b1' }} />);
        await screen.findByText('OC-0002');
        expect(screen.queryByLabelText('Registrar factura de OC-0002')).toBeNull();
    });
});

describe('PurchaseOrderForm', () => {
    it('totales en vivo: 2 x 100 al 18% + 1 x 50 al 0%', async () => {
        const products = [
            { id: 'a', name: 'Aceite', unit: 'unidad', costPrice: 100, isTaxable: true, taxRate: 18, packagings: [] },
            { id: 'b', name: 'Sal', unit: 'unidad', costPrice: 50, isTaxable: false, taxRate: 18, packagings: [] }
        ];
        render(<PurchaseOrderForm isOpen onClose={() => {}} products={products} suppliers={[]} onSave={() => {}}
            initial={{ items: [
                { productId: 'a', quantity: 2, unitCost: '100' },
                { productId: 'b', quantity: 1, unitCost: '50' }
            ] }} />);
        await waitFor(() => expect(screen.getByTestId('po-subtotal').textContent).toMatch(/250\.00/));
        expect(screen.getByTestId('po-itbis').textContent).toMatch(/36\.00/);
        expect(screen.getByTestId('po-total').textContent).toMatch(/286\.00/);
        fireEvent.change(screen.getByLabelText('Cantidad', { selector: '#po-qty-1' }), { target: { value: '3' } });
        expect(screen.getByTestId('po-subtotal').textContent).toMatch(/350\.00/);
    });
});

describe('PurchaseOrderForm: almacén', () => {
    it('manda warehouseId: por defecto el de trabajo y el elegido en "Llega a"', async () => {
        const onSave = vi.fn();
        render(<PurchaseOrderForm isOpen onClose={() => {}} products={[{ id: 'a', name: 'Aceite', unit: 'unidad', costPrice: 100, packagings: [] }]} suppliers={[{ id: 's1', name: 'Sol' }]} onSave={onSave}
            initial={{ supplierId: 's1', items: [{ productId: 'a', quantity: 2, unitCost: '100' }] }} />);
        const sel = await screen.findByLabelText('Llega a');
        await waitFor(() => expect(sel.value).toBe('w1'));
        fireEvent.click(screen.getByText('Guardar borrador'));
        await waitFor(() => expect(onSave.mock.calls[0][0].warehouseId).toBe('w1'));
        fireEvent.change(sel, { target: { value: 'w2' } });
        fireEvent.click(screen.getByText('Guardar borrador'));
        await waitFor(() => expect(onSave.mock.calls[1][0].warehouseId).toBe('w2'));
    });
});

describe('ReceiveModal: gastos de importación', () => {
    const order = { number: 'OC-1', items: [{ id: 'i1', quantity: 1, receivedQuantity: 0, unitCost: '120', packagingFactor: '12', product: { name: 'Agua' }, packagingName: 'Caja x12' }] };
    const abrir = (onSubmit = vi.fn()) => { render(<ReceiveModal isOpen onClose={() => {}} order={order} onSubmit={onSubmit} />); return onSubmit; };

    it('sección plegable con cuatro campos, nota del ITBIS y vista previa 11.0000', () => {
        abrir();
        expect(screen.getByText('Gastos de importación')).toBeTruthy();
        for (const l of ['Flete', 'Seguro', 'Aranceles', 'Otros']) expect(screen.getByLabelText(l)).toBeTruthy();
        expect(screen.getByText('No incluyas el ITBIS de aduana: es crédito fiscal')).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Flete'), { target: { value: '12' } });
        expect(screen.getByTestId('rc-cost-i1').textContent).toBe('11.0000');
    });

    it('manda charges numéricos al confirmar', async () => {
        const onSubmit = abrir();
        fireEvent.change(screen.getByLabelText('Flete'), { target: { value: '12' } });
        fireEvent.click(screen.getByText('Registrar recepción'));
        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
        expect(onSubmit.mock.calls[0][0].charges).toEqual({ flete: 12, seguro: 0, aranceles: 0, otros: 0 });
    });

    it('un monto negativo muestra error y no envía', () => {
        const onSubmit = abrir();
        fireEvent.change(screen.getByLabelText('Seguro'), { target: { value: '-5' } });
        fireEvent.click(screen.getByText('Registrar recepción'));
        expect(screen.getByRole('alert').textContent).toMatch(/seguro/i);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('al elegir una sucursal pide las órdenes con branchId', async () => {
        localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'admin' }));
        api.warehouses.list.mockResolvedValue({ branches: [{ id: 'b1', name: 'Matriz' }, { id: 'b2', name: 'Norte' }], warehouses: [] });
        try {
            render(<PurchasesView companyProfile={{}} currentUserProfile={{ role: 'admin' }} />);
            fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
            await waitFor(() => expect(purchaseOrders.list).toHaveBeenLastCalledWith(expect.objectContaining({ branchId: 'b2' })));
        } finally { localStorage.clear(); }
    });
});
