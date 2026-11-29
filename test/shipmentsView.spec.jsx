import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const calls = [];
const DATA = {
  '/shipments': [{
    id: 's1', orderId: 'PED-1', toAddress: { name: 'Cliente Demo', city: 'Santo Domingo' }, courier: 'local',
    status: 'created', trackingNumber: 'TRACK-123', items: [{ name: 'X', quantity: 1 }],
  }],
};
vi.mock('../src/hooks/useApi.js', () => ({
  useApiCrud: (url, opts) => { calls.push([url, opts?.params]); return { data: DATA[url] || [], loading: false, refetch: vi.fn() }; },
}));
vi.mock('../src/api/client.js', () => ({
  default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [{ id: 'b1', name: 'Matriz' }, { id: 'b2', name: 'Norte' }] }) } },
  shipments: {}, users: {}, invoices: {}, customers: {},
}));

import ShipmentsViewSQL from '../src/views/ShipmentsViewSQL.jsx';

beforeEach(() => { calls.length = 0; localStorage.clear(); localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'admin' })); });

describe('ShipmentsViewSQL', () => {
  const view = () => render(<ShipmentsViewSQL companyProfile={{ name: 'Corp SRL' }} setView={() => {}} isMasterUser currentUserProfile={{ id: 'u', role: 'admin' }} />);

  it('lista los envíos con su destino y rastreo', () => {
    view();
    expect(screen.getByText('PED-1')).toBeTruthy();
    expect(screen.getByText('Cliente Demo')).toBeTruthy();
    expect(screen.getByText(/TRACK-123/)).toBeTruthy();
    expect(screen.getByText(/Crear envío/)).toBeTruthy();
  });

  it('al elegir una sucursal pide los envíos con branchId', async () => {
    view();
    fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
    expect(calls.filter(([u]) => u === '/shipments').at(-1)[1]).toEqual({ branchId: 'b2' });
  });
});
