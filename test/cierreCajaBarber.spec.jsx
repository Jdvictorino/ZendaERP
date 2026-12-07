import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ shifts: { list: vi.fn() }, invoices: { list: vi.fn() } }));
vi.mock('../src/api/client.js', () => ({ default: api, ...api }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import CierreCajaModal from '../src/components/modals/CierreCajaModal.jsx';

describe('cierre diario', () => {
    it('el efectivo de un turno de barbero no suma al esperado de la caja', async () => {
        api.invoices.list.mockResolvedValue({ data: [
            { id: 'i1', paymentMethod: 'efectivo', amountPaid: 500, payments: [{ efectivo: 500, shiftId: 'sb' }] },
            { id: 'i2', paymentMethod: 'efectivo', amountPaid: 200, payments: [{ efectivo: 200, shiftId: 'sc' }] },
        ] });
        api.shifts.list.mockResolvedValue({ data: [{ id: 'sb', registerId: 'barber:u1', movements: [] }, { id: 'sc', registerId: 'caja-1', movements: [] }] });
        render(<CierreCajaModal currentUserProfile={{}} companyProfile={{}} onClose={vi.fn()} />);
        await waitFor(() => expect(screen.getByText(/Efectivo Esperado en Caja/).textContent).toMatch(/200\.00/));
        expect(api.shifts.list).toHaveBeenCalledWith(expect.objectContaining({ includeBarbers: 1 }));
    });
});
