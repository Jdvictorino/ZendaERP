import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

globalThis.React = React; // la vista usa el JSX automático de Vite; vitest lo compila clásico
const calls = [];
vi.mock('../src/hooks/useApi.js', () => ({
  useApiCrud: (url, opts) => { calls.push([url, opts?.params]); return { data: [], loading: false, refetch: vi.fn() }; },
  useApi: () => ({ data: null, loading: false }),
}));
vi.mock('../src/api/client.js', () => ({
  default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [{ id: 'b1', name: 'Matriz' }, { id: 'b2', name: 'Norte' }] }) } },
}));

import InvoicesViewSQL from '../src/views/InvoicesViewSQL.jsx';

beforeEach(() => { calls.length = 0; localStorage.clear(); localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'admin' })); });

describe('InvoicesViewSQL por sucursal', () => {
  it('pide ?branchId= al elegir una sucursal', async () => {
    render(<InvoicesViewSQL companyProfile={{ currency: 'DOP' }} currentUserProfile={{ id: 'u', role: 'admin' }} />);
    expect(calls.filter(([u]) => u === '/invoices').every(([, p]) => !p)).toBe(true);
    fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
    expect(calls.filter(([u]) => u === '/invoices').at(-1)[1]).toEqual({ branchId: 'b2' });
  });

  it('Limpiar vuelve la sucursal a Todas', async () => {
    render(<InvoicesViewSQL companyProfile={{ currency: 'DOP' }} currentUserProfile={{ id: 'u', role: 'admin' }} />);
    fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
    fireEvent.click(screen.getByRole('button', { name: /Limpiar/ }));
    expect(screen.getByLabelText('Sucursal').value).toBe('');
    expect(calls.filter(([u]) => u === '/invoices').at(-1)[1]).toBeFalsy();
  });
});
