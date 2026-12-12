import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api/client.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        // useApi lee la fila del barbero con api.get
        default: { ...actual.default, get: vi.fn(async () => ({ inService: null, queue: [], toCharge: [] })) },
        auth: { ...actual.auth, login: vi.fn(), isAuthenticated: vi.fn(), getCurrentUser: vi.fn(), getProfile: vi.fn(), logout: vi.fn(), approve: vi.fn() },
        settings: { ...actual.settings, get: vi.fn() },
        salon: { me: vi.fn(), checkIn: vi.fn(), checkOut: vi.fn(), catalog: vi.fn(async () => ({ data: [] })) },
        shifts: { ...actual.shifts, close: vi.fn() },
    };
});
import api, { auth, salon, shifts, settings } from '../src/api/client.js';
import App from '../src/App.jsx';
import BarberView from '../src/views/salon/BarberView.jsx';
import StaffCheckInView from '../src/views/salon/StaffCheckInView.jsx';
import { INACTIVITY_LIMIT_MS, SESSION_ACTIVITY_KEY } from '../src/hooks/sessionActivity.js';

const absent = { present: false, presence: null, shift: null, branch: null, ownShift: false };
const present = (shift = null) => ({
    present: true, presence: { id: 'p1', checkInAt: '2026-12-06T14:00:00.000Z' },
    shift, branch: { id: 'b1', name: 'Sucursal Centro' }, ownShift: !!shift,
});
const setPath = (pathname, hostname = 'app.zendaerp.online') => {
    Object.defineProperty(window, 'location', { value: { pathname, hostname, protocol: 'https:', origin: `https://${hostname}`, search: '', href: '' }, writable: true, configurable: true });
};
const err = (message, status, data = {}) => Object.assign(new Error(message), { status, data: { error: message, ...data } });

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    auth.isAuthenticated.mockReturnValue(true);
    // La forma que guarda el login (sanitizeUser): firstName y lastName, sin name
    auth.getCurrentUser.mockReturnValue({ id: 'u1', firstName: 'Pedro', lastName: 'Pérez', role: 'barber' });
    setPath('/barbero');
});

describe('App', () => {
    it('/barbero en admin.zendaerp.online abre la página del barbero y no el panel de la plataforma', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        setPath('/barbero', 'admin.zendaerp.online');
        render(<App />);
        expect(await screen.findByLabelText('Correo')).toBeTruthy();
    });

    it('en escritorio un barbero solo ve el aviso de usar el celular', async () => {
        setPath('/');
        auth.getProfile.mockResolvedValue({ user: { id: 'u1', firstName: 'Pedro', lastName: 'Pérez', role: 'barber' } });
        settings.get.mockResolvedValue({});
        render(<App />);
        expect(await screen.findByText(/Usa tu celular: abre .*\/barbero/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeTruthy();
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(document.querySelector('aside')).toBeNull();
    });
});

it.each([
    ['/barbero', BarberView, salon.me],
    ['/entrada/token-estacion', StaffCheckInView, salon.checkIn],
])('abre el login de %s sin ejecutar operaciones si venció la sesión', async (path, View, operation) => {
    setPath(path);
    sessionStorage.setItem(SESSION_ACTIVITY_KEY, String(Date.now() - INACTIVITY_LIMIT_MS));
    render(<View />);
    expect(await screen.findByText(/30 minutos de inactividad/)).toBeTruthy();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(operation).not.toHaveBeenCalled();
});

describe('BarberView', () => {
    it('sin sesión pide correo y contraseña y entra con auth.login', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        auth.login.mockResolvedValue({});
        salon.me.mockResolvedValue(absent);
        render(<BarberView />);
        fireEvent.change(await screen.findByLabelText('Correo'), { target: { value: 'p@x.com' } });
        fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta' } });
        fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
        await waitFor(() => expect(auth.login).toHaveBeenCalledWith('p@x.com', 'secreta'));
        expect(await screen.findByText(/No has marcado tu entrada/)).toBeTruthy();
    });

    it('ausente: pide escanear el QR de la estación', async () => {
        salon.me.mockResolvedValue(absent);
        render(<BarberView />);
        expect(await screen.findByText('No has marcado tu entrada. Escanea el código QR de tu estación')).toBeTruthy();
    });

    it('presente sin turno propio: Salir llama checkOut y vuelve a ausente', async () => {
        salon.me.mockResolvedValueOnce(present()).mockResolvedValue(absent);
        salon.checkOut.mockResolvedValue({});
        render(<BarberView />);
        expect(await screen.findByText('Sucursal Centro')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Pedro Pérez' })).toBeTruthy();
        expect(await screen.findByRole('heading', { name: 'Tu fila' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Salir' }));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalled());
        expect(await screen.findByText(/No has marcado tu entrada/)).toBeTruthy();
    });

    it('presente con turno propio: Salir pide el efectivo, cierra el turno y marca la salida', async () => {
        salon.me.mockResolvedValueOnce(present({ id: 's1' })).mockResolvedValue(absent);
        shifts.close.mockResolvedValue({});
        salon.checkOut.mockResolvedValue({});
        render(<BarberView />);
        expect(await screen.findByText('Tu turno de caja está abierto')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Salir' }));
        fireEvent.change(await screen.findByLabelText('Efectivo contado'), { target: { value: '1500' } });
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno y salir' }));
        await waitFor(() => expect(shifts.close).toHaveBeenCalledWith('s1', 1500, undefined, undefined));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalled());
        expect(await screen.findByText(/No has marcado tu entrada/)).toBeTruthy();
    });
});

describe('BarberView: cobro abierto', () => {
    it('mientras cobra no se ve "Salir" (no cierra el turno a medio cobro); al volver, sí', async () => {
        salon.me.mockResolvedValue(present({ id: 's1' }));
        settings.get.mockResolvedValue({});
        api.get.mockResolvedValue({ inService: null, queue: [], toCharge: [{ id: 't1', label: 'A-001', customerName: 'Juan', services: [{ productId: 'p1', name: 'Corte' }] }] });
        render(<BarberView />);
        fireEvent.click(await screen.findByRole('button', { name: 'Cobrar' }));
        expect(await screen.findByRole('button', { name: 'Volver' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Salir' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
        expect(await screen.findByRole('button', { name: 'Salir' })).toBeTruthy();
    });
});

describe('BarberView: fallos', () => {
    const fillAndExit = async (amount) => {
        fireEvent.click(await screen.findByRole('button', { name: 'Salir' }));
        fireEvent.change(await screen.findByLabelText('Efectivo contado'), { target: { value: amount } });
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno y salir' }));
    };

    it('si el cierre falla no marca la salida', async () => {
        salon.me.mockResolvedValue(present({ id: 's1' }));
        shifts.close.mockRejectedValue(err('Sin conexión', 500));
        render(<BarberView />);
        await fillAndExit('10');
        expect(await screen.findByText('Sin conexión')).toBeTruthy();
        expect(salon.checkOut).not.toHaveBeenCalled();
    });

    it('si el cierre pasó y la salida falló, el reintento solo marca la salida', async () => {
        salon.me.mockResolvedValueOnce(present({ id: 's1' })).mockResolvedValue(absent);
        shifts.close.mockResolvedValue({});
        salon.checkOut.mockRejectedValueOnce(err('Falló', 500)).mockResolvedValue({});
        render(<BarberView />);
        await fillAndExit('10');
        expect(await screen.findByText('Falló')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno y salir' }));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalledTimes(2));
        expect(shifts.close).toHaveBeenCalledTimes(1);
    });

    it('fuera de la tolerancia pide el PIN de un gerente y repite el cierre con su autorización', async () => {
        salon.me.mockResolvedValueOnce(present({ id: 's1' })).mockResolvedValue(absent);
        shifts.close.mockRejectedValueOnce(err('Se requiere autorización', 403, { code: 'APPROVAL_REQUIRED', action: 'shift_close_tolerance' })).mockResolvedValue({});
        auth.approve.mockResolvedValue({ approvalToken: 'tok' });
        salon.checkOut.mockResolvedValue({});
        render(<BarberView />);
        await fillAndExit('10');
        fireEvent.change(await screen.findByLabelText('PIN'), { target: { value: '1234' } });
        fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        await waitFor(() => expect(shifts.close).toHaveBeenLastCalledWith('s1', 10, undefined, 'tok'));
        expect(auth.approve).toHaveBeenCalledWith('1234', 'shift_close_tolerance');
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalled());
        expect(shifts.close).toHaveBeenCalledTimes(2);
    });

    it('Cancelar en el PIN cierra el diálogo y no repite el cierre', async () => {
        salon.me.mockResolvedValue(present({ id: 's1' }));
        shifts.close.mockRejectedValue(err('Se requiere autorización', 403, { code: 'APPROVAL_REQUIRED', action: 'shift_close_tolerance' }));
        render(<BarberView />);
        await fillAndExit('10');
        await screen.findByLabelText('PIN');
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByLabelText('PIN')).toBeNull());
        expect(await screen.findByText('Operación cancelada')).toBeTruthy();
        expect(shifts.close).toHaveBeenCalledTimes(1);
        expect(salon.checkOut).not.toHaveBeenCalled();
    });

    it('presencia cerrada con el turno abierto: avisa y deja cerrarlo sin marcar salida', async () => {
        salon.me.mockResolvedValueOnce({ ...absent, shift: { id: 's1' } }).mockResolvedValue(absent);
        shifts.close.mockResolvedValue({});
        render(<BarberView />);
        expect(await screen.findByText('Tu turno de caja sigue abierto; pide a un gerente que lo cierre o ciérralo aquí')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno' }));
        fireEvent.change(await screen.findByLabelText('Efectivo contado'), { target: { value: '0' } });
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno' }));
        await waitFor(() => expect(shifts.close).toHaveBeenCalledWith('s1', 0, undefined, undefined));
        await waitFor(() => expect(screen.queryByText(/Tu turno de caja sigue abierto/)).toBeNull());
        expect(salon.checkOut).not.toHaveBeenCalled();
    });

    it('Cerrar sesión vuelve al formulario de entrada', async () => {
        salon.me.mockResolvedValue(absent);
        auth.logout.mockResolvedValue();
        render(<BarberView />);
        fireEvent.click(await screen.findByRole('button', { name: 'Cerrar sesión' }));
        await waitFor(() => expect(auth.logout).toHaveBeenCalled());
        expect(await screen.findByLabelText('Correo')).toBeTruthy();
    });

    it('un login fallido muestra el mensaje', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        auth.login.mockRejectedValue(err('Credenciales inválidas', 401));
        render(<BarberView />);
        fireEvent.click(await screen.findByRole('button', { name: 'Entrar' }));
        expect(await screen.findByText('Credenciales inválidas')).toBeTruthy();
    });

    it('si me responde 401 vuelve al formulario de entrada', async () => {
        salon.me.mockRejectedValue(err('Sesión vencida', 401));
        render(<BarberView />);
        expect(await screen.findByLabelText('Correo')).toBeTruthy();
    });
});

describe('StaffCheckInView', () => {
    beforeEach(() => setPath('/entrada/abc'));

    it('con sesión marca la entrada con el token de la URL', async () => {
        salon.checkIn.mockResolvedValue({ presence: {}, shift: null, branch: { id: 'b1', name: 'Sucursal Centro' } });
        render(<StaffCheckInView />);
        expect(await screen.findByText('Entrada marcada en Sucursal Centro')).toBeTruthy();
        expect(salon.checkIn).toHaveBeenCalledWith('abc');
        expect(screen.getByRole('link', { name: 'Ir a mi página' }).getAttribute('href')).toBe('/barbero');
    });

    it.each([[404, 'Código no válido'], [403, 'Ese código es de otra sucursal']])('error %s muestra el mensaje del servidor', async (status, msg) => {
        salon.checkIn.mockRejectedValue(err(msg, status));
        render(<StaffCheckInView />);
        expect(await screen.findByText(msg)).toBeTruthy();
    });

    it('409 muestra el aviso y Marcar salida sigue el flujo de Salir', async () => {
        salon.checkIn.mockRejectedValue(err('Ya marcaste tu entrada', 409));
        salon.checkOut.mockRejectedValueOnce(err('Cuenta el efectivo para cerrar tu turno', 409, { shiftId: 's9' })).mockResolvedValue({});
        shifts.close.mockResolvedValue({});
        render(<StaffCheckInView />);
        expect(await screen.findByText('Ya marcaste tu entrada')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Marcar salida' }));
        fireEvent.change(await screen.findByLabelText('Efectivo contado'), { target: { value: '200' } });
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar turno y salir' }));
        await waitFor(() => expect(shifts.close).toHaveBeenCalledWith('s9', 200, undefined, undefined));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalledTimes(2));
    });

    it('sin sesión pide entrar y después usa el token de la URL', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        auth.login.mockResolvedValue({});
        salon.checkIn.mockResolvedValue({ presence: {}, shift: null, branch: { id: 'b1', name: 'Sucursal Centro' } });
        render(<StaffCheckInView />);
        fireEvent.change(await screen.findByLabelText('Correo'), { target: { value: 'p@x.com' } });
        fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta' } });
        expect(salon.checkIn).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
        await waitFor(() => expect(salon.checkIn).toHaveBeenCalledWith('abc'));
        expect(await screen.findByText('Entrada marcada en Sucursal Centro')).toBeTruthy();
    });

    it('un token mal codificado muestra Código no válido sin romper la página', async () => {
        setPath('/entrada/%E0%A4%A');
        render(<StaffCheckInView />);
        expect(await screen.findByText('Código no válido')).toBeTruthy();
        expect(salon.checkIn).not.toHaveBeenCalled();
    });

    it('sin token en la URL no usa uno viejo guardado', async () => {
        localStorage.setItem('staffCheckInToken', 'viejo');
        setPath('/entrada/');
        render(<StaffCheckInView />);
        expect(await screen.findByText('Código no válido. Escanea el QR de tu estación')).toBeTruthy();
        expect(salon.checkIn).not.toHaveBeenCalled();
    });
});
