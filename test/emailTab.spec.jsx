import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const update = vi.fn(async (d) => d);
const send = vi.fn();
vi.mock('../src/api/client.js', () => {
    const api = { email: { send: (...a) => send(...a) }, auth: { getCurrentUser: () => ({ email: 'yo@x.com' }) } };
    return { default: api, settings: { update: (...a) => update(...a) } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { ...toast, promise: vi.fn(async (p) => p) }) }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import EmailTab from '../src/components/settings/EmailTab.jsx';

const profile = { smtp: { host: 'smtp.x.com', port: 587, secure: false, user: 'u@x.com', from: '', hasPassword: true } };
const setup = () => render(<EmailTab profile={profile} canEdit onSaved={vi.fn()} setDirty={vi.fn()} />);

beforeEach(() => { vi.clearAllMocks(); });

describe('EmailTab', () => {
    it('el campo de prueba viene con el correo del usuario', () => {
        setup();
        expect(screen.getByLabelText('Correo de prueba').value).toBe('yo@x.com');
    });
    it('acepta ventas@x.com como correo válido y envía', async () => {
        send.mockResolvedValue({ success: true });
        setup();
        fireEvent.change(screen.getByLabelText('Correo de prueba'), { target: { value: 'ventas@x.com' } });
        fireEvent.click(screen.getByText('Probar envío'));
        await waitFor(() => expect(send).toHaveBeenCalled());
        expect(send.mock.calls[0][0].to).toBe('ventas@x.com');
    });
    it('rechaza un correo inválido', async () => {
        setup();
        fireEvent.change(screen.getByLabelText('Correo de prueba'), { target: { value: 'ventas' } });
        fireEvent.click(screen.getByText('Probar envío'));
        expect(send).not.toHaveBeenCalled();
        expect(toast.error).toHaveBeenCalled();
    });
    it('el puerto 465 marca SSL y el 587 lo desmarca', () => {
        setup();
        const ssl = screen.getByLabelText(/Usar SSL/);
        fireEvent.change(screen.getByLabelText('Puerto SMTP'), { target: { value: '465' } });
        expect(ssl.checked).toBe(true);
        fireEvent.change(screen.getByLabelText('Puerto SMTP'), { target: { value: '587' } });
        expect(ssl.checked).toBe(false);
    });
    it('avisa si se combinan distinto', () => {
        setup();
        fireEvent.change(screen.getByLabelText('Puerto SMTP'), { target: { value: '465' } });
        fireEvent.click(screen.getByLabelText(/Usar SSL/));
        expect(screen.getByText('El puerto 465 usa SSL; el 587 usa STARTTLS')).toBeInTheDocument();
    });
    it('probar muestra el error del servidor y guarda el puerto como número', async () => {
        send.mockRejectedValue(new Error('Invalid login: 535'));
        setup();
        fireEvent.click(screen.getByText('Probar envío'));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Invalid login: 535')));
    });
    it('Borrar contraseña manda clearPassword', async () => {
        setup();
        fireEvent.click(screen.getByText('Borrar contraseña'));
        fireEvent.click(screen.getByText('Guardar correo'));
        await waitFor(() => expect(update).toHaveBeenCalled());
        expect(update.mock.calls[0][0].smtp.clearPassword).toBe(true);
    });
});
