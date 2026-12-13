import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import OrdersViewSQL from '../src/views/OrdersViewSQL.jsx';

globalThis.React = React;

const api = vi.hoisted(() => ({
    catalogStock: 5,
    create: vi.fn().mockResolvedValue({ id: 'p1', orderNumber: 'ORD-1', total: 100 }),
    createQuote: vi.fn().mockResolvedValue({ number: 'COT-1' }),
    bill: vi.fn().mockResolvedValue({ isBilled: true }),
}));
vi.mock('../src/api/client.js', () => ({
    default: {
        invoices: api,
        ecf: { getConfig: async () => ({}), getSequences: async () => [] },
    },
}));
vi.mock('../src/hooks/useApi.js', () => ({
    useApiCrud: (url) => ({
        data: url === '/products' ? [{ id: 'item-a', name: 'Taza', stock: api.catalogStock, salePrice: 100 }] : [],
        loading: false,
    }),
}));
vi.mock('../src/hooks/useWarehouses.js', () => ({
    useWarehouses: () => ({ warehouses: [] }),
    canPickWarehouse: () => false,
}));
vi.mock('../src/context/ScannerContext.jsx', () => ({
    useScanner: () => ({ registerScanHandler: () => {}, unregisterScanHandler: () => {} }),
}));
vi.mock('../src/utils/soundPlayer.js', () => ({ playErrorSound: vi.fn(), playSuccessSound: vi.fn() }));
vi.mock('../src/utils/notificationService.js', () => ({ default: { notify: vi.fn() } }));
vi.mock('../src/utils/pdfGenerator.js', () => ({ generatePDF: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/components/modals/PaymentModal.jsx', () => ({
    default: ({ invoice }) => <div role="dialog" aria-label="Cobrar pedido">{invoice.orderNumber}</div>,
}));

const button = (name) => screen.getByRole('button', { name, exact: true });

function draft() {
    const navigate = vi.fn();
    render(<OrdersViewSQL companyProfile={{ currency: 'DOP' }} currentUserProfile={{ role: 'admin' }} setView={navigate} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cliente temporal' }));
    fireEvent.change(screen.getByLabelText('Nombre del cliente'), { target: { value: 'Ana' } });
    fireEvent.click(button('Añadir'));
    fireEvent.click(button('Procesar pedido'));
    return navigate;
}

beforeEach(() => { vi.clearAllMocks(); api.catalogStock = 5; });

it('cancelar, cerrar o pulsar Escape mantiene el borrador y evita guardar', () => {
    const navigate = draft();
    for (const close of [
        () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' })),
        () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cerrar modal' })),
        () => fireEvent.keyDown(window, { key: 'Escape' }),
    ]) {
        close();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByLabelText('Nombre del cliente')).toHaveValue('Ana');
        expect(button('Procesar pedido')).toBeEnabled();
        fireEvent.click(button('Procesar pedido'));
    }
    expect(api.create).not.toHaveBeenCalled();
    expect(api.createQuote).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
});

it('cancelar el comprobante tampoco guarda el pedido', () => {
    draft();
    fireEvent.click(button('Solo facturar'));
    fireEvent.click(button('Cancelar'));
    expect(api.create).not.toHaveBeenCalled();
    expect(api.bill).not.toHaveBeenCalled();
    expect(button('Procesar pedido')).toBeEnabled();
});

it('cotiza un artículo sin existencia sin crear una factura ni un pedido', async () => {
    api.catalogStock = 0;
    const navigate = draft();
    fireEvent.click(button('Guardar cotización'));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('quotes'));
    expect(api.createQuote).toHaveBeenCalledOnce();
    expect(api.create).not.toHaveBeenCalled();
    expect(api.bill).not.toHaveBeenCalled();
});

it.each(['Solo facturar', 'Facturar y cobrar'])('guarda al confirmar %s', async (action) => {
    draft();
    fireEvent.click(button(action));
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.click(button('Confirmar y Facturar'));
    await waitFor(() => expect(api.bill).toHaveBeenCalledWith('p1', 'NoFiscal', ''));
    expect(api.create).toHaveBeenCalledOnce();
    await waitFor(() => expect(button('Procesar pedido')).toBeDisabled());
    if (action === 'Facturar y cobrar') expect(screen.getByRole('dialog', { name: 'Cobrar pedido' })).toHaveTextContent('ORD-1');
});
