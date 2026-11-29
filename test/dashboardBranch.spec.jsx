import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../src/hooks/useApi.js', () => ({ useApiCrud: () => ({ data: [], loading: false }) }));
vi.mock('../src/api/client.js', () => ({ default: { warehouses: { list: vi.fn().mockResolvedValue({ branches: [] }) } } }));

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
});
