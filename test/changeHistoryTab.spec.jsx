import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ChangeHistoryTab from '../src/components/settings/ChangeHistoryTab.jsx';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../src/api/client.js', () => ({ get }));

it('filtra, pagina y muestra el detalle de un cambio', async () => {
    const event = {
        id: 'evento', recordId: 'cliente', recordName: 'Cliente nuevo', entity: 'customer', action: 'update',
        actorName: 'Ana', createdAt: '2026-12-11T21:00:00Z',
        changes: { name: { before: 'Cliente anterior', after: 'Cliente nuevo' }, privateFieldsChanged: ['email'] },
    };
    get.mockImplementation(async (_path, params) => {
        if (params.before) return { data: [], next: null };
        return { data: [event], next: 'evento' };
    });
    render(<ChangeHistoryTab />);
    expect(await screen.findByText('Clientes · Modificación · Ana')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Ver cambios'));
    expect(screen.getByText('Antes: Cliente anterior · Después: Cliente nuevo')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo de registro' }), { target: { value: 'customer' } });
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/change-history', { entity: 'customer', before: undefined }));
    fireEvent.click(await screen.findByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/change-history', { entity: 'customer', before: 'evento' }));
});
