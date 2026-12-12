import ListTools from '../components/ui/ListTools.jsx';
import { excelNumber, excelText } from '../utils/listExcel.js';
import PageBanner from '../components/ui/PageBanner.jsx';
/**
 * Vista de Facturas y Pedidos - Versión SQL
 * Migrada de Firebase a PostgreSQL API
 */
import { useState, useMemo, useId } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, FileSignature, Inbox, Mail, SlidersHorizontal } from 'lucide-react';
import Card from '../components/ui/Card';
import { badgeClass } from '../components/ui/Badge';
import Button from '../components/ui/Button';
import InvoiceDetailModal from '../components/modals/InvoiceDetailModal';
import { orderStatusClass } from '../utils/invoiceStatus.js';
import EmptyState from '../components/ui/EmptyState.jsx';
import BillingTypeModal from '../components/modals/BillingTypeModal';
import SendEmailModal from '../components/modals/SendEmailModal';
import toast from 'react-hot-toast';
import { generatePDF } from '../utils/pdfGenerator';

import { formatCurrency } from '../utils/formatCurrency';
import api from '../api/client';
import { useApiCrud, useApi } from '../hooks/useApi';
import PageSkeleton from '../components/ui/Skeleton.jsx';
import FilterBar, { DateRangeField, FilterField, SearchField } from '../components/ui/FilterBar.jsx';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';
import { smtpConfigured } from '../utils/smtpConfigured.js';

const ORDER_STATUSES = ['Pendiente', 'En Proceso', 'Listo para Recoger', 'Completado', 'Cancelado', 'Anulado'];

const InvoicesViewSQL = ({ companyProfile, isMasterUser, currentUserProfile }) => {
    const appId = 'zenda-erp';
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const [billingOrder, setBillingOrder] = useState(null);


    const [branchId, setBranchId] = useBranchFilter('invoices');
    // Datos desde API
    const { data: invoicesData, loading: loadingInvoices, error: errorInvoices, refetch: refetchInvoices } = useApiCrud('/invoices', { params: branchId ? { branchId } : undefined });
    const { data: customersData } = useApiCrud('/customers');

    
    // La API devuelve arrays directamente (el hook ya extrae .data de la respuesta)
    const invoices = Array.isArray(invoicesData) ? invoicesData : (invoicesData?.data || []);
    const customers = Array.isArray(customersData) ? customersData : (customersData?.data || []);


    const safeCustomers = customers || [];

    const [showEmailModal, setShowEmailModal] = useState(false);
    const [emailModalData, setEmailModalData] = useState({ docName: '', filename: '', base64Attachment: '', defaultEmail: '' });

    const handleOpenEmailModal = async (docType, docObject) => {
        const client = safeCustomers.find(c => c.id === docObject.customerId) || {};
        const clientEmail = client.email || '';
        
        let docName = '';
        let filename = '';
        let defaultSubject = '';
        let defaultBody = '';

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
        }

        const hasSmtpConfig = smtpConfigured(companyProfile);

        const emitterInfoForPDF = docObject.emitterInfo || (currentUserProfile ? {
            fullName: `${currentUserProfile.firstName} ${currentUserProfile.lastName}`,
            employeeId: currentUserProfile.employeeId,
            cargo: currentUserProfile.cargo
        } : null);

        if (hasSmtpConfig) {
            try {
                toast.loading('Generando documento PDF...', { id: 'pdf-gen' });
                const dataUrl = await generatePDF(
                    docObject,
                    docType,
                    companyProfile,
                    client,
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
                    base64Attachment,
                    defaultEmail: clientEmail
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
                    client,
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

    // Facturar pedido
    const handleFacturar = async (ncfType, customerRnc) => {
        if (!billingOrder) return;
        
        try {
            await api.invoices.bill(billingOrder.id, ncfType, customerRnc);
            refetchInvoices();
            setBillingOrder(null);
        } catch (error) {
            console.error('Error al facturar:', error);
            toast.error(`Error al facturar: ${error.message}`);
        }
    };

    const formatDate = (date) => {
        if (!date) return '-';
        const d = date?.seconds ? new Date(date.seconds * 1000) : new Date(date);
        return d.toLocaleDateString('es-DO');
    };

    const [q, setQ] = useState('');
    const [fromDate, setFromDate] = useState('');
    const [toDate, setToDate] = useState('');
    const [showMoreFilters, setShowMoreFilters] = useState(false);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
    // Todos los filtros viven en la barra: el estado (uno o varios), la facturación y, en "Más filtros", cliente y montos
    const [columnFilters, setColumnFilters] = useState({
        customer: '',
        invoiceStatuses: [],
        orderStatuses: [],
        minTotal: '',
        maxTotal: '',
    });
    const filtersId = useId();

    const safeInvoices = invoices || [];

    const uniqueCustomers = useMemo(() => {
        const set = new Set();
        safeInvoices.forEach(inv => { if (inv.customerName) set.add(inv.customerName); });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [safeInvoices]);

    // Estados conocidos y, por si acaso, cualquier otro que venga en los datos
    const statusOptions = useMemo(() => {
        // sin distinguir mayúsculas, como el filtro anterior: "pendiente" y "Pendiente" son la misma opción
        const byKey = new Map(ORDER_STATUSES.map(s => [s.toLowerCase(), s]));
        safeInvoices.forEach(inv => { if (inv.status && !byKey.has(inv.status.toLowerCase())) byKey.set(inv.status.toLowerCase(), inv.status); });
        return Array.from(byKey.values());
    }, [safeInvoices]);

    const getInvoiceDateValue = (inv) => {
        if (inv.date?.seconds) return inv.date.seconds * 1000;
        if (inv.date) {
            const parsed = new Date(inv.date);
            return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
        }
        return 0;
    };

    const handleHeaderSortClick = (columnKey) => {
        setSortConfig(prev => {
            if (prev.key === columnKey) {
                return { key: columnKey, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
            }
            return { key: columnKey, direction: 'asc' };
        });
    };

    const updateColumnFilter = (key, value) => {
        setColumnFilters(prev => ({ ...prev, [key]: value }));
    };

    const toggleArrayFilterValue = (key, value) => {
        setColumnFilters(prev => {
            const next = prev[key]?.includes(value)
                ? prev[key].filter(v => v !== value)
                : [...prev[key], value];
            return { ...prev, [key]: next };
        });
    };

    const getSortableValue = (invoice, key) => {
        switch (key) {
            case 'orderNumber':
                return invoice.orderNumber || '';
            case 'customer':
                return invoice.customerName || '';
            case 'date':
                return getInvoiceDateValue(invoice);
            case 'total':
                return Number(invoice.total || 0);
            case 'invoiceStatus':
                return invoice.isBilled ? 1 : 0;
            case 'orderStatus':
                return invoice.status || '';
            default:
                return '';
        }
    };

    const filteredInvoices = useMemo(() => {
        let rows = [...safeInvoices];
        if (q.trim()) {
            const t = q.trim().toLowerCase();
            rows = rows.filter(inv => `${inv.orderNumber}`.toLowerCase().includes(t) || (inv.customerName || '').toLowerCase().includes(t));
        }
        if (fromDate) {
            const fromTs = new Date(fromDate).getTime();
            rows = rows.filter(inv => getInvoiceDateValue(inv) >= fromTs);
        }
        if (toDate) {
            const toTs = new Date(toDate).getTime() + 24*60*60*1000 - 1;
            rows = rows.filter(inv => getInvoiceDateValue(inv) <= toTs);
        }
        if (columnFilters.customer) {
            rows = rows.filter(inv => (inv.customerName || '') === columnFilters.customer);
        }
        if (columnFilters.invoiceStatuses.length > 0) {
            rows = rows.filter(inv => {
                const key = inv.isBilled ? 'facturado' : 'sin_facturar';
                return columnFilters.invoiceStatuses.includes(key);
            });
        }
        if (columnFilters.orderStatuses.length > 0) {
            rows = rows.filter(inv => columnFilters.orderStatuses.some(s => s.toLowerCase() === (inv.status || '').toLowerCase()));
        }
        if (columnFilters.minTotal) {
            rows = rows.filter(inv => Number(inv.total || 0) >= Number(columnFilters.minTotal));
        }
        if (columnFilters.maxTotal) {
            rows = rows.filter(inv => Number(inv.total || 0) <= Number(columnFilters.maxTotal));
        }
        rows.sort((a, b) => {
            const aVal = getSortableValue(a, sortConfig.key);
            const bVal = getSortableValue(b, sortConfig.key);

            if (typeof aVal === 'number' && typeof bVal === 'number') {
                return sortConfig.direction === 'asc' ? aVal - bVal : bVal - aVal;
            }

            const aText = `${aVal || ''}`;
            const bText = `${bVal || ''}`;
            const comparison = aText.localeCompare(bText, 'es', { numeric: true, sensitivity: 'base' });
            return sortConfig.direction === 'asc' ? comparison : -comparison;
        });
        return rows;
    }, [safeInvoices, q, fromDate, toDate, columnFilters, sortConfig]);

    if (loadingInvoices) {
        return (
            <PageSkeleton kpis={0} label="Cargando…" />
        );
    }

    const advancedCount = [columnFilters.customer, columnFilters.minTotal, columnFilters.maxTotal].filter(Boolean).length;
    const emailLabel = (inv) => inv.isBilled ? 'Enviar factura por correo' : 'Enviar cotización por correo';

    const sortHeader = (key, label, className = '') => {
        const active = sortConfig.key === key;
        const Icon = !active ? ArrowUpDown : sortConfig.direction === 'asc' ? ArrowUp : ArrowDown;
        return (
            <th scope="col" aria-sort={active ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : 'none'} className={`p-3 ${className}`}>
                <button type="button" onClick={() => handleHeaderSortClick(key)} className={`inline-flex items-center gap-1 rounded uppercase tracking-wide hover:text-ink ${active ? 'text-ink' : ''}`}>
                    {label}
                    <Icon size={13} aria-hidden="true" className={active ? 'text-brand-600 dark:text-brand-400' : 'text-gray-400'} />
                </button>
            </th>
        );
    };

    const chipClass = (pressed) => `h-11 lg:h-8 rounded-full border px-3 text-sm font-medium transition-colors ${pressed
        ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-700 dark:bg-brand-950/40 dark:text-brand-300'
        : 'border-line bg-surface text-ink-soft hover:bg-surface-muted hover:text-ink'}`;

    return (
        <div>
            {!selectedInvoice && (
            <>
            <PageBanner className="mb-6" title="Pedidos y facturas" subtitle="Factura los pedidos, sigue su estado y envía los documentos al cliente."
            >
                <BranchFilter value={branchId} onChange={setBranchId} />
            </PageBanner>
            <FilterBar
                className="mb-4"
                tools={<ListTools view="invoices"
                    filters={{ q, fromDate, toDate, branchId, columnFilters }}
                    onApply={value => {
                        setQ(value.q);
                        setFromDate(value.fromDate);
                        setToDate(value.toDate);
                        setBranchId(value.branchId);
                        setColumnFilters(value.columnFilters);
                        if (value.columnFilters.customer || value.columnFilters.minTotal || value.columnFilters.maxTotal) setShowMoreFilters(true);
                    }}
                    exportDisabled={loadingInvoices || !!errorInvoices}
                    spreadsheet={{
                        sheetName: 'Pedidos y facturas',
                        headers: ['N.º pedido', 'Cliente', 'Fecha', 'Total', 'Facturación', 'Estado'],
                        rows: filteredInvoices,
                        mapRow: inv => [excelText(inv.orderNumber), excelText(inv.customerName), formatDate(inv.date),
                            excelNumber(inv.total), inv.isBilled ? 'Facturado' : 'Sin facturar', excelText(inv.status)],
                    }} />}
                count={filteredInvoices.length}
                total={safeInvoices.length}
                noun="pedidos"
                active={!!(q || fromDate || toDate || branchId) || Object.values(columnFilters).some(v => (Array.isArray(v) ? v.length : v))}
                onClear={() => { setQ(''); setFromDate(''); setToDate(''); setBranchId(''); setColumnFilters(prev => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, Array.isArray(v) ? [] : '']))); }}
            >
                <SearchField value={q} onChange={setQ} placeholder="Número de pedido o cliente" />
                <FilterField label="Facturación" className="w-full sm:w-40">
                    <select
                        value={columnFilters.invoiceStatuses.length === 1 ? columnFilters.invoiceStatuses[0] : ''}
                        onChange={e => updateColumnFilter('invoiceStatuses', e.target.value ? [e.target.value] : [])}
                        className="input-base"
                    >
                        <option value="">Todas</option>
                        <option value="facturado">Facturadas</option>
                        <option value="sin_facturar">Sin facturar</option>
                    </select>
                </FilterField>
                <DateRangeField from={fromDate} to={toDate} onFromChange={setFromDate} onToChange={setToDate} />
                <Button
                    variant="secondary"
                    className="w-full sm:w-auto gap-2"
                    aria-expanded={showMoreFilters}
                    aria-controls={`${filtersId}-more`}
                    onClick={() => setShowMoreFilters(v => !v)}
                >
                    <SlidersHorizontal size={16} aria-hidden="true" /> Más filtros{advancedCount > 0 && ` (${advancedCount})`}
                </Button>
                {showMoreFilters && (
                    <div id={`${filtersId}-more`} className="w-full flex flex-wrap items-end gap-3 rounded-lg bg-surface-muted p-3">
                        <FilterField label="Cliente">
                            <select value={columnFilters.customer} onChange={e => updateColumnFilter('customer', e.target.value)} className="input-base">
                                <option value="">Todos</option>
                                {uniqueCustomers.map(name => (
                                    <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                        </FilterField>
                        <FilterField label="Monto mínimo" className="w-[calc(50%-0.375rem)] sm:w-36">
                            <input type="number" min="0" inputMode="decimal" value={columnFilters.minTotal} onChange={e => updateColumnFilter('minTotal', e.target.value)} className="input-base" />
                        </FilterField>
                        <FilterField label="Monto máximo" className="w-[calc(50%-0.375rem)] sm:w-36">
                            <input type="number" min="0" inputMode="decimal" value={columnFilters.maxTotal} onChange={e => updateColumnFilter('maxTotal', e.target.value)} className="input-base" />
                        </FilterField>
                    </div>
                )}
                <div role="group" aria-labelledby={`${filtersId}-status`} className="min-w-full sm:min-w-[24rem] flex-1">
                    <p id={`${filtersId}-status`} className="mb-1 text-xs font-medium text-ink-muted">Estado del pedido</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" aria-pressed={columnFilters.orderStatuses.length === 0} onClick={() => updateColumnFilter('orderStatuses', [])} className={chipClass(columnFilters.orderStatuses.length === 0)}>Todos</button>
                        {statusOptions.map(status => (
                            <button key={status} type="button" aria-pressed={columnFilters.orderStatuses.includes(status)} onClick={() => toggleArrayFilterValue('orderStatuses', status)} className={chipClass(columnFilters.orderStatuses.includes(status))}>
                                {status}
                            </button>
                        ))}
                    </div>
                </div>
            </FilterBar>
            </>
            )}
            {!selectedInvoice ? (
            <Card className="overflow-hidden">
                {filteredInvoices.length === 0 ? (
                    <EmptyState
                        icon={Inbox}
                        title={safeInvoices.length === 0 ? 'Aún no hay pedidos' : 'Ningún pedido coincide con los filtros'}
                        description={safeInvoices.length === 0 ? 'Cuando registres pedidos aparecerán aquí.' : 'Prueba con otros filtros o pulsa Limpiar en la barra de filtros.'}
                    />
                ) : (
                <>
                {/* Escritorio: tabla */}
                <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left min-w-[900px]">
                        <thead>
                            <tr className="border-b border-line bg-gray-50/60 text-xs font-semibold text-ink-muted">
                                {sortHeader('orderNumber', 'N.º pedido')}
                                {sortHeader('customer', 'Cliente')}
                                {sortHeader('date', 'Fecha')}
                                {sortHeader('total', 'Total', 'text-right')}
                                {sortHeader('invoiceStatus', 'Facturación')}
                                {sortHeader('orderStatus', 'Estado')}
                                <th scope="col" className="p-3 text-right uppercase tracking-wide">Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredInvoices.map(inv => (
                                <tr key={inv.id} className="border-b border-line last:border-0 hover:bg-surface-muted transition-colors">
                                    <td className="p-3 font-mono text-sm">{inv.orderNumber}</td>
                                    <td className="p-3 font-medium">{inv.customerName}</td>
                                    <td className="p-3 text-ink-soft tabular-nums">{formatDate(inv.date)}</td>
                                    <td className="p-3 text-right font-semibold tabular-nums">{formatCurrency(inv.total, companyProfile?.currency)}</td>
                                    <td className="p-3">
                                        <span className={badgeClass(inv.isBilled ? 'success' : 'neutral')}>
                                            {inv.isBilled ? 'Facturado' : 'Sin facturar'}
                                        </span>
                                    </td>
                                    <td className="p-3">
                                        <span className={orderStatusClass(inv.status)}>
                                            {inv.status}
                                        </span>
                                    </td>
                                    {/* Facturar va primero para que Enviar y Abrir queden siempre alineados */}
                                    <td className="p-3"><div className="flex gap-2 justify-end">
                                        {!inv.isBilled && (
                                            <Button size="sm" className="gap-1.5" onClick={() => setBillingOrder(inv)}><FileSignature size={14} aria-hidden="true" /> Facturar</Button>
                                        )}
                                        <Button variant="secondary" size="sm" className="gap-1.5" aria-label={emailLabel(inv)} title={emailLabel(inv)} onClick={() => handleOpenEmailModal(inv.isBilled ? 'invoice' : 'quote', inv)}>
                                            <Mail size={14} aria-hidden="true" /> Enviar
                                        </Button>
                                        <Button variant="secondary" size="sm" aria-label={`Abrir pedido ${inv.orderNumber}`} onClick={() => setSelectedInvoice(inv)}>Abrir</Button>
                                    </div></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Móvil: tarjetas */}
                <ul className="lg:hidden divide-y divide-line">
                    {filteredInvoices.map(inv => (
                        <li key={inv.id} className="p-4">
                            <button type="button" onClick={() => setSelectedInvoice(inv)} className="-m-1 flex w-[calc(100%+0.5rem)] items-start justify-between gap-3 rounded-lg p-1 text-left">
                                <span className="flex min-w-0 flex-col">
                                    <span className="sr-only">Abrir pedido </span>
                                    <span className="text-xs font-mono text-ink-muted">#{inv.orderNumber}</span>
                                    <span className="truncate font-semibold text-ink">{inv.customerName || 'Cliente General'}</span>
                                    <span className="text-xs text-ink-muted tabular-nums">{formatDate(inv.date)}</span>
                                </span>
                                <span className="flex shrink-0 items-center gap-1">
                                    <span className="font-bold tabular-nums text-ink">{formatCurrency(inv.total, companyProfile?.currency)}</span>
                                    <ChevronRight size={18} aria-hidden="true" className="text-gray-400" />
                                </span>
                            </button>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <span className={orderStatusClass(inv.status)}>{inv.status}</span>
                                <span className={badgeClass(inv.isBilled ? 'success' : 'neutral')}>
                                    {inv.isBilled ? 'Facturado' : 'Sin facturar'}
                                </span>
                            </div>
                            <div className="mt-3 flex gap-2">
                                {!inv.isBilled && (
                                    <Button className="h-11 flex-1 gap-1.5" onClick={() => setBillingOrder(inv)}><FileSignature size={16} aria-hidden="true" /> Facturar</Button>
                                )}
                                <Button variant="secondary" className="h-11 flex-1 gap-1.5" aria-label={emailLabel(inv)} onClick={() => handleOpenEmailModal(inv.isBilled ? 'invoice' : 'quote', inv)}>
                                    <Mail size={16} aria-hidden="true" /> Enviar
                                </Button>
                            </div>
                        </li>
                    ))}
                </ul>
                </>
                )}
            </Card>
            ) : (
                <InvoiceDetailModal
                    invoice={selectedInvoice}
                    companyProfile={companyProfile}
                    customers={customers}
                    onClose={() => { setSelectedInvoice(null); refetchInvoices(); }}
                    onRefresh={refetchInvoices}
                    isMasterUser={isMasterUser}
                    currentUserProfile={currentUserProfile}
                    fullPage
                />
            )}
            {billingOrder && (
                <BillingTypeModal
                    onClose={() => setBillingOrder(null)}
                    onConfirm={handleFacturar}
                    customer={safeCustomers.find(c => c.id === billingOrder.customerId)}
                    companyProfile={companyProfile}
                    exempt={!!billingOrder.exemptionNumber}
                />
            )}
            {showEmailModal && (
                <SendEmailModal
                    isOpen={showEmailModal}
                    onClose={() => setShowEmailModal(false)}
                    docName={emailModalData.docName}
                    filename={emailModalData.filename}
                    base64Attachment={emailModalData.base64Attachment}
                    defaultEmail={emailModalData.defaultEmail}
                    companyProfile={companyProfile}
                />
            )}
        </div>
    );
};

export default InvoicesViewSQL;
