import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/api/client.js', () => ({ API_URL: '/api' }));
import PublicSalonView from '../src/views/salon/PublicSalonView.jsx';

const token = 'a'.repeat(48);
const response = (data) => ({ ok: true, json: async () => data });

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
});

describe('Páginas públicas de Salones', () => {
    it('toma el turno y muestra la posición sin iniciar sesión', async () => {
        window.history.replaceState(null, '', '/turno/' + token);
        const fetch = vi.fn()
            .mockResolvedValueOnce(response({ branch: 'Centro', barbers: [], services: [{ id: 's1', name: 'Corte', durationMinutes: 20 }] }))
            .mockResolvedValueOnce(response({ id: 't1', number: 'A-002', status: 'waiting' }))
            .mockResolvedValueOnce(response({ number: 'A-002', status: 'waiting', position: 2, wait: 20 }));
        vi.stubGlobal('fetch', fetch);
        render(<PublicSalonView />);
        expect(await screen.findByRole('heading', { name: 'Centro' })).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'María' } });
        fireEvent.change(screen.getByLabelText('Teléfono'), { target: { value: '8095550102' } });
        fireEvent.click(screen.getByLabelText(/Corte/));
        fireEvent.click(screen.getByRole('button', { name: 'Tomar turno' }));
        expect(await screen.findByText(/Posición 2.*20 min/)).toBeInTheDocument();
        const [url, options] = fetch.mock.calls[1];
        expect(url.endsWith('/tickets')).toBe(true);
        expect(options.credentials).toBe('omit');
        expect(JSON.parse(options.body)).toEqual({ name: 'María', phone: '8095550102', barberId: null, services: ['s1'] });
    });

    it('la TV muestra el turno actual y los siguientes sin controles de edición', async () => {
        window.history.replaceState(null, '', '/pantalla/' + token);
        const fetch = vi.fn().mockResolvedValue(response({ branch: 'Centro', firstFree: [], barbers: [{
            name: 'Pedro M.', current: { number: 'A-001', client: 'María P.', service: 'Corte' },
            next: [{ number: 'A-002', wait: 5 }],
        }] }));
        vi.stubGlobal('fetch', fetch);
        render(<PublicSalonView />);
        expect(await screen.findByText('A-001 · María P.')).toBeInTheDocument();
        expect(screen.getByText('A-002')).toBeInTheDocument();
        expect(screen.queryByRole('button')).toBeNull();
    });
});
