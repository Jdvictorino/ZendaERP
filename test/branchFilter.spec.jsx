import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const branches = [{ id: 'b1', name: 'Casa Matriz' }, { id: 'b2', name: 'Norte' }];
vi.mock('../src/api/client.js', () => ({ default: { warehouses: { list: vi.fn() } } }));
import api from '../src/api/client.js';
import BranchFilter, { useBranchFilter } from '../src/components/ui/BranchFilter.jsx';

const Host = ({ user }) => {
  const [v, set] = useBranchFilter('facturas', user);
  return <><span data-testid="efectivo">{v}</span><BranchFilter value={v} onChange={set} user={user} /></>;
};
const admin = { id: 'u1', role: 'admin' };

beforeEach(() => {
  localStorage.clear();
  api.warehouses.list.mockResolvedValue({ branches });
});

describe('BranchFilter', () => {
  it('recuerda la elección por pantalla', async () => {
    const { unmount } = render(<Host user={admin} />);
    fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
    expect(localStorage.getItem('branchFilter:facturas')).toBe('b2');
    unmount();
    render(<Host user={admin} />);
    expect((await screen.findByLabelText('Sucursal')).value).toBe('b2');
  });
  it('no aparece para un usuario de sucursal', async () => {
    render(<Host user={{ id: 'u2', role: 'cashier', branchId: 'b1' }} />);
    await waitFor(() => expect(api.warehouses.list).toHaveBeenCalled());
    expect(screen.queryByLabelText('Sucursal')).toBeNull();
  });
  it('no aparece con una sola sucursal activa', async () => {
    api.warehouses.list.mockResolvedValue({ branches: [branches[0], { id: 'b2', name: 'Norte', isActive: false }] });
    render(<Host user={admin} />);
    await waitFor(() => expect(api.warehouses.list).toHaveBeenCalled());
    expect(screen.queryByLabelText('Sucursal')).toBeNull();
  });
  it('si localStorage falla, queda en "Todas"', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
    render(<Host user={admin} />);
    const sel = await screen.findByLabelText('Sucursal');
    expect(sel.value).toBe('');
    fireEvent.change(sel, { target: { value: 'b2' } });
    expect(sel.value).toBe('b2');
    get.mockRestore(); set.mockRestore();
  });
  it('una sucursal guardada que ya no está activa se descarta y se borra', async () => {
    localStorage.setItem('branchFilter:facturas', 'b9');
    render(<Host user={admin} />);
    await screen.findByLabelText('Sucursal');
    await waitFor(() => expect(localStorage.getItem('branchFilter:facturas')).toBeNull());
    expect(screen.getByTestId('efectivo').textContent).toBe('');
  });
  it('con una sola sucursal activa o siendo de sucursal, lo guardado no filtra', async () => {
    localStorage.setItem('branchFilter:facturas', 'b2');
    api.warehouses.list.mockResolvedValue({ branches: [branches[0], { id: 'b2', name: 'Norte', isActive: false }] });
    const { unmount } = render(<Host user={admin} />);
    await waitFor(() => expect(localStorage.getItem('branchFilter:facturas')).toBeNull());
    expect(screen.getByTestId('efectivo').textContent).toBe('');
    unmount();
    localStorage.setItem('branchFilter:facturas', 'b2');
    api.warehouses.list.mockResolvedValue({ branches });
    render(<Host user={{ id: 'u2', role: 'cashier', branchId: 'b1' }} />);
    expect(screen.getByTestId('efectivo').textContent).toBe('');
    await waitFor(() => expect(localStorage.getItem('branchFilter:facturas')).toBeNull());
  });
});
