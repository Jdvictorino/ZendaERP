import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api/client.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        auth: { ...actual.auth, login: vi.fn(), isAuthenticated: vi.fn(), getCurrentUser: vi.fn() },
        salon: { me: vi.fn(), checkIn: vi.fn(), checkOut: vi.fn() },
        shifts: { ...actual.shifts, close: vi.fn() },
    };
});
import { auth, salon, shifts } from '../src/api/client.js';
import App from '../src/App.jsx';
import BarberView from '../src/views/salon/BarberView.jsx';
import StaffCheckInView from '../src/views/salon/StaffCheckInView.jsx';

const absent = { present: false, presence: null, shift: null, branch: null, ownShift: false };
const present = (shift = null) => ({
    present: true, presence: { id: 'p1', checkInAt: '2026-12-06T14:00:00.000Z' },
    shift, branch: { id: 'b1', name: 'Sucursal Centro' }, ownShift: !!shift,
});
const setPath = (pathname, hostname = 'app.zendaerp.online') => {
    Object.defineProperty(window, 'location', { value: { pathname, hostname, search: '', href: '' }, writable: true, configurable: true });
};
const err = (message, status, data = {}) => Object.assign(new Error(message), { status, data: { error: message, ...data } });

beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    auth.isAuthenticated.mockReturnValue(true);
    auth.getCurrentUser.mockReturnValue({ id: 'u1', name: 'Pedro' });
    setPath('/barbero');
});

describe('App', () => {
    it('/barbero en admin.zendaerp.online abre la página del barbero y no el panel de la plataforma', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        setPath('/barbero', 'admin.zendaerp.online');
        render(<App />);
        expect(await screen.findByLabelText('Correo')).toBeTruthy();
    });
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
        expect(screen.getByText('Tu fila aparecerá aquí')).toBeTruthy();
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
        await waitFor(() => expect(shifts.close).toHaveBeenCalledWith('s1', 1500));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalled());
        expect(await screen.findByText(/No has marcado tu entrada/)).toBeTruthy();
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
        await waitFor(() => expect(shifts.close).toHaveBeenCalledWith('s9', 200));
        await waitFor(() => expect(salon.checkOut).toHaveBeenCalledTimes(2));
    });

    it('sin sesión guarda el token, pide entrar y lo usa después', async () => {
        auth.isAuthenticated.mockReturnValue(false);
        auth.login.mockResolvedValue({});
        salon.checkIn.mockResolvedValue({ presence: {}, shift: null, branch: { id: 'b1', name: 'Sucursal Centro' } });
        render(<StaffCheckInView />);
        fireEvent.change(await screen.findByLabelText('Correo'), { target: { value: 'p@x.com' } });
        fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secreta' } });
        expect(salon.checkIn).not.toHaveBeenCalled();
        expect(localStorage.getItem('staffCheckInToken')).toBe('abc');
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
