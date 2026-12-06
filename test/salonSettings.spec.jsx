import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const update = vi.fn();
const api = vi.hoisted(() => ({
    warehouses: { list: vi.fn() },
    salon: { presence: vi.fn(), regenerateStaffQr: vi.fn(), closePresence: vi.fn() },
}));
vi.mock('../src/api/client.js', () => ({ default: api, ...api, settings: { update: (...a) => update(...a) } }));
const confirmDialog = vi.fn(async () => true);
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: (...a) => confirmDialog(...a) }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), promise: vi.fn(async (p, m) => { try { const v = await p; m.success(v); return v; } catch (e) { m.error(e); throw e; } }) }) }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));
vi.mock('react-qr-code', () => ({ default: ({ value }) => <div data-testid="qr" data-value={value} /> }));

const shiftRows = vi.hoisted(() => ({ data: [] }));
vi.mock('../src/hooks/useApi.js', () => ({ useApiCrud: () => ({ data: shiftRows.data, loading: false, error: null, remove: vi.fn(), refetch: vi.fn() }) }));
vi.mock('../src/components/ui/BranchFilter.jsx', () => ({ default: () => null, useBranchFilter: () => ['', vi.fn()] }));

import SalonSettings from '../src/components/settings/SalonSettings.jsx';
import BarberDesktopNotice from '../src/views/salon/BarberDesktopNotice.jsx';
import ShiftsViewSQL from '../src/views/ShiftsViewSQL.jsx';

const base = window.location.origin;
const setup = (profile) => render(<SalonSettings profile={profile} canEdit onSaved={vi.fn()} setDirty={vi.fn()} />);
const barberia = { businessType: 'barberia', salon: { enabled: true, barberOwnShift: false } };

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    update.mockImplementation(async (p) => p);
    confirmDialog.mockResolvedValue(true);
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
    it('cerrar presencia pide confirmación y la quita de la lista', async () => {
        api.salon.closePresence.mockResolvedValue({});
        setup(barberia);
        expect(await screen.findByText(/Pedro Gil/)).toBeTruthy();
        fireEvent.click(screen.getByText('Cerrar presencia'));
        await waitFor(() => expect(api.salon.closePresence).toHaveBeenCalledWith('p1'));
        expect(confirmDialog).toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByText(/Pedro Gil/)).toBeNull());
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
        expect(screen.getByText('Barbero Pedro Gil')).toBeTruthy();
    });
});
