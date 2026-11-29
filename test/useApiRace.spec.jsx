// useApi: si una respuesta vieja (p. ej. la lista sin filtro de sucursal) llega después de la nueva, se descarta.
import { renderHook, act, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

const pending = [];
vi.mock('../src/api/client.js', () => ({
  default: { get: vi.fn((_endpoint, params) => new Promise((resolve, reject) => pending.push({ params, resolve, reject }))) },
}));
const { useApi } = await import('../src/hooks/useApi.js');

describe('useApi: carrera de respuestas', () => {
  beforeEach(() => { pending.length = 0; });

  it('aplica solo la respuesta de la última petición', async () => {
    const { result, rerender } = renderHook(({ params }) => useApi('/invoices', { params }), { initialProps: { params: {} } });
    rerender({ params: { branchId: 'b1' } });
    expect(pending.map((p) => p.params)).toEqual([{}, { branchId: 'b1' }]);

    await act(async () => { pending[1].resolve({ data: ['sucursal'] }); });
    await act(async () => { pending[0].resolve({ data: ['todas'] }); });
    expect(result.current.data).toEqual(['sucursal']);
    expect(result.current.loading).toBe(false);
  });

  it('un error de una petición vieja no pisa los datos nuevos', async () => {
    const { result } = renderHook(() => useApi('/invoices'));
    act(() => { result.current.refetch({ branchId: 'b1' }); });
    await act(async () => { pending[1].resolve({ data: ['nuevo'] }); });
    await act(async () => { pending[0].reject(new Error('viejo')); });
    await waitFor(() => expect(result.current.data).toEqual(['nuevo']));
    expect(result.current.error).toBeNull();
  });
});
