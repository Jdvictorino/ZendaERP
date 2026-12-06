import React, { useState, useMemo, useId } from 'react';
import { FileText, Download, FileSignature, XCircle, Trash2, Edit, Save, X, Printer, ArrowLeft, Mail, Wallet, FileMinus, FilePlus, MessageCircle } from 'lucide-react';
import { getCouponByCode, validateCoupon, applyCouponToCart, couponCart, redeemCouponTransaction } from '../../utils/offers.js';
import toast from 'react-hot-toast';
import { formatCurrency } from '../../utils/formatCurrency.js';
import { generatePDF } from '../../utils/pdfGenerator.js';
import { docLine, docTotals, qtyText, lateNoteInfo } from '../../utils/docLines.js';
import { generateThermalReceiptHTML } from '../../utils/escposGenerator.js';
import { withEcfPrintData } from '../../utils/ecfPrint.js';
import { printEscPosReceipt } from '../../utils/printer.js';
import api from '../../api/client.js';
import PaymentModal from './PaymentModal.jsx';
import CreditNoteModal from './CreditNoteModal.jsx';
import DebitNoteModal from './DebitNoteModal.jsx';
import ConfirmationModal from './ConfirmationModal.jsx';
import ImageViewerModal from './ImageViewerModal.jsx';
import BillingTypeModal from './BillingTypeModal.jsx';
import SendEmailModal from './SendEmailModal.jsx';
import { playSuccessSound, playErrorSound } from '../../utils/soundPlayer.js';
import Button from '../ui/Button.jsx';
import ActionMenu from '../ui/ActionMenu.jsx';
import { badgeClass } from '../ui/Badge.jsx';
import { openWhatsapp } from '../../utils/openWhatsapp.js';
import { waNumber, waUrl, invoiceWhatsappText } from '../../utils/collectionReminders.js';
import { smtpConfigured } from '../../utils/smtpConfigured.js';

/** Insignia de cada estado del pedido (la usa también el listado). */
export const orderStatusClass = (status) => badgeClass({
    'Pendiente': 'warning',
    'En Proceso': 'info',
    'Listo para Recoger': 'brand',
    'Completado': 'success',
    'Cancelado': 'danger',
    'Anulado': 'neutral'
}[status] || 'neutral');

/** Un documento del pedido con sus propias acciones (ver, descargar, enviar…). */
const DocRow = ({ title, hint, children }) => (
    <li className="py-3 first:pt-0 last:pb-0">
        <p className="text-sm font-medium text-ink">{title}</p>
        {hint && <p className="text-xs text-ink-muted">{hint}</p>}
        <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </li>
);
const DocButton = ({ icon: Icon, children, ...props }) => (
    <Button variant="secondary" size="sm" className="h-11 lg:h-8 gap-1.5" {...props}>
        <Icon size={14} aria-hidden="true" /> {children}
    </Button>
);

const InvoiceDetailModal = ({ invoice, companyProfile, customers, creditNotes, debitNotes, onClose, isMasterUser, currentUserProfile, couponRedemptionPolicy = 'both', onRefresh, fullPage = false }) => {
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [showCreditNoteModal, setShowCreditNoteModal] = useState(false);
    const [showDebitNoteModal, setShowDebitNoteModal] = useState(false);
    const [confirmAction, setConfirmAction] = useState(null);
    const [editingNotes, setEditingNotes] = useState({ itemId: null, text: '' });
    const [viewingImage, setViewingImage] = useState(null);
    const [showBillingModal, setShowBillingModal] = useState(false);
    const [couponCode, setCouponCode] = useState('');
    const [couponLoading, setCouponLoading] = useState(false);
    const [appliedCoupon, setAppliedCoupon] = useState(invoice.appliedCoupon || null);
    const [appliedCouponFull, setAppliedCouponFull] = useState(invoice.appliedCouponFull || null);
    const [perLineDiscounts, setPerLineDiscounts] = useState({});
    const [couponRedemptionPolicyState, setCouponRedemptionPolicyState] = useState(couponRedemptionPolicy);
    const [showEmailModal, setShowEmailModal] = useState(false);
    const [emailModalData, setEmailModalData] = useState({ docName: '', filename: '', base64Attachment: '' });
    const uid = useId();

    const handleOpenEmailModal = async (docType, docObject = invoice) => {
        let docName = '';
        let filename = '';
        let defaultSubject = '';
        let defaultBody = '';

        const clientEmail = customerDetails?.email || '';

        if (docType === 'invoice') {
            const num = docObject.invoiceNumber || docObject.orderNumber || 'N/A';
            docName = `Factura ${num}`;
            filename = `factura-${num}.pdf`;
            defaultSubject = `[Zenda ERP] Factura ${num}`;
            defaultBody = `Estimado cliente,\n\nAdjunto a este correo encontrará su factura correspondiente.\n\nSaludos cordiales,\nEl equipo de Zenda ERP`;
        } else if (docType === 'quote') {
            const num = docObject.orderNumber || 'N/A';
            docName = `Cotización ${num}`;
            filename = `cotizacion-${num}.pdf`;
            defaultSubject = `[Zenda ERP] Cotización ${num}`;
            defaultBody = `Estimado cliente,\n\nAdjunto a este correo encontrará su cotización correspondiente.\n\nSaludos cordiales,\nEl equipo de Zenda ERP`;
        } else if (docType === 'credit-note') {
            const num = docObject.creditNoteNumber || 'N/A';
            docName = `Nota de Crédito ${num}`;
            filename = `nota-credito-${num}.pdf`;
            defaultSubject = `[Zenda ERP] Nota de Crédito ${num}`;
            defaultBody = `Estimado cliente,\n\nAdjunto a este correo encontrará su nota de crédito correspondiente.\n\nSaludos cordiales,\nEl equipo de Zenda ERP`;
        } else if (docType === 'debit-note') {
            const num = docObject.debitNoteNumber || 'N/A';
            docName = `Nota de Débito ${num}`;
            filename = `nota-debito-${num}.pdf`;
            defaultSubject = `[Zenda ERP] Nota de Débito ${num}`;
            defaultBody = `Estimado cliente,\n\nAdjunto a este correo encontrará su nota de débito correspondiente.\n\nSaludos cordiales,\nEl equipo de Zenda ERP`;
        }

        const hasSmtpConfig = smtpConfigured(companyProfile);

        if (hasSmtpConfig) {
            try {
                toast.loading('Generando documento PDF...', { id: 'pdf-gen' });
                const dataUrl = await generatePDF(
                    docObject,
                    docType,
                    companyProfile,
                    customerDetails,
                    emitterInfoForPDF,
                    'dataurl'
                );
                toast.dismiss('pdf-gen');

                if (!dataUrl) {
                    toast.error('No se pudo generar el documento PDF.');
                    return;
                }

                const base64Attachment = dataUrl.split(',')[1];
                setEmailModalData({
                    docName,
                    filename,
                    base64Attachment
                });
                setShowEmailModal(true);
            } catch (error) {
                toast.dismiss('pdf-gen');
                console.error('Error al preparar email:', error);
                toast.error('Error al generar el PDF para adjuntar.');
            }
        } else {
            toast.success('Abriendo cliente de correo nativo... ¡Descarga y adjunta el PDF!');
            try {
                generatePDF(
                    docObject,
                    docType,
                    companyProfile,
                    customerDetails,
                    emitterInfoForPDF,
                    'download'
                );
            } catch (err) {
                console.error('Auto-download PDF failed:', err);
            }

            const mailtoUrl = `mailto:${encodeURIComponent(clientEmail)}?subject=${encodeURIComponent(defaultSubject)}&body=${encodeURIComponent(defaultBody)}`;
            window.location.href = mailtoUrl;
        }
    };

    const customerDetails = useMemo(() => (customers || []).find(c => c.id === invoice.customerId), [customers, invoice.customerId]);
    const waPhone = waNumber(customerDetails?.phone);
    // Anular y emitir notas es de gerencia (el servidor también lo exige); el cajero solo factura
    const canManage = isMasterUser || ['admin', 'manager'].includes(currentUserProfile?.role);
    // originalNcf: la nota impresa indica el comprobante que modifica (DGII)
    const withOriginalNcf = (note) => note && { ...note, originalNcf: invoice.ncfNumber };
    const associatedCreditNote = useMemo(() => { const n = withOriginalNcf((creditNotes || []).find(cn => cn.originalInvoiceId === invoice.id)); return n && { ...n, lateNote: lateNoteInfo(n, invoice) }; }, [creditNotes, invoice.id, invoice.ncfNumber]);
    const associatedDebitNote = useMemo(() => withOriginalNcf((debitNotes || []).find(dn => dn.originalInvoiceId === invoice.id)), [debitNotes, invoice.id, invoice.ncfNumber]);

    const emitterInfoForPDF = invoice.emitterInfo || (currentUserProfile ? {
        fullName: `${currentUserProfile.firstName} ${currentUserProfile.lastName}`,
        employeeId: currentUserProfile.employeeId,
        cargo: currentUserProfile.cargo
    } : null);

    const updateStatus = async (newStatus) => {
        const promise = api.patch(`/invoices/${invoice.id}/status`, { status: newStatus });
        await toast.promise(promise, {
            loading: 'Actualizando estado...',
            success: () => { playSuccessSound(); onRefresh?.(); return '¡Estado actualizado!'; },
            error: () => { playErrorSound(); return 'No se pudo actualizar el estado.'; }
        });
        onClose();
    };

    const handleFacturar = async (billingType, rnc) => {
        setShowBillingModal(false);
        const promise = api.invoices.bill(invoice.id, billingType, rnc).then(async (updatedInvoice) => {
            const updatedOrderData = { ...invoice, ...updatedInvoice };
            
            const printMode = companyProfile?.cash?.printing?.mode;
            if (printMode === 'escpos') {
                const htmlString = generateThermalReceiptHTML(await withEcfPrintData(updatedOrderData), 'invoice', companyProfile, customerDetails, updatedOrderData.emitterInfo);
                const printerName = companyProfile?.cash?.printing?.printerName || '';
                const success = await printEscPosReceipt(htmlString, printerName);
                if (!success) toast.error('Facturado, pero la impresión térmica falló.');
            } else {
                generatePDF(updatedOrderData, 'invoice', companyProfile, customerDetails, updatedOrderData.emitterInfo, 'download');
            }
            // If there is an applied coupon, attempt to redeem it now (billing time)
            try {
                const couponId = invoice.appliedCoupon?.id || appliedCoupon?.id;
                const userIdentifier = currentUserProfile?.id || null;
                // Respect policy: only redeem on billing if policy allows
                if ((couponRedemptionPolicyState === 'onBilling' || couponRedemptionPolicyState === 'both') && couponId && userIdentifier) {
                    await redeemCouponTransaction(couponId, userIdentifier, userIdentifier);
                }
            } catch (err) {
                console.error('Error redimiendo cupón al facturar:', err);
                toast.error('No se pudo registrar el uso del cupón al facturar.');
            }
            onRefresh?.();
        });
        await toast.promise(promise, {
            loading: 'Facturando...',
            success: () => { playSuccessSound(); return '¡Pedido facturado con éxito!'; },
            error: () => { playErrorSound(); return 'No se pudo facturar el pedido.'; }
        });
        onClose();
    };

    const handleSaveNotes = async () => {
        const newItems = invoice.items.map(item => {
            const itemId = item.id || item.cartId;
            return itemId === editingNotes.itemId
                ? { ...item, customizationNotes: editingNotes.text }
                : item;
        });
        const promise = api.invoices.update(invoice.id, { items: newItems });
        await toast.promise(promise, {
            loading: 'Guardando notas...',
            success: () => { playSuccessSound(); onRefresh?.(); return '¡Notas actualizadas!'; },
            error: () => { playErrorSound(); return 'No se pudieron guardar las notas.'; }
        });
        invoice.items = newItems;
        setEditingNotes({ itemId: null, text: '' });
    };

    const handleActionConfirm = async () => {
        if (!confirmAction) return;
        const { action, payload: order } = confirmAction;
        let promise;
        if (action === 'cancel') {
            promise = api.invoices.cancel(order.id, 'Cancelado por usuario');
        } else if (action === 'forceDelete') {
            promise = api.invoices.delete(order.id);
        }
        if (promise) {
            await toast.promise(promise, {
                loading: 'Procesando...',
                success: () => { playSuccessSound(); onRefresh?.(); return '¡Acción completada con éxito!'; },
                error: (err) => { playErrorSound(); return err?.message || 'No se pudo completar la acción.'; }
            });
            onClose();
        }
        setConfirmAction(null);
    };

    const handleApplyCoupon = async () => {
        if (!couponCode || !couponCode.trim()) return toast.error('Introduce el código del cupón');
        setCouponLoading(true);
        try {
            const userIdentifier = currentUserProfile?.id || null;
            const coupon = await getCouponByCode(couponCode.trim(), userIdentifier);
            if (!coupon) return toast.error('Cupón no encontrado');
            const cart = couponCart(invoice);
            const valid = await validateCoupon(coupon, { cart, userId: userIdentifier, ownerId: userIdentifier });
            if (!valid.valid) return toast.error(valid.reason || 'Cupón no válido');
            const res = applyCouponToCart(coupon, cart);
            // compute per-line discounts (map by cartId)
            const discounts = {};
            if (res.applicableAmount > 0) {
                const totalDiscount = res.discount || 0;
                if (coupon.type === 'percentage') {
                    // percentage per applicable line
                    cart.forEach((it) => {
                        const lineAmount = Number(it.price || 0) * Number(it.quantity || 1);
                        if (res.appliedTo.includes(it.productId)) {
                            const lineDiscount = +(lineAmount * (Number(coupon.value || 0) / 100));
                            discounts[it.cartId] = lineDiscount;
                        } else {
                            discounts[it.cartId] = 0;
                        }
                    });
                } else {
                    // fixed: distribute proportionally among applicable items
                    cart.forEach((it) => {
                        const lineAmount = Number(it.price || 0) * Number(it.quantity || 1);
                        if (res.appliedTo.includes(it.productId)) {
                            const prop = lineAmount / res.applicableAmount || 0;
                            discounts[it.cartId] = +(prop * totalDiscount);
                        } else {
                            discounts[it.cartId] = 0;
                        }
                    });
                    // ensure rounding does not exceed totalDiscount
                    const sumAssigned = Object.values(discounts).reduce((a,b) => a + (Number(b)||0), 0);
                    const diff = +(totalDiscount - sumAssigned);
                    if (Math.abs(diff) >= 0.01) {
                        // adjust first applicable item
                        for (const it of cart) {
                            if (res.appliedTo.includes(it.productId)) {
                                discounts[it.cartId] = +(Number(discounts[it.cartId] || 0) + diff);
                                break;
                            }
                        }
                    }
                }
            }
            const promise = api.invoices.update(invoice.id, { discountAmount: res.discount, total: res.newTotal, appliedCoupon: { id: coupon.id, code: coupon.code } });
            await toast.promise(promise, { loading: 'Aplicando cupón...', success: 'Cupón aplicado', error: 'No se pudo aplicar el cupón' });
            // update local view
            invoice.discountAmount = res.discount;
            invoice.total = res.newTotal;
            setAppliedCoupon({ id: coupon.id, code: coupon.code });
            setAppliedCouponFull(coupon);
            setPerLineDiscounts(discounts);
            onRefresh?.();
        } catch (err) {
            console.error(err);
            toast.error('Error al aplicar el cupón');
        } finally {
            setCouponLoading(false);
        }
    };

    const handleRemoveCoupon = async () => {
        try {
            const promise = api.invoices.update(invoice.id, { discountAmount: 0, total: invoice.subtotal, appliedCoupon: null });
            await toast.promise(promise, { loading: 'Removiendo cupón...', success: 'Cupón removido', error: 'No se pudo remover el cupón' });
            invoice.discountAmount = 0;
            invoice.total = invoice.subtotal;
            setAppliedCoupon(null);
            setAppliedCouponFull(null);
            setPerLineDiscounts({});
            onRefresh?.();
        } catch (err) {
            console.error(err);
            toast.error('Error al remover el cupón');
        }
    };

    const handlePaymentSuccess = async () => {
        // After successful payment, redeem coupon if applied
        try {
            const userIdentifier = currentUserProfile?.id || null;
            // Respect policy: only redeem on payment if policy allows
            if (couponRedemptionPolicyState === 'onPayment' || couponRedemptionPolicyState === 'both') {
                if (invoice.appliedCoupon?.id) {
                    await redeemCouponTransaction(invoice.appliedCoupon.id, userIdentifier, userIdentifier);
                } else if (appliedCoupon?.id) {
                    await redeemCouponTransaction(appliedCoupon.id, userIdentifier, userIdentifier);
                }
            }
        } catch (err) {
            console.error('Error redimiendo cupón:', err);
            // Do not block payment success, just notify
            toast.error('No se pudo registrar el uso del cupón.');
        }
        onRefresh?.();
        onClose();
    };
    const handleCreditNoteSuccess = () => { setShowCreditNoteModal(false); onClose(); };
    const handleDebitNoteSuccess = () => { setShowDebitNoteModal(false); onClose(); };

    const currency = companyProfile?.currency;
    // Una sola acción principal según el estado: facturar, o cobrar si ya está facturado
    const primaryAction = !invoice.isBilled
        ? <Button onClick={() => setShowBillingModal(true)} className="h-11 lg:h-10 gap-2 flex-1 sm:flex-none"><FileSignature size={16} aria-hidden="true"/> Facturar pedido</Button>
        : invoice.paymentStatus !== 'Pagado' && <Button onClick={() => setShowPaymentModal(true)} className="h-11 lg:h-10 gap-2 flex-1 sm:flex-none"><Wallet size={16} aria-hidden="true"/> Registrar pago</Button>;
    // Anular y emitir notas es de gerencia; se pueden emitir varias notas de crédito (devoluciones parciales) hasta cubrir el total
    const canIssueNotes = invoice.isBilled && canManage && !['Anulado', 'Cancelado'].includes(invoice.status);
    const moreActions = [
        canIssueNotes && { label: 'Emitir nota de crédito', icon: FileMinus, onClick: () => setShowCreditNoteModal(true) },
        canIssueNotes && { label: 'Emitir nota de débito', icon: FilePlus, onClick: () => setShowDebitNoteModal(true) },
        !invoice.isBilled && canManage && { label: 'Cancelar pedido', icon: XCircle, danger: true, onClick: () => setConfirmAction({ action: 'cancel', payload: invoice }) },
        isMasterUser && { label: 'Eliminar pedido', icon: Trash2, danger: true, onClick: () => setConfirmAction({ action: 'forceDelete', payload: invoice }) },
    ];
    const printThermal = async () => {
        const htmlString = generateThermalReceiptHTML(await withEcfPrintData(invoice), 'invoice', companyProfile, customerDetails, emitterInfoForPDF);
        const printerName = companyProfile?.cash?.printing?.printerName || '';
        const ok = await printEscPosReceipt(htmlString, printerName);
        if(!ok) toast.error('Impresión térmica fallida. Configura el nombre correcto en Perfil.');
    };
    const sendWhatsapp = async () => { if (!(await openWhatsapp(waUrl(waPhone, invoiceWhatsappText(invoice, customerDetails, companyProfile))))) toast.error('No se pudo abrir WhatsApp'); };

    return (
        <>
            <div className={fullPage ? 'w-full' : 'fixed inset-0 modal-backdrop flex items-center justify-center z-50 p-4'}>
                <div className={fullPage ? 'w-full' : 'modal-panel p-6 md:p-8 w-full max-w-5xl max-h-[90vh] overflow-y-auto'}>
                    {/* Encabezado: número, estados, total y acciones */}
                    <header className="mb-6 flex flex-col gap-4 border-b border-line pb-6">
                        <div className="flex items-center justify-between gap-3">
                            {fullPage ? (
                                <button type="button" onClick={onClose} aria-label="Volver a pedidos y facturas" className="-ml-2 inline-flex h-11 lg:h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-ink-muted hover:bg-surface-muted hover:text-ink">
                                    <ArrowLeft size={16} aria-hidden="true" /> Pedidos y facturas
                                </button>
                            ) : <span />}
                            {!fullPage && <button onClick={onClose} aria-label="Cerrar" className="modal-close"><X size={18} /></button>}
                        </div>
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                    <h2 className="page-title">Pedido {invoice.orderNumber}</h2>
                                    <span className={badgeClass(invoice.isBilled ? 'success' : 'neutral')}>{invoice.isBilled ? 'Facturado' : 'Sin facturar'}</span>
                                    {invoice.status && <span className={orderStatusClass(invoice.status)}>{invoice.status}</span>}
                                    {invoice.paymentStatus && <span className={badgeClass(invoice.paymentStatus === 'Pagado' ? 'success' : /parcial/i.test(invoice.paymentStatus) ? 'info' : 'warning')}>Pago: {invoice.paymentStatus}</span>}
                                </div>
                                <p className="mt-1.5 text-sm text-ink-muted">
                                    {invoice.isBilled && <>Factura <span className="font-semibold text-success-700 dark:text-success-400">{invoice.invoiceNumber}</span> · </>}
                                    Cliente <span className="font-medium text-ink">{invoice.customerName}</span>
                                </p>
                            </div>
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between lg:flex-col lg:items-end">
                                <div className="lg:text-right">
                                    <p className="text-xs font-medium text-ink-muted">Total</p>
                                    <p className="text-2xl font-bold tabular-nums text-ink">{formatCurrency(invoice.total, currency)}</p>
                                </div>
                                <div className="flex gap-2">
                                    {primaryAction}
                                    <ActionMenu items={moreActions} />
                                </div>
                            </div>
                        </div>
                    </header>

                    <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
                        {/* En móvil va primero: estado y documentos quedan a mano */}
                        <div className="flex flex-col gap-6 lg:col-start-3 lg:row-start-1">
                            <section aria-labelledby={`${uid}-estado`} className="card p-5">
                                <h3 id={`${uid}-estado`} className="text-sm font-semibold text-ink">Estado y pago</h3>
                                <label htmlFor={`${uid}-status`} className="mt-4 mb-1 block text-xs font-medium text-ink-muted">Estado del pedido</label>
                                <select id={`${uid}-status`} defaultValue={invoice.status} onChange={(e) => updateStatus(e.target.value)} className="input-base h-11 lg:h-10" disabled={!invoice.isBilled}>
                                    <option>Pendiente</option>
                                    <option>En Proceso</option>
                                    <option>Listo para Recoger</option>
                                    <option>Completado</option>
                                </select>
                                {!invoice.isBilled && <p className="text-xs text-ink-muted mt-1">Debes facturar para cambiar el estado.</p>}
                                <dl className="mt-4 flex items-baseline justify-between gap-3 border-t border-line pt-4 text-sm">
                                    <dt className="text-ink-muted">Pagado</dt>
                                    <dd className="font-semibold tabular-nums text-ink">{formatCurrency(invoice.paidAmount, currency)}</dd>
                                </dl>
                            </section>

                            <section aria-labelledby={`${uid}-docs`} className="card p-5">
                                <h3 id={`${uid}-docs`} className="text-sm font-semibold text-ink">Documentos</h3>
                                <ul className="mt-3 divide-y divide-line">
                                    <DocRow title="Cotización">
                                        <DocButton icon={FileText} aria-label="Ver cotización" onClick={() => generatePDF(invoice, 'quote', companyProfile, customerDetails, emitterInfoForPDF, 'view')}>Ver</DocButton>
                                        <DocButton icon={Mail} aria-label="Enviar cotización por correo" onClick={() => handleOpenEmailModal('quote')}>Correo</DocButton>
                                    </DocRow>
                                    {invoice.isBilled && (
                                        <DocRow title={`Factura ${invoice.invoiceNumber || ''}`} hint="Carta y ticket térmico">
                                            <DocButton icon={FileText} aria-label="Ver factura (carta)" onClick={() => generatePDF(invoice, 'invoice', companyProfile, customerDetails, emitterInfoForPDF, 'view')}>Ver</DocButton>
                                            <DocButton icon={Download} aria-label="Descargar factura (carta)" onClick={() => generatePDF(invoice, 'invoice', companyProfile, customerDetails, emitterInfoForPDF, 'download')}>Descargar</DocButton>
                                            <DocButton icon={Mail} aria-label="Enviar factura por correo" onClick={() => handleOpenEmailModal('invoice')}>Correo</DocButton>
                                            <DocButton icon={MessageCircle} aria-label="Enviar por WhatsApp" disabled={!waPhone} title={waPhone ? undefined : 'Sin teléfono válido'} onClick={sendWhatsapp}>WhatsApp</DocButton>
                                            <DocButton icon={Printer} aria-label="Imprimir ticket térmico" onClick={printThermal}>Ticket</DocButton>
                                        </DocRow>
                                    )}
                                    {associatedCreditNote && (
                                        <DocRow title={`Nota de crédito ${associatedCreditNote.creditNoteNumber || ''}`}>
                                            <DocButton icon={FileText} aria-label="Ver nota de crédito" onClick={() => generatePDF(associatedCreditNote, 'credit-note', companyProfile, customerDetails, emitterInfoForPDF, 'view')}>Ver</DocButton>
                                            <DocButton icon={Mail} aria-label="Enviar nota de crédito por correo" onClick={() => handleOpenEmailModal('credit-note', associatedCreditNote)}>Correo</DocButton>
                                        </DocRow>
                                    )}
                                    {associatedDebitNote && (
                                        <DocRow title={`Nota de débito ${associatedDebitNote.debitNoteNumber || ''}`}>
                                            <DocButton icon={FileText} aria-label="Ver nota de débito" onClick={() => generatePDF(associatedDebitNote, 'debit-note', companyProfile, customerDetails, emitterInfoForPDF, 'view')}>Ver</DocButton>
                                            <DocButton icon={Mail} aria-label="Enviar nota de débito por correo" onClick={() => handleOpenEmailModal('debit-note', associatedDebitNote)}>Correo</DocButton>
                                        </DocRow>
                                    )}
                                </ul>
                            </section>
                        </div>

                        <section aria-labelledby={`${uid}-items`} className="card overflow-hidden lg:col-span-2 lg:col-start-1 lg:row-start-1">
                            <h3 id={`${uid}-items`} className="border-b border-line px-5 py-4 text-sm font-semibold text-ink">
                                Artículos <span className="font-normal text-ink-muted">({(invoice.items || []).length})</span>
                            </h3>
                            <ul className="divide-y divide-line">
                                {(invoice.items || []).map((item, index) => {
                                    const itemKey = item.id || item.cartId || `item-${index}`;
                                    const lineDiscount = Number(perLineDiscounts[itemKey] || 0);
                                    const isDiscounted = lineDiscount > 0;
                                    const lineAmount = docLine(item, invoice.pricesIncludeTax).amount;
                                    return (
                                    <li key={itemKey} className={`px-5 py-4 ${isDiscounted ? 'bg-warning-50/70 dark:bg-warning-950/20' : ''}`}>
                                        <div className="flex items-start justify-between gap-4">
                                            <p className="font-semibold text-ink">{item.productName} <span className="font-normal text-ink-muted">({/^[\d.,]+$/.test(qtyText(item)) ? `${qtyText(item)}x` : qtyText(item)})</span></p>
                                            <div className="shrink-0 text-right tabular-nums">
                                                {isDiscounted && <p className="text-xs text-ink-muted line-through">{formatCurrency(lineAmount, currency)}</p>}
                                                <p className="font-semibold text-ink">{formatCurrency(lineAmount - lineDiscount, currency)}</p>
                                            </div>
                                        </div>
                                        {isDiscounted && (
                                            <p className="mt-1 text-xs font-medium text-warning-800 dark:text-warning-300">
                                                Descuento del cupón en este artículo: −{formatCurrency(lineDiscount, currency)}
                                            </p>
                                        )}

                                        {editingNotes.itemId === itemKey ? (
                                            <div className="mt-3">
                                                <textarea aria-label={`Notas de ${item.productName}`} value={editingNotes.text} onChange={(e) => setEditingNotes({ ...editingNotes, text: e.target.value })} className="input-base text-sm" rows="3" />
                                                <div className="flex gap-2 mt-2">
                                                    <Button size="sm" className="h-11 lg:h-8 gap-1" onClick={handleSaveNotes}><Save size={14} aria-hidden="true"/> Guardar</Button>
                                                    <Button size="sm" variant="secondary" className="h-11 lg:h-8 gap-1" onClick={() => setEditingNotes({ itemId: null, text: '' })}><X size={14} aria-hidden="true"/> Cancelar</Button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="mt-2 flex items-start justify-between gap-3">
                                                <p className="text-sm text-ink-soft whitespace-pre-wrap"><span className="text-ink-muted">Notas: </span>{item.customizationNotes || 'Ninguna'}</p>
                                                <Button variant="ghost" size="sm" className="-mr-2 h-11 lg:h-8 shrink-0 gap-1" aria-label={`Editar notas de ${item.productName}`} onClick={() => setEditingNotes({ itemId: itemKey, text: item.customizationNotes || '' })}>
                                                    <Edit size={14} aria-hidden="true"/> Editar notas
                                                </Button>
                                            </div>
                                        )}

                                        {item.customImageUrls && item.customImageUrls.length > 0 && (
                                            <div className="mt-3">
                                                <p className="text-xs font-medium text-ink-muted">Imágenes de diseño</p>
                                                <div className="flex flex-wrap gap-2 mt-1">
                                                    {item.customImageUrls.map((url, idx) => (
                                                        <button type="button" key={idx} onClick={() => setViewingImage(url)} className="w-16 h-16 border border-line rounded-md p-1 hover:border-brand-500">
                                                            <img src={url} alt={`Diseño ${idx + 1}`} className="w-full h-full object-contain"/>
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </li>
                                    );
                                })}
                            </ul>

                            {/* Cupón y totales */}
                            <div className="flex flex-col gap-6 border-t border-line px-5 py-5 md:flex-row md:items-start md:justify-between">
                                <div className="w-full md:max-w-xs">
                                    <h4 className="text-sm font-semibold text-ink">Cupón de descuento</h4>
                                    {appliedCoupon?.code && <p className="mt-1 text-xs text-ink-muted">Aplicado: <span className="font-medium text-ink">{appliedCoupon.code}</span></p>}
                                    <div className="mt-2 flex gap-2">
                                        <input aria-label="Código del cupón" placeholder="Código del cupón" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} className="input-base h-11 lg:h-10 min-w-0" />
                                        <Button variant="secondary" className="h-11 lg:h-10 shrink-0" onClick={handleApplyCoupon} disabled={couponLoading}>{couponLoading ? 'Aplicando...' : 'Aplicar'}</Button>
                                        {appliedCoupon && <Button variant="secondary" className="h-11 lg:h-10 shrink-0" onClick={handleRemoveCoupon}>Quitar</Button>}
                                    </div>
                                    <label htmlFor={`${uid}-redeem`} className="mt-3 mb-1 block text-xs font-medium text-ink-muted">Registrar el uso del cupón</label>
                                    <select id={`${uid}-redeem`} value={couponRedemptionPolicyState} onChange={(e) => setCouponRedemptionPolicyState(e.target.value)} className="input-base h-11 lg:h-10">
                                        <option value="both">Al facturar y al pagar</option>
                                        <option value="onPayment">Al pagar</option>
                                        <option value="onBilling">Al facturar</option>
                                    </select>
                                </div>
                                <dl className="w-full md:w-72 space-y-1.5 text-sm tabular-nums">
                                    <div className="flex justify-between gap-4"><dt className="text-ink-muted">Subtotal (sin ITBIS)</dt><dd>{formatCurrency(docTotals(invoice)?.subtotal ?? invoice.subtotal, currency)}</dd></div>
                                    {invoice.taxAmount > 0 && <div className="flex justify-between gap-4"><dt className="text-ink-muted">ITBIS</dt><dd>+{formatCurrency(invoice.taxAmount, currency)}</dd></div>}
                                    {invoice.discountAmount > 0 && <div className="flex justify-between gap-4 text-danger-600 dark:text-danger-400"><dt>Descuento</dt><dd>-{formatCurrency(docTotals(invoice)?.discount ?? invoice.discountAmount, currency)}</dd></div>}
                                    <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-line pt-3"><dt className="font-semibold text-ink">Total del pedido</dt><dd className="text-xl font-bold text-brand-600 dark:text-brand-400">{formatCurrency(invoice.total, currency)}</dd></div>
                                </dl>
                            </div>
                        </section>
                    </div>
                </div>
            </div>
            
            {showBillingModal && <BillingTypeModal 
                onClose={() => setShowBillingModal(false)}
                onConfirm={handleFacturar}
                customer={customerDetails}
                companyProfile={companyProfile}
                exempt={!!invoice.exemptionNumber}
            />}

            {viewingImage && <ImageViewerModal imageUrl={viewingImage} onClose={() => setViewingImage(null)} />}
            
            <ConfirmationModal 
                show={!!confirmAction} 
                onClose={() => setConfirmAction(null)} 
                onConfirm={handleActionConfirm}
                title={confirmAction?.action.includes('Delete') ? 'Eliminación Permanente' : 'Confirmar Cancelación'}
                message={`¿Estás seguro? Esta acción es irreversible.`}
            />
            {showPaymentModal && <PaymentModal invoice={invoice} customers={customers} companyProfile={companyProfile} onClose={() => setShowPaymentModal(false)} onSuccess={handlePaymentSuccess} />}
            {showCreditNoteModal && <CreditNoteModal invoice={invoice} onClose={() => setShowCreditNoteModal(false)} onSuccess={handleCreditNoteSuccess} companyProfile={companyProfile} customers={customers} />}
            {showDebitNoteModal && <DebitNoteModal invoice={invoice} onClose={() => setShowDebitNoteModal(false)} onSuccess={handleDebitNoteSuccess} companyProfile={companyProfile} customers={customers} />}
            {showEmailModal && <SendEmailModal 
                 isOpen={showEmailModal} 
                 onClose={() => setShowEmailModal(false)} 
                 defaultEmail={customerDetails?.email || ''} 
                 docName={emailModalData.docName} 
                 filename={emailModalData.filename} 
                 base64Attachment={emailModalData.base64Attachment} 
             />}
        </>
    );
};

export default InvoiceDetailModal;
