// Salón: la fila y el cobro en el celular del barbero (BarberQueue y BarberCharge)
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const api = vi.hoisted(() => ({
    salon: { nextTicket: vi.fn(), startTicket: vi.fn(), finishTicket: vi.fn(), catalog: vi.fn() },
    invoices: { create: vi.fn(), bill: vi.fn(), update: vi.fn() },
    settings: { get: vi.fn() },
    auth: { approve: vi.fn() },
    shifts: {},
}));
vi.mock('../src/api/client.js', () => ({ default: api, ...api }));
const queue = vi.hoisted(() => ({ data: null, refetch: vi.fn() }));
vi.mock('../src/hooks/useApi.js', () => ({ useApi: () => ({ data: queue.data, error: null, refetch: queue.refetch }) }));

import { BarberQueue } from '../src/views/salon/BarberView.jsx';

const err = (message, status, data = {}) => Object.assign(new Error(message), { status, data: { error: message, ...data } });
const TICKET = { id: 't1', label: 'A-001', customerName: 'Juan', barberId: 'u1', services: [{ productId: 'p1', name: 'Corte', quantity: 1, barberId: 'u1' }] };
const CORTE = { id: 'p1', name: 'Corte', price: '500.00', taxRate: '18.00', isService: true };
const GEL = { id: 'p2', name: 'Gel', price: '200.00', taxRate: '18.00', isService: false };
const SETTINGS = { currency: 'DOP', ncf: { b01_prefix: 'B01', b01_sequence_next: 1, b02_prefix: 'B02', b02_sequence_next: 1 }, ncfSequences: [] };
const CORTE_LINE = { productId: 'p1', productName: 'Corte', quantity: 1, unitPrice: 500, discountPercent: 0, taxRate: 18 };

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    queue.data = { inService: null, queue: [], toCharge: [] };
    api.salon.catalog.mockResolvedValue({ data: [CORTE, GEL] });
    api.settings.get.mockResolvedValue(SETTINGS);
    api.invoices.create.mockResolvedValue({ id: 'inv1', total: '590.00' });
    api.invoices.bill.mockResolvedValue({ id: 'inv1', isBilled: true });
    api.invoices.update.mockResolvedValue({ id: 'inv1' });
});

// Abre el cobro de un turno terminado desde "Por cobrar"
const openCharge = async () => {
    queue.data = { inService: null, queue: [], toCharge: [TICKET] };
    render(<BarberQueue />);
    fireEvent.click(within(screen.getByRole('region', { name: 'Por cobrar' })).getByRole('button', { name: 'Cobrar' }));
    await screen.findByText(/590/);
};
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirmar cobro' }));

describe('BarberQueue', () => {
    it('"Siguiente" llama a nextTicket y el 404 muestra "No hay nadie en tu fila"', async () => {
        api.salon.nextTicket.mockRejectedValue(err('No hay nadie en tu fila', 404));
        render(<BarberQueue />);
        fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
        await waitFor(() => expect(api.salon.nextTicket).toHaveBeenCalledTimes(1));
        expect(await screen.findByText('No hay nadie en tu fila')).toBeTruthy();
    });

    it('cobra un cliente registrado con precio por categoría, exención y comprobante del turno', async () => {
        queue.data.toCharge = [{ ...TICKET, customerId: 'c1', services: [{ ...TICKET.services[0], quantity: 2 }] }];
        api.salon.catalog.mockResolvedValue({
            data: [{ ...CORTE, categoryPrices: [{ category: 'VIP', minQuantity: 2, price: 450 }] }],
            billing: { category: 'VIP', discountPercent: 10, exempt: true, taxpayerType: 'zona_franca' },
            ecf: { enabled: true, sequences: [{ tipoEcf: 'E44', estado: 'activa', secuencial: 1 }] },
        });
        api.invoices.create.mockResolvedValue({ id: 'inv1', total: '900.00' });
        render(<BarberQueue />);
        fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));
        expect(await screen.findByText(/Total exento de ITBIS.*900/)).toBeInTheDocument();
        expect(screen.queryByLabelText('Con RNC')).toBeNull();
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.salon.catalog).toHaveBeenCalledWith({ ticketId: 't1' });
        const [payload] = api.invoices.create.mock.calls[0];
        expect(payload).toMatchObject({ salonVoucher: 'E44', salonExpectedTotal: 900, items: [{ unitPrice: 450, taxRate: 0, discountPercent: 0 }] });
        expect(payload).not.toHaveProperty('customerRnc');
        expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'E44', undefined);
    });

    it('con un cliente registrado no degrada el comprobante a sin valor fiscal', async () => {
        queue.data.toCharge = [{ ...TICKET, customerId: 'c1' }];
        api.salon.catalog.mockResolvedValue({ data: [CORTE], billing: { taxpayerType: 'gubernamental', exempt: false } });
        render(<BarberQueue />);
        fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));
        expect(await screen.findByText(/comprobante del cliente no está disponible/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Confirmar cobro' })).toBeDisabled();
        expect(api.invoices.create).not.toHaveBeenCalled();
    });

    it('la espera se ve en minutos y "Empezar" toma ese turno', async () => {
        api.salon.startTicket.mockResolvedValue({});
        queue.data = { inService: null, queue: [{ ...TICKET, waitMinutes: 25 }], toCharge: [] };
        render(<BarberQueue />);
        expect(screen.getByText('Espera: 25 min')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Empezar' }));
        await waitFor(() => expect(api.salon.startTicket).toHaveBeenCalledWith('t1'));
        await waitFor(() => expect(queue.refetch).toHaveBeenCalled());
    });

    it('"Terminar" y "Mandar a caja" no crean factura', async () => {
        api.salon.finishTicket.mockResolvedValue({ ...TICKET, status: 'done' });
        queue.data = { inService: TICKET, queue: [], toCharge: [] };
        render(<BarberQueue />);
        expect(screen.getByText(/Atendiendo/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Terminar' }));
        await waitFor(() => expect(api.salon.finishTicket).toHaveBeenCalledWith('t1'));
        fireEvent.click(await screen.findByRole('button', { name: 'Mandar a caja' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(api.invoices.create).not.toHaveBeenCalled();
        expect(api.salon.catalog).not.toHaveBeenCalled();
    });

    it('"Terminar" y "Cobrar": crea la factura con serviceTicketId y las líneas del turno, la factura y registra el pago', async () => {
        api.salon.finishTicket.mockResolvedValue({ ...TICKET, status: 'done' });
        queue.data = { inService: TICKET, queue: [], toCharge: [] };
        render(<BarberQueue />);
        fireEvent.click(screen.getByRole('button', { name: 'Terminar' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Cobrar' }));
        await screen.findByText(/590/);
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.create).toHaveBeenCalledWith({
            customerName: 'Juan', items: [CORTE_LINE], pricesExcludeTax: true, paymentMethod: 'Efectivo', serviceTicketId: 't1',
        }, undefined);
        expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'B02', undefined);
        const [id, body] = api.invoices.update.mock.calls[0];
        expect(id).toBe('inv1');
        expect(body).toEqual({
            paidAmount: 590, paymentStatus: 'Pagado', paymentMethod: 'Efectivo',
            paymentBreakdown: { id: expect.any(String), date: expect.any(String), efectivo: 590, tarjeta: 0, chequeTransferencia: 0 },
            payments: [body.paymentBreakdown],
        });
        expect(await screen.findByText('Turno A-001 cobrado')).toBeTruthy();
    });
});

describe('BarberCharge', () => {
    it('los servicios del turno no se pueden quitar; agregar un producto lo suma a las líneas', async () => {
        api.invoices.create.mockResolvedValue({ id: 'inv1', total: '826.00' });
        await openCharge();
        expect(screen.queryByRole('button', { name: 'Quitar Corte' })).toBeNull();
        const select = screen.getByLabelText('Agregar producto');
        expect(within(select).queryByRole('option', { name: /Corte/ })).toBeNull(); // solo productos
        fireEvent.change(select, { target: { value: 'p2' } });
        fireEvent.click(screen.getByRole('button', { name: 'Agregar' }));
        expect(await screen.findByText(/826/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Quitar Gel' })).toBeTruthy();
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.create.mock.calls[0][0].items).toEqual([CORTE_LINE, { productId: 'p2', productName: 'Gel', quantity: 1, unitPrice: 200, discountPercent: 0, taxRate: 18 }]);
        expect(api.invoices.update.mock.calls[0][1]).toMatchObject({ paidAmount: 826, paymentBreakdown: { efectivo: 826 } });
    });

    it('"Con RNC" con un RNC inválido no deja cobrar; uno válido emite B01 con ese RNC', async () => {
        await openCharge();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        fireEvent.change(screen.getByLabelText('RNC o cédula'), { target: { value: '131000001' } });
        confirm();
        expect(await screen.findByText('Escribe un RNC (9 dígitos) o una cédula (11) válidos')).toBeTruthy();
        expect(api.invoices.create).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('RNC o cédula'), { target: { value: '1-31-00000-2' } });
        confirm();
        await waitFor(() => expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'B01', '131000002'));
        expect(api.invoices.create.mock.calls[0][0]).toMatchObject({ customerRnc: '131000002' });
    });

    it('el 409 de la caja cerrada se muestra tal cual y se puede reintentar', async () => {
        const msg = 'La caja no está abierta; pide que la abran o cobra en caja';
        api.invoices.create.mockRejectedValueOnce(err(msg, 409));
        await openCharge();
        confirm();
        expect(await screen.findByText(msg)).toBeTruthy();
        expect(api.invoices.bill).not.toHaveBeenCalled();
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.create).toHaveBeenCalledTimes(2);
    });

    it('si la factura se creó y el pago falla: queda pendiente y no se vuelve a crear', async () => {
        api.invoices.update.mockRejectedValue(err('Sin conexión', 500));
        await openCharge();
        confirm();
        expect(await screen.findByText('La factura quedó pendiente; pide que la cobren en caja')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Confirmar cobro' })).toBeNull();
        expect(api.invoices.create).toHaveBeenCalledTimes(1);
    });

    it('un doble toque no crea dos facturas', async () => {
        await openCharge();
        confirm();
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.create).toHaveBeenCalledTimes(1);
    });

    it('Mixto: las partes deben sumar el total y van en el desglose', async () => {
        await openCharge();
        fireEvent.click(screen.getByRole('radio', { name: 'Mixto' }));
        fireEvent.change(screen.getByLabelText('Efectivo'), { target: { value: '500' } });
        fireEvent.change(screen.getByLabelText('Tarjeta'), { target: { value: '80' } });
        confirm();
        expect(await screen.findByText('Las formas de pago deben sumar el total')).toBeTruthy();
        expect(api.invoices.create).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('Transferencia'), { target: { value: '10' } });
        confirm();
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.create.mock.calls[0][0].paymentMethod).toBe('Mixto');
        expect(api.invoices.update.mock.calls[0][1]).toMatchObject({
            paidAmount: 590, paymentMethod: 'Mixto', paymentBreakdown: { efectivo: 500, tarjeta: 80, chequeTransferencia: 10 },
        });
    });

    it('Mixto: cuenta contra el total del servidor; centavos de redondeo van al efectivo, más no se cobra', async () => {
        const mixto = async (efectivo, tarjeta) => {
            await openCharge();
            fireEvent.click(screen.getByRole('radio', { name: 'Mixto' }));
            fireEvent.change(screen.getByLabelText('Efectivo'), { target: { value: efectivo } });
            fireEvent.change(screen.getByLabelText('Tarjeta'), { target: { value: tarjeta } });
            confirm();
        };
        api.invoices.create.mockResolvedValue({ id: 'inv1', total: '590.01' });
        await mixto('500', '90');
        await waitFor(() => expect(api.invoices.update).toHaveBeenCalled());
        expect(api.invoices.update.mock.calls[0][1]).toMatchObject({ paidAmount: 590.01, paymentBreakdown: { efectivo: 500.01, tarjeta: 90, chequeTransferencia: 0 } });
        cleanup();
        vi.clearAllMocks();
        api.invoices.create.mockResolvedValue({ id: 'inv1', total: '600.00' });
        await mixto('500', '90');
        expect(await screen.findByText(/Las formas de pago deben sumar .*600/)).toBeTruthy();
        expect(screen.getByText('La factura quedó pendiente; pide que la cobren en caja')).toBeTruthy();
        expect(api.invoices.bill).not.toHaveBeenCalled();
        expect(api.invoices.update).not.toHaveBeenCalled();
    });

    it('con e-CF: E32 por defecto y E31 con RNC, como el POS', async () => {
        const sequences = [{ tipoEcf: 'E32', estado: 'activa', secuencial: 5, rangoHasta: 100 }, { tipoEcf: 'E31', estado: 'activa', secuencial: 2, rangoHasta: 0 }];
        api.salon.catalog.mockResolvedValue({ data: [CORTE, GEL], ecf: { enabled: true, sequences } });
        await openCharge();
        confirm();
        await waitFor(() => expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'E32', undefined));
        cleanup();
        api.invoices.bill.mockClear();
        await openCharge();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        fireEvent.change(screen.getByLabelText('RNC o cédula'), { target: { value: '131000002' } });
        confirm();
        await waitFor(() => expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'E31', '131000002'));
    });

    it('con e-CF sin secuencia E32 sale sin valor fiscal aunque haya B02; sin E31 "Con RNC" va a caja', async () => {
        api.salon.catalog.mockResolvedValue({ data: [CORTE], ecf: { enabled: true, sequences: [] } });
        await openCharge();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        fireEvent.change(screen.getByLabelText('RNC o cédula'), { target: { value: '131000002' } });
        confirm();
        expect(await screen.findByText('No hay comprobantes de crédito fiscal; cobra en caja')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        confirm();
        await waitFor(() => expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'NoFiscal', undefined));
    });

    it('un producto con variantes no se ofrece', async () => {
        api.salon.catalog.mockResolvedValue({ data: [CORTE, GEL, { id: 'p3', name: 'Gorra', price: '300', taxRate: '18', isService: false, needsChoice: true }] });
        await openCharge();
        const select = screen.getByLabelText('Agregar producto');
        expect(within(select).getByRole('option', { name: /Gel/ })).toBeTruthy();
        expect(within(select).queryByRole('option', { name: /Gorra/ })).toBeNull();
    });

    it('sin secuencia B02 el consumidor final sale sin valor fiscal; sin B01 "Con RNC" no deja cobrar', async () => {
        api.settings.get.mockResolvedValue({ currency: 'DOP', ncf: {}, ncfSequences: [] });
        await openCharge();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        fireEvent.change(screen.getByLabelText('RNC o cédula'), { target: { value: '131000002' } });
        confirm();
        expect(await screen.findByText('No hay comprobantes de crédito fiscal; cobra en caja')).toBeTruthy();
        expect(api.invoices.create).not.toHaveBeenCalled();
        fireEvent.click(screen.getByLabelText('Con RNC'));
        confirm();
        await waitFor(() => expect(api.invoices.bill).toHaveBeenCalledWith('inv1', 'NoFiscal', undefined));
    });
});
