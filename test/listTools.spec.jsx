import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ListTools from '../src/components/ui/ListTools.jsx';

const { get, post, del, exportListExcel } = vi.hoisted(() => ({
    get: vi.fn(), post: vi.fn(), del: vi.fn(), exportListExcel: vi.fn(),
}));
vi.mock('../src/api/client.js', () => ({ get, post, del }));
vi.mock('../src/utils/listExcel.js', () => ({ exportListExcel }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const stored = { id: 'guardado', name: 'Activos', filters: { q: 'mesa', showInactive: false } };
beforeEach(() => {
    vi.resetAllMocks();
    get.mockResolvedValue({ data: [stored] });
    post.mockImplementation(async (_path, body) => ({ id: 'nuevo', ...body }));
});

it('guarda los filtros actuales y aplica una selección diferente', async () => {
    const filters = { q: 'silla', showInactive: true };
    const onApply = vi.fn();
    render(<ListTools view="customers" filters={filters} onApply={onApply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Filtros guardados' }));
    const name = await screen.findByLabelText('Nombre para guardar los filtros actuales');
    fireEvent.change(name, { target: { value: 'Inactivos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar filtro' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/saved-filters/customers', { name: 'Inactivos', filters }));
    await screen.findByRole('option', { name: 'Inactivos' });

    fireEvent.change(screen.getByLabelText('Filtro guardado'), { target: { value: stored.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtro' }));
    expect(onApply).toHaveBeenCalledWith(stored.filters);
    expect(screen.queryByRole('dialog')).toBeNull();
});

it('exporta las filas filtradas con la proyección declarada para Excel', async () => {
    render(<ListTools view="products" spreadsheet={{
        sheetName: 'Productos', headers: ['Código', 'Precio de venta'],
        rows: [{ code: '0015', price: 20.25, hidden: 'no exportar' }], mapRow: row => [row.code, row.price],
    }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Exportar Excel' }));
    await waitFor(() => expect(exportListExcel).toHaveBeenCalledWith({
        sheetName: 'Productos', headers: ['Código', 'Precio de venta'], rows: [['0015', 20.25]],
    }));
    expect(get).not.toHaveBeenCalled();
});
