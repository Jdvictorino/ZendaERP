import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const update = vi.fn();
vi.mock('../src/api/client.js', () => ({
  default: { warehouses: { list: vi.fn(async () => ({ branches: [] })) } },
  settings: { update: (...a) => update(...a) },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn(), promise: (p, m) => p.then((r) => { m.success?.(r); return r; }) } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import RegistersTab from '../src/components/settings/RegistersTab.jsx';

const profile = { cash: { tolerance: 0, registers: [{ id: 'REG-1', name: 'Principal', enabled: true }, { id: 'REG-2', name: 'Segunda', enabled: true }] } };
beforeEach(() => update.mockReset().mockImplementation(async (p) => p));

describe('RegistersTab', () => {
  it('el código de una caja guardada queda deshabilitado y el nombre no', () => {
    render(<RegistersTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    const codes = screen.getAllByLabelText(/Código de la terminal/);
    expect(codes[0].disabled).toBe(true);
    expect(screen.getAllByLabelText('Nombre de la terminal')[0].disabled).toBe(false);
  });

  it('Añadir después de borrar no repite el código', () => {
    render(<RegistersTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    fireEvent.click(screen.getByLabelText('Quitar REG-1'));
    fireEvent.click(screen.getByText(/Añadir caja/));
    const values = screen.getAllByLabelText(/Código de la terminal/).map((i) => i.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it('escribir el código de una caja nueva no remonta la fila', () => {
    render(<RegistersTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    fireEvent.click(screen.getByText(/Añadir caja/));
    const input = screen.getAllByLabelText(/Código de la terminal/)[2];
    fireEvent.change(input, { target: { value: 'CAJA-A' } });
    expect(screen.getAllByLabelText(/Código de la terminal/)[2]).toBe(input);
  });

  it('no manda la clave interna al guardar', async () => {
    render(<RegistersTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    fireEvent.click(screen.getByText('Guardar cajas'));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(JSON.stringify(update.mock.calls[0][0])).not.toContain('_key');
  });
});
