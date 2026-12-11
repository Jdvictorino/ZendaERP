import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ salon: { createTicket: vi.fn(), updateTicket: vi.fn(), catalog: vi.fn() } }));
vi.mock('../src/api/client.js', () => ({ default: api, ...api }));
const queue = vi.hoisted(() => ({ data: null, customers: [] }));
vi.mock('../src/hooks/useApi.js', () => ({ useApi: (endpoint) => ({ data: endpoint === '/customers' ? queue.customers : queue.data, error: null, refetch: vi.fn() }) }));
const confirmDialog = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: toast }));

import fs from 'node:fs';
import AgendaView from '../src/views/salon/AgendaView.jsx';

const today = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10); // día de RD
const local = (hhmm) => new Date(`${today}T${hhmm}:00-04:00`).toISOString(); // hora de RD (UTC-4)

const screenIs = (wide) => { window.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }); };

beforeEach(() => {
    screenIs(true);
    cleanup(); vi.clearAllMocks(); confirmDialog.mockResolvedValue(true);
    api.salon.createTicket.mockResolvedValue({}); api.salon.updateTicket.mockResolvedValue({});
    api.salon.catalog.mockResolvedValue({ data: [{ id: 'p1', name: 'Corte', isService: true }] });
    queue.customers = [];
    queue.data = {
        branchBarbers: [{ id: 'b1', name: 'Pedro Gil' }, { id: 'b2', name: 'Ana Ruiz' }],
        appointments: [{ id: 't1', label: 'A-001', customerName: 'Luis', barberId: 'b1', status: 'waiting', late: false, durationMinutes: 45, scheduledAt: local('10:00'), services: [{ name: 'Corte' }] }],
    };
});

describe('Agenda', () => {
    it('una cita de 45 min ocupa 3 franjas de la columna del barbero', () => {
        render(<AgendaView />);
        const block = screen.getByRole('button', { name: /Luis/ });
        expect(block.style.height).toBe('60px'); // 3 franjas de 20 px
        expect(block.style.top).toBe('240px'); // 12 franjas desde las 7:00
        expect(screen.getByLabelText('Pedro Gil').contains(block)).toBe(true);
    });

    it('muestra citas fuera de horario y limita los carriles a cada grupo que se solapa', () => {
        const [template] = queue.data.appointments;
        queue.data.appointments.push(
            { ...template, id: 't2', customerName: 'Eva', scheduledAt: local('10:15') },
            { ...template, id: 't3', customerName: 'Rosa', scheduledAt: local('22:00') },
        );
        render(<AgendaView />);
        expect(screen.getByRole('button', { name: /Luis/ }).style.width).toBe('calc(50% - 8px)');
        expect(screen.getByRole('button', { name: /Eva/ }).style.width).toBe('calc(50% - 8px)');
        const afterHours = screen.getByRole('button', { name: /Rosa 22:00/ });
        expect(afterHours.style.width).toBe('calc(100% - 8px)');
        expect(afterHours.style.top).toBe('1200px');
    });

    it('en el celular pasa a una lista por barbero', () => {
        screenIs(false);
        render(<AgendaView />);
        expect(screen.queryByRole('button', { name: 'Pedro Gil 10:00' })).toBeNull();
        expect(screen.getByLabelText('Pedro Gil').textContent).toMatch(/Luis/);
        expect(screen.getAllByRole('button', { name: 'Nueva cita' }).length).toBe(3);
    });

    const fillNew = async () => {
        fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'María' } });
        fireEvent.click(await screen.findByLabelText('Corte'));
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Crear cita' })); }); // deja correr la promesa del guardado
    };
    const closed = () => waitFor(() => expect(screen.queryByRole('button', { name: 'Crear cita' })).toBeNull());

    it('crear en una franja manda scheduledAt en ISO con la hora local y el barbero de la columna', async () => {
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: 'Ana Ruiz 09:30' }));
        await fillNew();
        await closed();
        expect(api.salon.createTicket).toHaveBeenCalledWith({
            customerName: 'María', barberId: 'b2', scheduledAt: local('09:30'), services: [{ productId: 'p1', quantity: 1 }],
        });
    });

    it('permite buscar y asociar un cliente registrado a la cita', async () => {
        queue.customers = [{ id: 'c1', name: 'María Díaz', phone: '8095550102' }];
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: 'Ana Ruiz 09:30' }));
        fireEvent.change(screen.getByLabelText('Buscar cliente registrado'), { target: { value: 'María' } });
        fireEvent.click(screen.getByRole('button', { name: /María Díaz/ }));
        fireEvent.click(await screen.findByLabelText('Corte'));
        fireEvent.click(screen.getByRole('button', { name: 'Crear cita' }));
        await closed();
        expect(api.salon.createTicket).toHaveBeenCalledWith(expect.objectContaining({
            customerId: 'c1', customerName: 'María Díaz', customerPhone: '8095550102',
        }));
    });

    it('"Cualquiera" manda barberId null', async () => {
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: 'Cualquiera 08:00' }));
        await fillNew();
        await closed();
        expect(api.salon.createTicket).toHaveBeenCalledWith(expect.objectContaining({ barberId: null, scheduledAt: local('08:00') }));
    });

    it('un 409 muestra el mensaje del servidor y deja abierta la cita', async () => {
        api.salon.createTicket.mockRejectedValue(new Error('Pedro Gil ya tiene una cita a esa hora'));
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: 'Pedro Gil 10:00' }));
        await fillNew();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Crear cita' }).disabled).toBe(false)); // sigue abierta para reintentar
        expect(toast.error).toHaveBeenCalledWith('Pedro Gil ya tiene una cita a esa hora');
    });

    it('"Mover" llama a updateTicket con la nueva hora y barbero', async () => {
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: /Luis/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Mover' }));
        fireEvent.change(screen.getByLabelText('Hora'), { target: { value: '11:15' } });
        fireEvent.change(screen.getByLabelText('Barbero'), { target: { value: 'b2' } });
        fireEvent.click(screen.getByRole('button', { name: 'Mover cita' }));
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t1', { scheduledAt: local('11:15'), barberId: 'b2' }));
    });

    it('"No vino" pide confirmación y solo marca si se acepta', async () => {
        confirmDialog.mockResolvedValueOnce(false);
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: /Luis/ }));
        fireEvent.click(screen.getByRole('button', { name: 'No vino' }));
        await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
        expect(api.salon.updateTicket).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'No vino' }));
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t1', { status: 'no_show' }));
    });

    it('"Cancelar" pide confirmación y solo cancela si se acepta', async () => {
        confirmDialog.mockResolvedValueOnce(false);
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: /Luis/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
        expect(api.salon.updateTicket).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(api.salon.updateTicket).toHaveBeenCalledWith('t1', { status: 'cancelled' }));
    });

    it('las citas que se pisan en "Cualquiera" van lado a lado', () => {
        queue.data.appointments = ['a', 'b'].map((id, i) => ({ id, label: `A-00${i + 1}`, customerName: `Cli${id}`, barberId: null, status: 'waiting', durationMinutes: 30, scheduledAt: local('13:00'), services: [] }));
        render(<AgendaView />);
        const [a, b] = ['Clia', 'Clib'].map((n) => screen.getByRole('button', { name: new RegExp(n) }));
        expect(a.style.width).toBe('calc(50% - 8px)');
        expect(b.style.left).toBe('calc(50% + 4px)');
    });

    it('la hora mostrada es la de RD y el campo avanza de 15 en 15 min', () => {
        render(<AgendaView />);
        fireEvent.click(screen.getByRole('button', { name: /Luis/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Mover' }));
        expect(screen.getByLabelText('Hora').value).toBe('10:00');
        expect(screen.getByLabelText('Hora').getAttribute('step')).toBe('900');
    });

    it('App enlaza la vista "salon-agenda"', () => {
        const app = fs.readFileSync('src/App.jsx', 'utf8');
        expect(app).toMatch(/import AgendaView from '\.\/views\/salon\/AgendaView\.jsx'/);
        expect(app).toMatch(/case 'salon-agenda':\s*return <AgendaView/);
    });
});
