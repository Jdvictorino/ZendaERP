import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const update = vi.fn();
vi.mock('../src/api/client.js', () => ({ settings: { update: (...a) => update(...a) } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn(), promise: (p, m) => p.then((r) => { m.success?.(r); return r; }) } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import PrinterTab from '../src/components/settings/PrinterTab.jsx';

const profile = { cash: { tolerance: 5, registers: [{ id: 'REG-1' }], printing: { mode: 'html', printerName: '' } } };
const setup = (props = {}) => render(<PrinterTab profile={profile} canEdit onSaved={vi.fn()} setDirty={vi.fn()} {...props} />);
beforeEach(() => { update.mockReset().mockImplementation(async (p) => p); try { localStorage.clear(); } catch { /* sin storage */ } });

describe('PrinterTab', () => {
  it('cambiar solo la impresora de este equipo no hace PUT', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Impresora de este equipo'), { target: { value: 'POS-58' } });
    fireEvent.click(screen.getByText('Guardar impresora'));
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByText('Esta opción se guarda solo en este equipo')).toBeInTheDocument();
  });

  it('un administrador que cambia la de la empresa manda solo printing, sin las cajas', async () => {
    setup();
    fireEvent.change(screen.getByLabelText('Modo de impresión'), { target: { value: 'escpos' } });
    fireEvent.click(screen.getByText('Guardar impresora'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][0]).toEqual({ cash: { printing: { mode: 'escpos', printerName: '' } } });
  });
});
