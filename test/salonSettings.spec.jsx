import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const update = vi.fn();
const api = vi.hoisted(() => ({
    warehouses: { list: vi.fn() },
    salon: { presence: vi.fn(), regenerateStaffQr: vi.fn(), regeneratePublicQr: vi.fn(), closePresence: vi.fn() },
    shifts: { close: vi.fn() },
    invoices: { list: vi.fn() },
    auth: { approve: vi.fn() },
}));
vi.mock('../src/api/client.js', () => ({ default: api, ...api, settings: { update: (...a) => update(...a) } }));
const confirmDialog = vi.fn(async () => true);
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: (...a) => confirmDialog(...a) }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), promise: vi.fn(async (p, m) => { const say = (f, x) => (typeof f === 'function' ? f(x) : f); try { const v = await p; say(m.success, v); return v; } catch (e) { say(m.error, e); throw e; } }) }) }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('react-qr-code', () => ({ default: ({ value }) => <div data-testid="qr" data-value={value} /> }));

const shiftRows = vi.hoisted(() => ({ data: [] }));
const useApiCrud = vi.hoisted(() => vi.fn());
vi.mock('../src/hooks/useApi.js', () => ({ useApiCrud }));
vi.mock('../src/utils/printer.js', () => ({ printHTML: vi.fn(async () => {}), printEscPosReceipt: vi.fn(async () => true) }));
vi.mock('../src/utils/audit.js', () => ({ logAction: vi.fn(async () => {}) }));
vi.mock('../src/components/ui/BranchFilter.jsx', () => ({ default: () => null, useBranchFilter: () => ['', vi.fn()] }));

import SalonSettings from '../src/components/settings/SalonSettings.jsx';
import BarberDesktopNotice from '../src/views/salon/BarberDesktopNotice.jsx';
import ShiftsViewSQL from '../src/views/ShiftsViewSQL.jsx';

const base = window.location.origin;
const setup = (profile, props = { canEdit: true, canClosePresence: true }) => render(<SalonSettings profile={profile} {...props} onSaved={vi.fn()} setDirty={vi.fn()} />);
const barberia = { businessType: 'barberia', salon: { enabled: true, barberOwnShift: false } };

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    update.mockImplementation(async (p) => p);
    useApiCrud.mockImplementation(() => ({ data: shiftRows.data, loading: false, error: null, remove: vi.fn(), refetch: vi.fn() }));
    confirmDialog.mockResolvedValue(true);
    api.invoices.list.mockResolvedValue({ data: [] });
    api.warehouses.list.mockResolvedValue({ branches: [{ id: 'b1', name: 'Centro', isActive: true, staffQrToken: 'tok1' }], warehouses: [] });
    api.salon.presence.mockResolvedValue({ data: [{ id: 'p1', branch: { name: 'Centro' }, user: { firstName: 'Pedro', lastName: 'Gil' }, checkInAt: '2026-12-06T14:00:00.000Z' }] });
});

describe('Servicios y turnos', () => {
    it('barbería ve la sección completa', async () => {
        setup(barberia);
        expect(await screen.findByText('Código de entrada de los barberos')).toBeTruthy();
    });
    it('distribuidora sin salón: solo la casilla de activar', async () => {
        setup({ businessType: 'distribuidora', salon: { enabled: false } });
        expect(screen.getByLabelText('Activar servicios y turnos')).toBeTruthy();
        expect(screen.queryByLabelText('Cada barbero cuadra su propio dinero')).toBeNull();
        expect(screen.queryByText('Código de entrada de los barberos')).toBeNull();
    });
    it('la casilla del turno propio se guarda y manda solo salon', async () => {
        setup(barberia);
        expect(screen.getByText('Se enciende sola al crear el segundo barbero; luego puedes apagarla')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Cada barbero cuadra su propio dinero'));
        fireEvent.click(screen.getByText('Guardar'));
        await waitFor(() => expect(update).toHaveBeenCalled());
        expect(update).toHaveBeenCalledWith({ salon: { enabled: true, barberOwnShift: true } });
    });
    it('sin tocar la casilla no manda barberOwnShift', async () => {
        setup(barberia);
        fireEvent.click(screen.getByText('Guardar'));
        await waitFor(() => expect(update).toHaveBeenCalled());
        expect(update).toHaveBeenCalledWith({ salon: { enabled: true } });
    });
    it('cada sucursal muestra su QR y generar otro pide confirmación', async () => {
        api.salon.regenerateStaffQr.mockResolvedValue({ staffQrToken: 'tok2' });
        setup(barberia);
        const qr = await screen.findByTestId('qr');
        expect(qr.dataset.value).toBe(`${base}/entrada/tok1`);
        expect(screen.getByText('Imprimir')).toBeTruthy();
        confirmDialog.mockResolvedValueOnce(false);
        fireEvent.click(screen.getByText('Generar otro código'));
        await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
        expect(api.salon.regenerateStaffQr).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('Generar otro código'));
        await waitFor(() => expect(api.salon.regenerateStaffQr).toHaveBeenCalledWith('b1'));
        await waitFor(() => expect(screen.getByTestId('qr').dataset.value).toBe(`${base}/entrada/tok2`));
    });
    it('genera el QR de clientes y el enlace de TV sin cambiar el QR del personal', async () => {
        const token = 'a'.repeat(48);
        api.salon.regeneratePublicQr.mockResolvedValue({ publicQueueToken: token });
        setup(barberia);
        const publicQr = within(screen.getByRole('region', { name: 'QR para clientes y pantalla de turnos' }));
        fireEvent.click(await publicQr.findByRole('button', { name: 'Generar QR' }));
        expect(await publicQr.findByTestId('qr')).toHaveAttribute('data-value', base + '/turno/' + token);
        expect(publicQr.getByRole('link', { name: 'Abrir pantalla de turnos' })).toHaveAttribute('href', base + '/pantalla/' + token);
        expect(api.salon.regeneratePublicQr).toHaveBeenCalledWith('b1');
        expect(api.salon.regenerateStaffQr).not.toHaveBeenCalled();
    });

    it('cerrar presencia pide confirmación y la quita de la lista', async () => {
        api.salon.closePresence.mockResolvedValue({});
        setup(barberia);
        expect(await screen.findByText(/Pedro Gil/)).toBeTruthy();
        fireEvent.click(screen.getByText('Cerrar presencia'));
        await waitFor(() => expect(api.salon.closePresence).toHaveBeenCalledWith('p1'));
        expect(confirmDialog).toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByText(/Pedro Gil/)).toBeNull());
    });
    it('un gerente cierra presencias pero no genera otro código', async () => {
        setup(barberia, { canEdit: false, canClosePresence: true });
        expect(await screen.findByText('Cerrar presencia')).toBeTruthy();
        expect(screen.queryByText('Generar otro código')).toBeNull();
    });
    it('el aviso de Cerrar presencia manda el turno a Turnos de caja', async () => {
        api.salon.closePresence.mockResolvedValue({});
        setup(barberia);
        fireEvent.click(await screen.findByText('Cerrar presencia'));
        await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
        expect(confirmDialog.mock.calls[0][0]).toMatch(/ciérralo en Turnos de caja/);
    });
    it('Imprimir marca solo el QR de esa sucursal, con su nombre y el texto para escanear', async () => {
        api.warehouses.list.mockResolvedValue({ branches: [
            { id: 'b1', name: 'Centro', isActive: true, staffQrToken: 'tok1' },
            { id: 'b2', name: 'Norte', isActive: true, staffQrToken: 'tok2' },
        ], warehouses: [] });
        const print = vi.spyOn(window, 'print').mockImplementation(() => {
            expect(document.body.classList.contains('printing-qr')).toBe(true);
            const marked = document.querySelectorAll('[data-print-qr="active"]');
            expect(marked).toHaveLength(1);
            expect(marked[0].textContent).toContain('Norte');
            expect(marked[0].textContent).toContain('Escanea para marcar tu entrada');
        });
        setup(barberia);
        const staff = within(screen.getByRole('region', { name: 'Código de entrada de los barberos' }));
        await staff.findByText('Norte');
        fireEvent.click(staff.getAllByText('Imprimir')[1]);
        expect(print).toHaveBeenCalled();
        window.dispatchEvent(new Event('afterprint'));
        expect(document.body.classList.contains('printing-qr')).toBe(false);
        expect(document.querySelectorAll('[data-print-qr="active"]')).toHaveLength(0);
        print.mockRestore();
    });
});

describe('Barbero en escritorio', () => {
    it('dice que use el celular, con su QR', () => {
        render(<BarberDesktopNotice />);
        expect(screen.getByText(`Usa tu celular: abre ${base}/barbero`)).toBeTruthy();
        expect(screen.getByTestId('qr').dataset.value).toBe(`${base}/barbero`);
        expect(screen.queryByRole('navigation')).toBeNull();
    });
});

describe('Turnos de caja', () => {
    it('un turno barber:<id> muestra Barbero y el nombre', () => {
        shiftRows.data = [{ id: 's1', status: 'open', registerId: 'barber:u1', user: { firstName: 'Pedro', lastName: 'Gil' } }];
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role: 'admin' }} />);
        expect(screen.getAllByText('Barbero Pedro Gil').length).toBeGreaterThan(0);
    });
    it('pide los turnos de barbero con includeBarbers=1', () => {
        shiftRows.data = [];
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role: 'admin' }} />);
        expect(useApiCrud.mock.calls[0]).toEqual(['/shifts', { params: { includeBarbers: 1 } }]);
    });
    it('el filtro de Caja ofrece "Barbero <nombre>" y deja elegirlo', () => {
        shiftRows.data = [
            { id: 's1', status: 'open', registerId: 'barber:u1', user: { firstName: 'Pedro', lastName: 'Gil' }, openedAt: '2026-12-06T14:00:00Z' },
            { id: 's2', status: 'open', registerId: null, user: { firstName: 'Ana', lastName: '' }, openedAt: '2026-12-06T13:00:00Z' },
        ];
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role: 'admin' }} />);
        const select = screen.getByRole('option', { name: 'Barbero Pedro Gil' }).closest('select');
        expect(screen.queryByText(/barber:u1/)).toBeNull();
        fireEvent.change(select, { target: { value: 'barber:u1' } });
        expect(screen.getAllByRole('row')).toHaveLength(2); // encabezado y el turno del barbero
    });
    it('la exportación CSV dice "Barbero <nombre>", nunca barber:<id>', async () => {
        shiftRows.data = [{ id: 's1', status: 'open', registerId: 'barber:u1', user: { firstName: 'Pedro', lastName: 'Gil' }, openedAt: '2026-12-06T14:00:00Z' }];
        let blob;
        const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b; return 'blob:x'; });
        URL.revokeObjectURL = URL.revokeObjectURL || (() => {});
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role: 'admin' }} />);
        fireEvent.click(screen.getByText('Exportar CSV'));
        const text = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); });
        expect(text).toContain('Barbero Pedro Gil');
        expect(text).not.toContain('barber:');
        create.mockRestore(); click.mockRestore();
    });
    it.each([['admin'], ['manager']])('%s cierra el turno abierto de un barbero con el mismo cierre de caja', async (role) => {
        shiftRows.data = [
            { id: 's1', status: 'open', registerId: 'barber:u1', openingAmount: 0, user: { firstName: 'Pedro', lastName: 'Gil' }, openedAt: '2026-12-06T14:00:00Z', movements: [] },
            { id: 's2', status: 'open', registerId: null, openingAmount: 0, user: { firstName: 'Ana' }, openedAt: '2026-12-06T13:00:00Z', movements: [] },
        ];
        api.shifts.close.mockResolvedValue({});
        const refetch = vi.fn();
        useApiCrud.mockImplementation(() => ({ data: shiftRows.data, loading: false, error: null, remove: vi.fn(), refetch }));
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role }} />);
        const buttons = screen.getAllByRole('button', { name: 'Cerrar turno' });
        expect(buttons).toHaveLength(1); // solo la fila del barbero
        fireEvent.click(buttons[0]);
        await waitFor(() => expect(api.invoices.list).toHaveBeenCalledWith({ paymentShiftId: 's1' }));
        expect(await screen.findByText(/Caja: Barbero Pedro Gil\. Cuenta el efectivo/)).toBeTruthy();
        fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar turno' }).at(-1));
        await waitFor(() => expect(api.shifts.close).toHaveBeenCalledWith('s1', 0, '', undefined));
        await waitFor(() => expect(refetch).toHaveBeenCalled());
        expect(screen.queryByText(/Cuenta el efectivo/)).toBeNull();
    });
    it('un cajero no ve Cerrar turno', () => {
        shiftRows.data = [{ id: 's1', status: 'open', registerId: 'barber:u1', user: { firstName: 'Pedro' }, openedAt: '2026-12-06T14:00:00Z' }];
        render(<ShiftsViewSQL companyProfile={{}} currentUserProfile={{ role: 'cashier' }} />);
        expect(screen.queryByRole('button', { name: 'Cerrar turno' })).toBeNull();
    });
});
