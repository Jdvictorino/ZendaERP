import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const updateNcf = vi.hoisted(() => vi.fn());
vi.mock('../src/api/client.js', () => ({ settings: { updateNcf } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), promise: vi.fn(), shown: [] }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), toast) }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import NcfModal from '../src/components/modals/NcfModal.jsx';
import NcfTab, { ncfAlerts } from '../src/components/settings/NcfTab.jsx';

describe('NcfModal', () => {
  it('editar y cerrar sin guardar no cambia el arreglo original', () => {
    const original = [{ code: 'B01', name: 'Crédito Fiscal (B01)', prefix: 'B01', start: 1, end: 100, next: 5, active: true }];
    const profile = { ncfSequences: original, ncf: {} };
    const snapshot = JSON.stringify(original);
    render(<NcfModal companyProfile={profile} onClose={() => {}} onSave={vi.fn()} isMasterUser />);
    fireEvent.change(screen.getAllByDisplayValue('B01')[0], { target: { value: 'XXX' } });
    fireEvent.change(screen.getAllByDisplayValue('100')[0], { target: { value: '999' } });
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe('guardar NCF', () => {
  it('un error del servidor se muestra con su mensaje, una sola vez, y el modal sigue abierto', async () => {
    // toast.promise como el real: muestra el texto de error y rechaza
    toast.promise.mockImplementation((p, m) => p.then((v) => { toast.shown.push(m.success(v)); return v; }, (e) => { toast.shown.push(m.error(e)); throw e; }));
    updateNcf.mockRejectedValue(new Error('Revisa la secuencia B01: el inicio debe ser 1 o más'));
    render(<NcfTab profile={{ ncfSequences: [], ncf: {} }} canEdit onSaved={vi.fn()} />);
    fireEvent.click(screen.getByText('Configurar secuencias NCF'));
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(toast.shown).toHaveLength(1));
    expect(toast.shown[0]).toBe('Revisa la secuencia B01: el inicio debe ser 1 o más');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByText('Gestionar secuencias de NCF')).toBeInTheDocument();
  });
});

describe('tabla de NCF', () => {
  it('end = 0 se muestra sin límite, no agotado', () => {
    render(<NcfTab profile={{ ncfSequences: [{ code: 'B01', name: 'Crédito Fiscal (B01)', prefix: 'B01', start: 1, end: 0, next: 5, active: true }] }} canEdit onSaved={vi.fn()} />);
    expect(screen.getByText('Sin límite')).toBeInTheDocument();
    expect(screen.queryByText('Agotado')).toBeNull();
    expect(screen.getByText('Activo')).toBeInTheDocument();
  });
});

describe('ncfAlerts', () => {
  const seq = (o) => ({ code: 'B01', active: true, start: 1, ...o });
  const today = '2026-06-01';
  it('9 restantes avisa y 10 no', () => {
    expect(ncfAlerts([seq({ end: 100, next: 92 })], today)).toHaveLength(1); // 9
    expect(ncfAlerts([seq({ end: 100, next: 91 })], today)).toHaveLength(0); // 10
  });
  it('vencido avisa', () => {
    expect(ncfAlerts([seq({ end: 100, next: 1, expiresAt: '2026-05-31' })], today)).toHaveLength(1);
    expect(ncfAlerts([seq({ code: 'B02', end: 100, next: 1, expiresAt: '2026-05-31' })], today)).toHaveLength(0);
  });
  it('end = 0 (sin límite) no avisa', () => {
    expect(ncfAlerts([seq({ end: 0, next: 1 })], today)).toHaveLength(0);
  });
});
