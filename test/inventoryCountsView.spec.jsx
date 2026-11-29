import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const line = { id: 'l1', productId: 'p1', name: 'Aceite', productName: 'Aceite', variantName: null, code: 'ACE1', barcode: '7461', unit: 'unidad', allowFractions: false, countedQty: null };
const open = { id: 'c1', number: 3, name: 'Pasillo 1', status: 'abierto', lines: [line, { ...line, id: 'l2', name: 'Sal', productName: 'Sal', code: 'SAL1', barcode: '999' }] };
const review = {
    id: 'c1', number: 3, name: 'Pasillo 1', status: 'en_revision', shortageValue: 50, surplusValue: 0,
    lines: [{ ...line, countedQty: 8, systemQty: 10, difference: -2, unitCost: 25, value: -50 }], uncounted: [{ ...line, id: 'l9', name: 'Harina', productName: 'Harina' }]
};

vi.mock('../src/api/client.js', () => ({
    default: { warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) } },
    inventoryCounts: {
        list: vi.fn(), get: vi.fn(), create: vi.fn(), count: vi.fn(), close: vi.fn(), reopen: vi.fn(), cancel: vi.fn(), apply: vi.fn()
    },
    products: { list: vi.fn().mockResolvedValue({ data: [] }) },
    categories: { list: vi.fn().mockResolvedValue([]) },
    warehouses: { list: vi.fn().mockResolvedValue({ warehouses: [{ id: 'w1', name: 'Principal', isActive: true }, { id: 'w2', name: 'Depósito', isActive: true }], workWarehouseId: 'w1' }) }
}));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

import { inventoryCounts } from '../src/api/client.js';
import InventoryCountsView from '../src/views/InventoryCountsView.jsx';
import { useNavigationItems } from '../src/hooks/useNavigationItems.js';

const summary = (c) => ({ warehouseName: 'Principal', id: c.id, number: c.number, name: c.name, status: c.status, totalLines: 2, countedLines: 0 });
const setup = (count, role) => {
    inventoryCounts.list.mockResolvedValue([summary(count)]);
    inventoryCounts.get.mockResolvedValue(count);
    render(<InventoryCountsView currentUserProfile={{ role }} />);
};
const openIt = async () => { const el = await screen.findByText('Pasillo 1'); await act(async () => { fireEvent.click(el); }); };

beforeEach(() => vi.clearAllMocks());

describe('InventoryCountsView: almacén', () => {
    it('la lista y el detalle muestran el almacén', async () => {
        setup({ ...open, warehouseName: 'Principal' }, 'manager');
        await screen.findByText('Principal');
        await openIt();
        expect(await screen.findByText('Almacén: Principal')).toBeTruthy();
    });

    it('un conteo nuevo manda warehouseId', async () => {
        inventoryCounts.list.mockResolvedValue([]);
        inventoryCounts.create.mockResolvedValue(open);
        inventoryCounts.get.mockResolvedValue(open);
        render(<InventoryCountsView currentUserProfile={{ role: 'manager' }} />);
        fireEvent.click(await screen.findByText('Nuevo conteo'));
        const sel = await screen.findByLabelText('Almacén');
        await waitFor(() => expect(sel.value).toBe('w1'));
        fireEvent.change(sel, { target: { value: 'w2' } });
        fireEvent.change(screen.getByLabelText('Nombre del conteo'), { target: { value: 'Pasillo 1' } });
        fireEvent.click(screen.getByText('Crear conteo'));
        await waitFor(() => expect(inventoryCounts.create).toHaveBeenCalledWith({ name: 'Pasillo 1', scope: { type: 'todos' }, warehouseId: 'w2' }));
    });
});

describe('InventoryCountsView', () => {
    it('conteo abierto: no muestra la existencia y guarda la cantidad con Enter', async () => {
        inventoryCounts.count.mockResolvedValue({ ...line, countedQty: 8 });
        setup(open, 'supervisor');
        await openIt();
        expect((await screen.findAllByText('Aceite')).length).toBeGreaterThan(0);
        expect(screen.queryByText(/existencia/i)).toBeNull();
        const input = screen.getByLabelText('Cantidad de Aceite');
        fireEvent.change(input, { target: { value: '8' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() => expect(inventoryCounts.count).toHaveBeenCalledWith('c1', 'l1', 8));
    });

    it('abierto: el gerente puede cancelar y el supervisor no', async () => {
        inventoryCounts.cancel.mockResolvedValue({});
        setup(open, 'manager');
        await openIt();
        await act(async () => { fireEvent.click(await screen.findByText('Cancelar conteo')); });
        await waitFor(() => expect(inventoryCounts.cancel).toHaveBeenCalledWith('c1'));
    });

    it('abierto: el supervisor no ve Cancelar conteo', async () => {
        setup(open, 'supervisor');
        await openIt();
        await screen.findByText('Cerrar conteo');
        expect(screen.queryByText('Cancelar conteo')).toBeNull();
    });

    it('en revisión: el gerente ve diferencia y faltantes', async () => {
        setup(review, 'manager');
        await openIt();
        expect(await screen.findByText('Faltantes')).toBeTruthy();
        expect(screen.getByText('-2')).toBeTruthy();
        expect(screen.getByText('Harina')).toBeTruthy();
    });

    it('en revisión: el supervisor no ve números', async () => {
        setup({ ...review, lines: review.lines.map((l) => ({ ...l, systemQty: null, difference: null })) }, 'supervisor');
        await openIt();
        expect(await screen.findByText(/un gerente o administrador lo aplicará/)).toBeTruthy();
        expect(screen.queryByText('Faltantes')).toBeNull();
        expect(screen.queryByText('-2')).toBeNull();
    });

    it('Aplicar conteo confirma y llama apply', async () => {
        inventoryCounts.apply.mockResolvedValue({ id: 'c1', status: 'aplicado' });
        setup(review, 'admin');
        await openIt();
        fireEvent.click(await screen.findByText('Aplicar conteo'));
        await waitFor(() => expect(inventoryCounts.apply).toHaveBeenCalledWith('c1'));
    });
});

describe('correcciones de revisión', () => {
    it('conteo aplicado: el supervisor ve la tabla de solo lectura', async () => {
        setup({ ...review, status: 'aplicado', appliedAt: '2026-11-28T10:00:00Z' }, 'supervisor');
        await openIt();
        expect(await screen.findByText('Faltantes')).toBeTruthy();
        expect(screen.queryByText(/un gerente o administrador lo aplicará/)).toBeNull();
    });

    it('un guardado fallido se reintenta al volver a salir del campo', async () => {
        inventoryCounts.count.mockRejectedValueOnce(new Error('Sin red')).mockResolvedValue({ ...line, countedQty: 8 });
        setup(open, 'supervisor');
        await openIt();
        const input = await screen.findByLabelText('Cantidad de Aceite');
        fireEvent.change(input, { target: { value: '8' } });
        fireEvent.blur(input);
        await waitFor(() => expect(inventoryCounts.count).toHaveBeenCalledTimes(1));
        fireEvent.keyDown(input, { key: 'Enter' });
        await waitFor(() => expect(inventoryCounts.count).toHaveBeenCalledTimes(2));
    });
});

describe('menú', () => {
    const labels = (role) => renderHook(() => useNavigationItems(role, false)).result.current
        .flatMap((i) => [i, ...(i.children || [])]).map((i) => i.label);
    it('supervisor ve Conteos de inventario y cajero no', () => {
        expect(labels('supervisor')).toContain('Conteos de inventario');
        expect(labels('cashier')).not.toContain('Conteos de inventario');
    });
});
