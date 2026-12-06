import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../src/hooks/useApi.js', () => ({ useApiCrud: () => ({ data: [], loading: false }) }));
const summary = vi.fn();
vi.mock('../src/api/client.js', () => ({ default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [] }) }, lots: { summary: (...a) => summary(...a) } } }));

import DashboardViewSQL from '../src/views/DashboardViewSQL.jsx';

afterEach(() => localStorage.removeItem('user'));

describe('DashboardViewSQL por sucursal', () => {
  it('un usuario de sucursal ve las ventas pero no gastos ni ganancia', () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'cashier', branchId: 'b1' }));
    render(<DashboardViewSQL setView={() => {}} companyProfile={{ currency: 'DOP' }} />);
    expect(screen.getByText('Ventas Hoy')).toBeTruthy();
    expect(screen.queryByText('Gastos y Reembolsos')).toBeNull();
    expect(screen.queryByText('Ganancia Neta')).toBeNull();
    expect(screen.queryByText('Cuentas por cobrar')).toBeNull();
  });
  it('un administrador ve todas las tarjetas', () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'admin' }));
    render(<DashboardViewSQL setView={() => {}} companyProfile={{ currency: 'DOP' }} />);
    expect(screen.getByText('Gastos y Reembolsos')).toBeTruthy();
    expect(screen.getByText('Ganancia Neta')).toBeTruthy();
  });
  it('el aviso de vencimientos sale con datos y se oculta en 0', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u', role: 'admin' }));
    summary.mockResolvedValue({ expired: 2, expiringSoon: 1 });
    const { unmount } = render(<DashboardViewSQL setView={() => {}} companyProfile={{ currency: 'DOP' }} currentUserProfile={{ role: 'admin' }} />);
    expect(await screen.findByText(/2 productos con lotes vencidos/)).toBeTruthy();
    expect(summary).toHaveBeenCalledWith(undefined);
    unmount();
    summary.mockResolvedValue({ expired: 0, expiringSoon: 0 });
    render(<DashboardViewSQL setView={() => {}} companyProfile={{ currency: 'DOP' }} currentUserProfile={{ role: 'admin' }} />);
    await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Ver vencimientos')).toBeNull();
  });
});
