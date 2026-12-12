import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import EmailTemplatesTab from '../src/components/settings/EmailTemplatesTab.jsx';
import SendEmailModal from '../src/components/modals/SendEmailModal.jsx';
import { composeDocumentEmail, prepareDocumentEmail, receivableEntriesForCustomer } from '../src/utils/emailTemplates.js';

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), send: vi.fn() }));
vi.mock('../src/api/client.js', () => ({
    get: mocks.get, put: mocks.put, default: { email: { send: mocks.send } },
}));
vi.mock('react-hot-toast', () => ({ default: {
    success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn(), promise: promise => promise,
} }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

const company = { name: 'Empresa 1', currency: 'DOP', smtp: { host: 'smtp.example.invalid', user: 'empresa', hasPassword: true } };
const override = { subject: 'Tu factura {{numero}}', body: 'Hola {{cliente}}. Saldo {{saldo}}. {{archivo}}' };

beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue({ emailTemplates: { invoice: override } });
    mocks.send.mockResolvedValue({ success: true });
});

it('edita, previsualiza y restaura una plantilla', async () => {
    const onSaved = vi.fn();
    const setDirty = vi.fn();
    mocks.put.mockResolvedValue({ emailTemplates: {} });
    render(<EmailTemplatesTab profile={company} canEdit onSaved={onSaved} setDirty={setDirty} />);
    const subject = await screen.findByLabelText('Asunto');
    expect(subject).toHaveValue(override.subject);
    expect(screen.getByText('Tu factura 00125')).toBeInTheDocument();

    fireEvent.change(subject, { target: { value: '{{invalida}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar plantilla' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La variable {{invalida}} no está disponible');
    expect(mocks.put).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar predeterminada' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar plantilla' }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/settings/email-templates/invoice', { template: null }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ emailTemplates: {} }));
    expect(setDirty).toHaveBeenLastCalledWith(false);
});

it('usa la plantilla más reciente, adjunta el PDF y escapa el texto editado al enviar', async () => {
    const onCompose = vi.fn();
    const renderPdf = vi.fn(async () => 'data:application/pdf;base64,JVBERg==');
    await prepareDocumentEmail({
        type: 'invoice', company, customer: { name: '<Ana>', email: 'ana@example.invalid' },
        document: { invoiceNumber: 'VENTA-001', total: 250, amountPaid: 100 }, renderPdf, onCompose,
    });
    expect(renderPdf).toHaveBeenCalledWith('dataurl');
    const [draft] = onCompose.mock.calls[0];
    expect(draft.defaultSubject).toBe('Tu factura VENTA-001');
    expect(draft.defaultBody).toContain('Hola <Ana>');
    expect(draft.base64Attachment).toBe('JVBERg==');

    render(<SendEmailModal isOpen onClose={vi.fn()} {...draft} />);
    expect(screen.getByLabelText('Asunto')).toHaveValue('Tu factura VENTA-001');
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: '<b>Mensaje editado</b>' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar Correo/i }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
    const [payload] = mocks.send.mock.calls[0];
    expect(payload.html).toContain('&lt;b&gt;Mensaje editado&lt;/b&gt;');
    expect(payload.text).toContain('<b>Mensaje editado</b>');
    expect(payload.base64Attachment).toBe('JVBERg==');
});

it('mantiene separados los estados de clientes con el mismo nombre', () => {
    const entry = { invoice: { id: 'uno', customerId: 'c1' }, customerName: 'Ana', outstanding: 125 };
    const other = { invoice: { id: 'dos', customerId: 'c2' }, customerName: 'Ana', outstanding: 350 };
    const entries = receivableEntriesForCustomer([entry, other], entry);
    const message = composeDocumentEmail({ type: 'statement', company, customerName: 'Ana', entries });
    expect(entries).toEqual([entry]);
    expect(message.defaultBody).toContain('125');
    expect(message.defaultBody).not.toContain('350');
});
