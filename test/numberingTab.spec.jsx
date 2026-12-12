import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import NumberingTab from '../src/components/settings/NumberingTab.jsx';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../src/api/client.js', () => ({ get, put }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }));

const rows = [
    { type: 'sales', label: 'Pedidos y facturas', prefix: 'ORD', digits: 6, next: '25' },
    { type: 'purchases', label: 'Órdenes de compra', prefix: 'OC', digits: 5, next: '4' },
    { type: 'employees', label: 'Empleados', prefix: 'EMP', digits: 5, next: '7' },
];
beforeEach(() => {
    vi.resetAllMocks();
    get.mockResolvedValue({ data: rows });
    put.mockResolvedValue({ data: [{ ...rows[0], prefix: 'VENTA', next: '26' }] });
});

it('previsualiza el formato y guarda solo los campos editados', async () => {
    const setDirty = vi.fn();
    render(<NumberingTab canEdit setDirty={setDirty} />);
    const group = await screen.findByRole('group', { name: 'Pedidos y facturas' });
    fireEvent.change(within(group).getByLabelText('Prefijo'), { target: { value: 'venta' } });
    expect(within(group).getByText('VENTA-000025')).toBeInTheDocument();
    expect(setDirty).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar numeración' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/internal-numbering', [{ type: 'sales', prefix: 'VENTA' }]));
    expect(await within(group).findByText('VENTA-000026')).toBeInTheDocument();
    expect(setDirty).toHaveBeenLastCalledWith(false);
});

it('permite consultar las series con acceso de solo lectura', async () => {
    render(<NumberingTab canEdit={false} setDirty={vi.fn()} />);
    const group = await screen.findByRole('group', { name: 'Órdenes de compra' });
    expect(within(group).getByLabelText('Prefijo')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Guardar numeración' })).toBeNull();
});
