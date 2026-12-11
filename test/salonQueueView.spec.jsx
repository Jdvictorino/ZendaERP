import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({ salon: { createTicket: vi.fn(), updateTicket: vi.fn(), startTicket: vi.fn(), finishTicket: vi.fn(), catalog: vi.fn() } }));
vi.mock('../src/api/client.js', () => ({ default: api, ...api }));
const queue = vi.hoisted(() => ({ data: null }));
vi.mock('../src/hooks/useApi.js', () => ({ useApi: () => ({ data: queue.data, error: null, refetch: vi.fn() }) }));
const confirmDialog = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import QueueView from '../src/views/salon/QueueView.jsx';

const t = (o) => ({ id: 'x', label: 'A-001', customerName: 'Juan', services: [{ name: 'Corte' }], waitMinutes: 10, late: false, ...o });

beforeEach(() => {
    cleanup(); vi.clearAllMocks(); confirmDialog.mockResolvedValue(true); api.salon.updateTicket.mockResolvedValue({}); sessionStorage.clear();
    queue.data = {
        barbers: [{ id: 'b1', name: 'Pedro Gil', present: true, inService: null, queue: [t({ id: 't1', label: 'A-002', customerName: 'Luis', late: true, barberId: 'b1' })] }],
        unassigned: [t({ id: 't2', label: 'A-003', customerName: 'Ana', barberId: null })],
        toCharge: [t({ id: 't3', label: 'A-004', customerName: 'Rosa' })],
        absentAppointments: [],
    };
    api.salon.catalog.mockResolvedValue({ data: [{ id: 'p1', name: 'Corte', isService: true }, { id: 'p2', name: 'Gorra', isService: false }] });
});

describe('Fila', () => {
    it('muestra la columna del barbero, "Primero libre" y "Atrasada"', () => {
        render(<QueueView setView={vi.fn()} />);
        expect(screen.getByLabelText('Pedro Gil')).toBeTruthy();
        expect(screen.getByLabelText('Primero libre')).toBeTruthy();
        expect(screen.getByText('Atrasada')).toBeTruthy();
        expect(screen.getByText(/Luis/)).toBeTruthy();
    });
    it('"Anotar cliente" manda el cuerpo exacto', async () => {
        api.salon.createTicket.mockResolvedValue({});
        render(<QueueView setView={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Anotar cliente' }));
        fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'María' } });
        fireEvent.change(screen.getByLabelText(/Teléfono/), { target: { value: '809-555-0000' } });
        fireEvent.change(screen.getByLabelText('Barbero'), { target: { value: 'b1' } });
        fireEvent.click(await screen.findByLabelText('Corte'));
        expect(screen.queryByLabelText('Gorra')).toBeNull(); // solo servicios
        fireEvent.click(screen.getByRole('button', { name: 'Anotar' }));
        await waitFor(() => expect(api.salon.createTicket).toHaveBeenCalledWith({
            customerName: 'María', customerPhone: '809-555-0000', barberId: 'b1', services: [{ productId: 'p1', quantity: 1 }],
        }));
    });
    it('"Cancelar" pide confirmación y solo cancela si se acepta', async () => {
        confirmDialog.mockResolvedValueOnce(false);
        render(<QueueView setView={vi.fn()} />);
        fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' })[0]);
        await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
        expect(api.salon.updateTicket).not.toHaveBeenCalled();
        fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' })[0]);
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t1', { status: 'cancelled' }));
    });
    it('"Cancelar" en curso y por cobrar: solo admin y gerente, con confirmación', async () => {
        queue.data.barbers[0].inService = t({ id: 't0', label: 'A-001', customerName: 'Eva' });
        render(<QueueView setView={vi.fn()} currentUserProfile={{ role: 'cashier' }} />);
        expect(screen.getAllByRole('button', { name: 'Cancelar' })).toHaveLength(2); // solo los dos en espera
        cleanup();
        render(<QueueView setView={vi.fn()} currentUserProfile={{ role: 'manager' }} />);
        const [inService, , , toCharge] = screen.getAllByRole('button', { name: 'Cancelar' });
        fireEvent.click(inService);
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t0', { status: 'cancelled' }));
        fireEvent.click(toCharge);
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t3', { status: 'cancelled' }));
        expect(confirmDialog).toHaveBeenCalledTimes(2);
        cleanup();
        render(<QueueView setView={vi.fn()} currentUserProfile={{ role: 'cashier', isAdmin: true }} />);
        expect(screen.getAllByRole('button', { name: 'Cancelar' })).toHaveLength(4);
    });
    it('"Cobrar en caja" abre el POS con ese turno', () => {
        const setView = vi.fn();
        render(<QueueView setView={setView} />);
        fireEvent.click(screen.getByRole('button', { name: 'Cobrar en caja' }));
        expect(setView).toHaveBeenCalledWith('orders');
        expect(sessionStorage.getItem('salon:chargeTicket')).toBe('t3');
    });
});
