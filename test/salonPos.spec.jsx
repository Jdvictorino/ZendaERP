import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const data = {
    '/products': [], '/customers': [{ id: 'c1', name: 'Juan', status: 'active' }],
    '/shifts': [{ id: 's1', status: 'open', movements: [] }], '/invoices': []
};
vi.mock('../src/hooks/useApi.js', () => ({ useApiCrud: (e) => ({ data: data[e], refetch: vi.fn() }) }));
const api = vi.hoisted(() => ({
    ecf: { getConfig: vi.fn(), getSequences: vi.fn() },
    invoices: { create: vi.fn(), bill: vi.fn() },
    customers: { create: vi.fn() },
    warehouses: { list: vi.fn() },
    salon: { queue: vi.fn(), catalog: vi.fn() },
}));
vi.mock('../src/api/client.js', () => ({ default: api }));
vi.mock('../src/context/ScannerContext.jsx', () => ({ useScanner: () => ({ registerScanHandler: vi.fn(), unregisterScanHandler: vi.fn() }) }));
vi.mock('../src/hooks/useApproval.js', () => ({ default: () => ({ withApproval: (_k, fn) => fn(), approvalModal: null }) }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn(async () => true) }));

import toast from 'react-hot-toast';
import POSBillingOrdersView from '../src/views/POSBillingOrdersView.jsx';

const ticket = { id: 't1', label: 'A-001', customerName: 'Juan', customerId: 'c1', barberId: 'b1', services: [{ productId: 'p1', name: 'Corte', quantity: 1, barberId: 'b1' }] };
const renderPos = (profile = { businessType: 'barberia' }) => render(<POSBillingOrdersView companyProfile={profile} currentUserProfile={{ role: 'cashier', name: 'U' }} setView={() => {}} />);

beforeEach(() => {
    cleanup(); vi.clearAllMocks(); sessionStorage.clear();
    api.ecf.getConfig.mockResolvedValue({}); api.ecf.getSequences.mockResolvedValue([]);
    api.warehouses.list.mockResolvedValue({ warehouses: [], workWarehouseId: '' });
    api.invoices.create.mockResolvedValue({ id: 'i1' }); api.invoices.bill.mockResolvedValue({});
    api.salon.queue.mockResolvedValue({ toCharge: [ticket], branchBarbers: [{ id: 'b2', name: 'Luis' }, { id: 'b3', name: 'Ana' }] });
    api.salon.catalog.mockResolvedValue({ data: [{ id: 'p1', name: 'Corte', price: '500.00', taxRate: '0.00', isService: true }] });
});

const load = async () => {
    fireEvent.click((await screen.findAllByText('Por cobrar del salón (1)'))[0]);
    fireEvent.click((await screen.findAllByText('Cobrar A-001'))[0]);
    await screen.findAllByLabelText('Lo hizo');
};

describe('POS: por cobrar del salón', () => {
    it('"Lo hizo" lista los barberos de la sucursal y conserva al del turno aunque no esté en la lista', async () => {
        renderPos();
        await load();
        const sel = screen.getAllByLabelText('Lo hizo')[0];
        expect([...sel.options].map((o) => o.textContent)).toEqual(['Barbero del turno', 'Luis', 'Ana']);
        expect(sel.value).toBe('b1');
    });
    it('un 409 que no es del turno no vacía el carrito', async () => {
        api.invoices.create.mockRejectedValue(Object.assign(new Error('Stock insuficiente'), { status: 409 }));
        renderPos();
        await load();
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se pudo guardar la venta: Stock insuficiente'));
        expect(screen.getAllByLabelText('Lo hizo').length).toBeGreaterThan(0);
    });
    it('cerrar el cobro sin pagar avisa que la factura quedó pendiente', async () => {
        renderPos();
        await load();
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        fireEvent.click(await screen.findByLabelText('Cerrar'));
        expect(toast.error).toHaveBeenCalledWith('La factura quedó pendiente; cóbrala desde Facturas');
    });
    it('un turno guardado que ya no está por cobrar avisa', async () => {
        sessionStorage.setItem('salon:chargeTicket', 'otro');
        renderPos();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Ese turno ya no está por cobrar'));
    });
    it('actualiza el contador sin abrir el listado y detiene la consulta al salir', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const { unmount } = renderPos();
            await screen.findByRole('button', { name: 'Por cobrar del salón (1)' });
            api.salon.queue.mockResolvedValue({ toCharge: [], branchBarbers: [] });
            await act(() => vi.advanceTimersByTimeAsync(10000));
            expect(screen.getByRole('button', { name: 'Por cobrar del salón (0)' })).toBeInTheDocument();
            unmount();
            await vi.advanceTimersByTimeAsync(10000);
            expect(api.salon.queue).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('sin el módulo no aparece el botón', async () => {
        renderPos({ businessType: 'distribuidora' });
        await waitFor(() => expect(api.warehouses.list).toHaveBeenCalled());
        expect(screen.queryByText(/Por cobrar del salón/)).toBeNull();
        expect(api.salon.queue).not.toHaveBeenCalled();
    });
    it('la venta manda serviceTicketId y el barberId de la línea', async () => {
        renderPos();
        await load();
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(api.invoices.create).toHaveBeenCalled());
        const body = api.invoices.create.mock.calls[0][0];
        expect(body.serviceTicketId).toBe('t1');
        expect(body.items).toHaveLength(1);
        expect(body.items[0]).toMatchObject({ productId: 'p1', unitPrice: 500, barberId: 'b1' });
    });
    it('cambiar "Lo hizo" cambia el barberId de esa línea', async () => {
        renderPos();
        await load();
        fireEvent.change(screen.getAllByLabelText('Lo hizo')[0], { target: { value: 'b2' } });
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(api.invoices.create).toHaveBeenCalled());
        expect(api.invoices.create.mock.calls[0][0].items[0].barberId).toBe('b2');
    });
    it('un 409 se muestra y quita el turno del carrito', async () => {
        api.invoices.create.mockRejectedValue(Object.assign(new Error('Este turno ya se cobró'), { status: 409 }));
        renderPos();
        await load();
        fireEvent.click(screen.getAllByText('Cobrar y facturar')[0]);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Este turno ya se cobró'));
        await waitFor(() => expect(screen.queryAllByLabelText('Lo hizo')).toHaveLength(0));
    });
});
