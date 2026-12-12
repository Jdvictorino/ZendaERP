import toast from 'react-hot-toast';
import { get } from '../api/client.js';
import { DOCUMENT_EMAIL_TEMPLATES, renderDocumentEmail } from '../../backend/src/services/documentEmailTemplates.js';
import { formatCurrency } from './formatCurrency.js';
import { smtpConfigured } from './smtpConfigured.js';
import { invoiceBalance } from './withholdings.js';

const FILE_NAMES = {
    invoice: 'factura', quote: 'cotizacion', statement: 'estado-de-cuenta',
    'credit-note': 'nota-credito', 'debit-note': 'nota-debito',
};
const DATE_FORMAT = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'America/Santo_Domingo' });

function dateText(value) {
    if (!value) return '—';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
    return Number.isNaN(date.valueOf()) ? '—' : DATE_FORMAT.format(date);
}

function money(value, currency) {
    try { return formatCurrency(value, currency || 'DOP'); }
    catch { return formatCurrency(value, 'DOP'); }
}

const internalNumberOf = invoice => invoice?.invoiceNumber || invoice?.orderNumber || invoice?.ncfNumber;
const filePart = value => String(value).trim().replace(/[\/\\:*?"<>|\s]+/g, '-').slice(0, 96);

export function receivableEntriesForCustomer(entries, entry) {
    const idOf = row => row?.invoice?.customerId || row?.customer?.id;
    const targetId = idOf(entry);
    if (targetId) return entries.filter(row => idOf(row) === targetId);
    return entries.filter(row => row === entry || (entry?.invoice?.id && row?.invoice?.id === entry.invoice.id));
}

export function composeDocumentEmail({ type, company, customer, document = {}, originalInvoice, entries = [], customerName, templates }) {
    const defaultTemplate = DOCUMENT_EMAIL_TEMPLATES[type];
    const name = customer?.name || customerName || document.customerName || 'Cliente';
    const noteNumber = document.creditNoteNumber || document.debitNoteNumber || document.ncfNumber;
    const isNote = type === 'credit-note' || type === 'debit-note';
    const number = (isNote ? noteNumber : internalNumberOf(document)) || '—';
    const statement = type === 'statement';
    const filename = `${FILE_NAMES[type]}-${filePart(statement ? name : number)}.pdf`;
    const docName = `${defaultTemplate.name} ${statement ? name : number}`;
    const formatMoney = amount => money(amount, company?.currency);
    const sum = field => entries.reduce((total, entry) => total + (Number(entry[field]) || 0), 0);
    const values = {
        cliente: name,
        empresa: company?.name || 'ZendaERP',
        archivo: filename,
        numero: number,
        fecha: dateText(statement ? new Date() : document.billedDate || document.date || document.createdAt),
        total: formatMoney(statement ? sum('total') : isNote ? document.amount ?? document.total : document.total),
        vencimiento: dateText(document.dueDate),
        saldo: formatMoney(statement ? sum('outstanding') : invoiceBalance({ ...document, amountPaid: document.amountPaid ?? document.paidAmount })),
        pagado: formatMoney(sum('paid')),
        cantidad_documentos: entries.length,
        documento_original: internalNumberOf(originalInvoice) || '—',
        motivo: document.reason || '—',
    };
    const { subject, body } = renderDocumentEmail(templates?.[type] || defaultTemplate, values);
    return { docName, filename, defaultSubject: subject, defaultBody: body };
}

export async function prepareDocumentEmail({ renderPdf, onCompose, ...context }) {
    const { company, customer } = context;
    try {
        let templates = company?.emailTemplates || {};
        try {
            const latest = await get('/settings/email-templates');
            templates = latest.emailTemplates ?? templates;
        } catch {
            // La sesión puede conservar una versión cargada con el perfil de empresa.
        }
        const message = composeDocumentEmail({ ...context, templates });
        const defaultEmail = customer?.email || '';

        if (!smtpConfigured(company)) {
            await renderPdf('download');
            toast.success('Adjunta el PDF descargado en tu cliente de correo.');
            const { defaultSubject, defaultBody } = message;
            window.location.href = `mailto:${encodeURIComponent(defaultEmail)}?subject=${encodeURIComponent(defaultSubject)}&body=${encodeURIComponent(defaultBody)}`;
            return;
        }

        const progress = toast.loading('Generando documento PDF…');
        try {
            const dataUrl = await renderPdf('dataurl');
            const base64Attachment = typeof dataUrl === 'string' ? dataUrl.split(',')[1] : '';
            if (!base64Attachment) throw new Error('No se pudo generar el PDF para adjuntar.');
            onCompose({ ...message, defaultEmail, base64Attachment });
        } finally {
            toast.dismiss(progress);
        }
    } catch (error) {
        toast.error(error.message || 'No se pudo preparar el correo.');
    }
}
