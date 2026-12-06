import { badgeClass } from '../components/ui/Badge.jsx';

// El backend anula con 'Anulado' (VOID_STATUSES en routes/invoices.js); 'Cancelado' queda de datos antiguos
export const VOID_INVOICE_STATUSES = ['Anulado', 'Cancelado'];
export const isVoidInvoice = (invoice) => VOID_INVOICE_STATUSES.includes(invoice?.status);

/** Insignia de cada estado del pedido; la usan el listado y el detalle de pedidos. */
export const orderStatusClass = (status) => badgeClass({
    'Pendiente': 'warning',
    'En Proceso': 'info',
    'Listo para Recoger': 'brand',
    'Completado': 'success',
    'Cancelado': 'danger',
    'Anulado': 'neutral'
}[status] || 'neutral');
