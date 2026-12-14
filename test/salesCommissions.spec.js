import { describe, expect, it } from 'vitest';
import { earnedCommission } from '../backend/src/services/salesCommissions.js';

const full = {
    isBilled: true, status: 'Pagado', subtotal: 80, total: 94.4, amountPaid: 94.4,
    creditNotes: [], items: [], orderNumber: 'ORD-1',
};
const commission = (invoice = {}) => earnedCommission({
    sellerId: 'seller-1', sellerName: 'Ana', rate: '5.00', invoice: { ...full, ...invoice },
});

describe('comisiones de venta', () => {
    it('liquida el porcentaje histórico sobre la venta neta, sin ITBIS', () => {
        expect(commission()).toMatchObject({ sellerId: 'seller-1', sellerName: 'Ana', base: 80, rate: 5, amount: 4 });
    });

    it('espera hasta cobrar toda la factura incluso si el estado se marcó como pagada', () => {
        expect(commission({ amountPaid: 50 })).toBeNull();
        expect(commission({ amountPaid: 94.39 })).toBeNull();
        expect(commission({ amountPaid: 94.4 })).toMatchObject({ amount: 4 });
    });

    it('excluye pedidos sin facturar, facturas anuladas y notas sin cobro', () => {
        expect(commission({ isBilled: false })).toBeNull();
        expect(commission({ status: 'Anulado' })).toBeNull();
        expect(commission({ status: 'Cancelado' })).toBeNull();
        expect(commission({ amountPaid: 0, creditedAmount: 94.4 })).toBeNull();
    });

    it('reduce la base sin ITBIS si hubo una devolución parcial', () => {
        expect(commission({
            subtotal: 150, total: 168, amountPaid: 109, creditedAmount: 59,
            items: [
                { id: 'taxable', productName: 'Taza', unitPrice: 50, quantity: 2, taxRate: 18 },
                { id: 'exempt', productName: 'Libro', unitPrice: 50, quantity: 1, taxRate: 0 },
            ],
            creditNotes: [{ amount: 59, items: [{ itemId: 'taxable', quantity: 1 }] }],
        })).toMatchObject({ base: 100, amount: 5 });
    });
});
