import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import PaymentModal from '../src/components/modals/PaymentModal.jsx';
import { hostedPaymentUrl } from '../src/utils/paymentGateway.js';

const methods = vi.hoisted(() => ({
    create: vi.fn().mockResolvedValue({ provider: 'test', intentId: 'session-1', paymentUrl: 'https://checkout.example/pay/session-1', status: 'pending' }),
    fetch: vi.fn().mockResolvedValue({ status: 'paid', amountReceived: 0 }),
    update: vi.fn().mockResolvedValue({}),
}));
vi.mock('../src/utils/paymentGateway.js', async (original) => ({
    ...await original(),
    createPaymentIntent: methods.create,
    fetchPaymentIntentStatus: methods.fetch,
}));
vi.mock('../src/api/client.js', () => ({ default: { invoices: { update: methods.update } } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

const invoice = { id: 'invoice-1', total: 600, amountPaid: 150, taxAmount: 0 };
const companyProfile = { currency: 'DOP', payments: { gateway: { baseUrl: 'https://gateway.example', provider: 'test' } } };
const url = 'https://checkout.example/pay/session-1';

beforeEach(() => vi.clearAllMocks());

it('genera la página y muestra su QR con el saldo exacto de la factura', async () => {
    render(<PaymentModal invoice={invoice} companyProfile={companyProfile} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generar QR y enlace' }));
    const link = await screen.findByRole('link', { name: 'Abrir página de pago' });
    expect(link).toHaveAttribute('href', url);
    expect(screen.getByTitle('QR para abrir la página de pago')).toBeInTheDocument();
    expect(methods.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 450, currency: 'DOP' }));
    expect(methods.update).toHaveBeenCalledWith('invoice-1', expect.objectContaining({
        paymentGateway: expect.objectContaining({ amount: 450, currency: 'DOP', paymentUrl: url }),
    }));
});

it('un estado pagado sin importe confirmado no salda la factura', async () => {
    const onSuccess = vi.fn();
    render(<PaymentModal invoice={{ ...invoice, paymentGateway: { intentId: 'session-1', amount: 450, currency: 'DOP', status: 'pending', paymentUrl: url } }}
        companyProfile={companyProfile} onClose={() => {}} onSuccess={onSuccess} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar estado' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actualizar estado' })).toBeEnabled());
    expect(methods.fetch).toHaveBeenCalledOnce();
    expect(methods.update).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
});

it('solo acepta enlaces de pago HTTPS sin credenciales embebidas', () => {
    expect(hostedPaymentUrl(url)).toBe(url);
    expect(hostedPaymentUrl('javascript:alert(1)')).toBeNull();
    expect(hostedPaymentUrl('http://checkout.example/pay')).toBeNull();
    expect(hostedPaymentUrl('https://user:password@checkout.example/pay')).toBeNull();
});
