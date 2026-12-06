import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReceiveModal from '../src/components/purchases/ReceiveModal.jsx';

const order = { number: 'OC-1', items: [{ id: 'i1', productId: 'p1', quantity: 2, receivedQuantity: 0, unitCost: '10', packagingFactor: '12', product: { name: 'Yogur', tracksLots: true }, packagingName: 'Caja x12' }] };
const open = () => { const onSubmit = vi.fn(); render(<ReceiveModal isOpen onClose={() => {}} order={order} onSubmit={onSubmit} />); return onSubmit; };

describe('ReceiveModal con lotes', () => {
    it('avisa cuánto falta y no deja confirmar hasta que los lotes sumen lo recibido', async () => {
        const onSubmit = open();
        expect(screen.getByText('Faltan 24 por asignar a un lote')).toBeTruthy(); // 2 cajas x 12
        fireEvent.change(screen.getByLabelText('Código del lote 1.1'), { target: { value: 'A1' } });
        fireEvent.change(screen.getByLabelText('Vencimiento del lote 1.1'), { target: { value: '2027-01-31' } });
        fireEvent.change(screen.getByLabelText('Cantidad del lote 1.1'), { target: { value: '20' } });
        expect(screen.getByText('Faltan 4 por asignar a un lote')).toBeTruthy();
        expect(screen.getByText('Registrar recepción').closest('button').disabled).toBe(true);
        fireEvent.click(screen.getByText('Agregar lote'));
        fireEvent.change(screen.getByLabelText('Código del lote 1.2'), { target: { value: 'A2' } });
        fireEvent.change(screen.getByLabelText('Vencimiento del lote 1.2'), { target: { value: '2027-03-31' } });
        fireEvent.change(screen.getByLabelText('Cantidad del lote 1.2'), { target: { value: '4' } });
        fireEvent.click(screen.getByText('Registrar recepción'));
        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
        expect(onSubmit.mock.calls[0][0].lines[0].lots).toEqual([
            { code: 'A1', expiresAt: '2027-01-31', quantity: 20 }, { code: 'A2', expiresAt: '2027-03-31', quantity: 4 }]);
    });

    it('un producto sin lotes no pide reparto', () => {
        const onSubmit = vi.fn();
        render(<ReceiveModal isOpen onClose={() => {}} order={{ ...order, items: [{ ...order.items[0], product: { name: 'Yogur' } }] }} onSubmit={onSubmit} />);
        expect(screen.queryByText(/por asignar a un lote/)).toBeNull();
        expect(screen.getByText('Registrar recepción').closest('button').disabled).toBe(false);
    });

    it('explica por qué no se puede confirmar cuando las cantidades cuadran pero falta código o fecha', () => {
        open();
        fireEvent.change(screen.getByLabelText('Cantidad del lote 1.1'), { target: { value: '24' } });
        expect(screen.getByText('Completa código y vencimiento de cada lote')).toBeTruthy();
        expect(screen.getByText(/Total esperado/).textContent).toContain('24');
        expect(screen.getByText('Registrar recepción').closest('button').disabled).toBe(true);
    });
});
