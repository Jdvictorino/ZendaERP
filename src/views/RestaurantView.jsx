import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client.js';
import Button from '../components/ui/Button.jsx';
import PageBanner from '../components/ui/PageBanner.jsx';
import Select from '../components/ui/Select.jsx';
import { useApi } from '../hooks/useApi.js';
import useApproval from '../hooks/useApproval.js';
import { canPickWarehouse, useWarehouses } from '../hooks/useWarehouses.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import CustomerDisplayControls, { customerDisplayLines } from '../components/sales/CustomerDisplayControls.jsx';
import { printInSandbox } from '../utils/printer.js';
import { invoiceTotals } from '../utils/tax.js';
import { catalogEntries } from './pos/catalogEntries.js';

const printerKey = 'zenda:kitchen-printer';
const states = { pending: 'Pendiente', preparing: 'En preparación', ready: 'Lista', cancelled: 'Cancelada' };
const nextState = { pending: 'preparing', preparing: 'ready' };
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function storedPrinter() {
    try { return localStorage.getItem(printerKey) || ''; } catch { return ''; }
}

export function kitchenTicketHTML(ticket) {
    const lines = ticket.items.map((line) => '<li><strong>' + escape(line.quantity) + ' × ' + escape(line.productName)
        + '</strong>' + (line.customizationNotes ? '<p>' + escape(line.customizationNotes) + '</p>' : '') + '</li>').join('');
    return '<!doctype html><html lang="es"><meta charset="utf-8"><title>Comanda</title>'
        + '<style>body{font:14px monospace;margin:8px;color:#000}h1{font-size:18px}li{margin:10px 0}p{white-space:pre-wrap;overflow-wrap:anywhere}</style>'
        + '<h1>' + (ticket.status === 'cancelled' ? 'CANCELADA · ' : '') + escape(ticket.tableName) + '</h1><p>Comanda ' + escape(ticket.id.slice(0, 8).toUpperCase()) + '</p><ul>' + lines + '</ul></html>';
}

async function printTicket(ticket, printer, automatic = false) {
    if (!printer && automatic) return;
    try {
        const html = kitchenTicketHTML(ticket);
        const result = printer && window.electronAPI?.printHTML
            ? await window.electronAPI.printHTML(html, { silent: true, deviceName: printer })
            : await printInSandbox(html);
        if (!result || result.success === false) throw new Error('La impresora no aceptó la comanda.');
    } catch (err) { toast.error(err.message || 'No se pudo imprimir la comanda.'); }
}

export function KitchenView() {
    const { data, error, refetch } = useApi('/restaurant/kitchen', { pollingInterval: 10000 });
    const [busy, setBusy] = useState('');
    const [showReady, setShowReady] = useState(false);
    const tickets = (data || []).filter((ticket) => showReady || ticket.status !== 'ready');

    async function advance(ticket) {
        setBusy(ticket.id);
        try {
            await api.patch('/restaurant/kitchen/' + ticket.id, { status: nextState[ticket.status] });
            await refetch();
        } catch (err) { toast.error(err.message); await refetch(); }
        finally { setBusy(''); }
    }

    return (
        <>
            <PageBanner className="mb-4" title="Cocina">
                <label className="flex items-center gap-2"><input type="checkbox" checked={showReady} onChange={(event) => setShowReady(event.target.checked)} /> Mostrar listas</label>
                <Button variant="secondary" onClick={() => refetch()}>Actualizar</Button>
            </PageBanner>
            {error && <p role="alert">{error}</p>}
            {!tickets.length && !error && <p className="text-ink-muted">{data ? 'No hay comandas pendientes.' : 'Cargando comandas…'}</p>}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {tickets.map((ticket) => (
                    <article key={ticket.id} className="card p-4">
                        <h3 className="text-lg font-semibold">{ticket.tableName}</h3>
                        <p className="text-sm text-ink-muted">{ticket.branchName} · {states[ticket.status]}</p>
                        <ul className="my-3 space-y-2">
                            {ticket.items.map((line, index) => (
                                <li key={index}>{line.quantity} × {line.productName}
                                    {line.customizationNotes && <p className="text-sm text-ink-muted">{line.customizationNotes}</p>}
                                </li>
                            ))}
                        </ul>
                        <div className="flex flex-wrap gap-2">
                            {nextState[ticket.status] && <Button size="sm" disabled={!!busy} onClick={() => advance(ticket)}>
                                {ticket.status === 'pending' ? 'Empezar preparación' : 'Marcar lista'}
                            </Button>}
                            <Button size="sm" variant="secondary" onClick={() => printTicket(ticket, storedPrinter())}>Reimprimir</Button>
                        </div>
                    </article>
                ))}
            </div>
        </>
    );
}

export default function RestaurantView({ companyProfile, role, setView }) {
    const { data, error, refetch } = useApi('/restaurant/tables', { pollingInterval: 10000 });
    const { data: products } = useApi('/products');
    const { warehouses, workWarehouseId } = useWarehouses();
    const { withApproval, approvalModal } = useApproval();
    const [tableId, setTableId] = useState('');
    const [newName, setNewName] = useState('');
    const [branchId, setBranchId] = useState('');
    const [itemId, setItemId] = useState('');
    const [quantity, setQuantity] = useState('1');
    const [notes, setNotes] = useState('');
    const [lines, setLines] = useState([]);
    const [busy, setBusy] = useState(false);
    const [warehousePick, setWarehousePick] = useState('');
    const [printers, setPrinters] = useState([]);
    const [printer, setPrinter] = useState(storedPrinter);
    const sendId = useRef(null);
    const canManage = role === 'admin' || role === 'manager';

    useEffect(() => {
        window.electronAPI?.getPrinters?.().then((list) => setPrinters(Array.isArray(list) ? list : [])).catch(() => {});
    }, []);

    const tables = data?.tables || [];
    const table = tables.find((row) => row.id === tableId) || tables[0];
    const tab = table?.tabs[0];
    const catalog = catalogEntries(products);
    const availableWarehouses = warehouses.filter((row) => row.branchId === table?.branchId && row.type !== 'transito');
    const warehouseId = availableWarehouses.find((row) => row.id === warehousePick)?.id
        || availableWarehouses.find((row) => row.id === workWarehouseId)?.id || availableWarehouses[0]?.id;
    const orderLines = tab?.tickets.flatMap((ticket) => ticket.items) || [];
    const { total, taxAmount } = invoiceTotals(orderLines);

    function add() {
        const product = catalog.find((entry) => entry.id === itemId);
        if (!product || !(Number(quantity) > 0)) return;
        const id = crypto.randomUUID();
        setLines([...lines, {
            id, productId: product.productId, variantId: product.variantId || null, packagingId: product.packagingId || null,
            quantity: Number(quantity), notes, label: product.name,
        }]);
        sendId.current = null;
        setQuantity('1');
        setNotes('');
    }

    async function action(fn) {
        if (busy) return;
        setBusy(true);
        try { await fn(); } catch (err) { toast.error(err.message); }
        finally { setBusy(false); }
    }

    async function send() {
        sendId.current ??= crypto.randomUUID();
        const ticket = await api.post('/restaurant/tables/' + table.id + '/tickets', { requestId: sendId.current, tabId: tab?.id, items: lines });
        setLines([]);
        sendId.current = null;
        await refetch();
        toast.success('Comanda enviada a cocina.');
        await printTicket(ticket, printer, true);
    }

    return (
        <>
            <PageBanner className="mb-4" title="Mesas">
                <CustomerDisplayControls currency={companyProfile?.currency} total={total} tax={taxAmount}
                    lines={customerDisplayLines(orderLines.map((line) => ({ ...line, name: line.productName })))} />
                {printers.length > 0 && <Select id="kitchen-printer" label="Impresora de cocina" value={printer} onChange={(event) => {
                    const value = event.target.value;
                    setPrinter(value);
                    try { localStorage.setItem(printerKey, value); } catch { /* configuración de la sesión */ }
                }}>
                    <option value="">Impresión manual</option>
                    {printers.map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>}
            </PageBanner>
            {error && <p role="alert">{error}</p>}
            {canManage && (
                <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(event) => {
                    event.preventDefault();
                    action(async () => {
                        await api.post('/restaurant/tables', { name: newName, branchId: branchId || data?.branches[0]?.id });
                        setNewName('');
                        await refetch();
                    });
                }}>
                    <label>Nombre de mesa<input className="input-base block" value={newName} maxLength={60} required onChange={(event) => setNewName(event.target.value)} /></label>
                    <Select id="new-table-branch" label="Sucursal" value={branchId || data?.branches[0]?.id || ''} onChange={(event) => setBranchId(event.target.value)}>
                        {(data?.branches || []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </Select>
                    <Button type="submit" disabled={busy || !data?.branches.length}>Crear mesa</Button>
                </form>
            )}
            {table ? (
                <div className="grid gap-4 lg:grid-cols-[minmax(11rem,1fr)_minmax(0,3fr)]">
                    <nav aria-label="Mesas" className="flex flex-wrap content-start gap-2">
                        {tables.map((row) => <Button key={row.id} variant={row.id === table.id ? 'primary' : 'secondary'} disabled={busy || lines.length > 0} onClick={() => { setTableId(row.id); sendId.current = null; }}>
                            {row.name} · {row.branch.name}{row.tabs.length ? ' · Ocupada' : ''}
                        </Button>)}
                    </nav>
                    <section className="card space-y-4 p-4">
                        <h3 className="text-lg font-semibold">{table.name}</h3>
                        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); add(); }}>
                            <Select id="restaurant-product" label="Plato o producto" value={itemId} onChange={(event) => setItemId(event.target.value)}>
                                <option value="">Seleccionar</option>
                                {catalog.map((product) => <option key={product.id} value={product.id}>{product.name} · {formatCurrency(product.salePrice, companyProfile?.currency)}</option>)}
                            </Select>
                            <label>Cantidad<input className="input-base block w-24" value={quantity} type="number" min="0.01" step="0.01" onChange={(event) => setQuantity(event.target.value)} /></label>
                            <label>Nota<input className="input-base block" value={notes} maxLength={200} onChange={(event) => setNotes(event.target.value)} /></label>
                            <Button type="submit" variant="secondary" disabled={busy || !itemId}>Añadir</Button>
                        </form>
                        {lines.length > 0 && (
                            <div>
                                <h4 className="font-semibold">Por enviar</h4>
                                {lines.map((line) => <div key={line.id} className="flex items-center justify-between gap-2 py-1">
                                    <span>{line.quantity} × {line.label}{line.notes && ' · ' + line.notes}</span>
                                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setLines(lines.filter((entry) => entry.id !== line.id)); sendId.current = null; }}>Quitar</Button>
                                </div>)}
                                <Button disabled={busy} onClick={() => action(send)}>Enviar a cocina</Button>
                            </div>
                        )}
                        {tab && (
                            <>
                                <h4 className="font-semibold">Comandas de la mesa</h4>
                                {tab.tickets.map((ticket) => <div key={ticket.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2">
                                    <span>{ticket.items.map((line) => line.quantity + ' × ' + line.productName).join(', ')} · {states[ticket.status]}</span>
                                    <Button size="sm" variant="secondary" onClick={() => printTicket({ ...ticket, tableName: table.name }, printer)}>Reimprimir</Button>
                                </div>)}
                                <div className="flex flex-wrap items-end gap-3">
                                    {canPickWarehouse(role) && availableWarehouses.length > 1 && <Select id="dining-warehouse" label="Almacén" value={warehouseId} onChange={(event) => setWarehousePick(event.target.value)}>
                                        {availableWarehouses.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                                    </Select>}
                                    <Button disabled={busy || !!lines.length} onClick={() => action(async () => {
                                        const created = await withApproval('price_override', (token) => api.post('/invoices/restaurant/' + tab.id + '/checkout', { warehouseId },
                                            token ? { headers: { 'X-Approval-Token': token } } : {}));
                                        toast.success('Pedido ' + created.orderNumber + ' listo para facturar y cobrar.');
                                        setView('invoices');
                                    })}>Enviar a caja · {formatCurrency(total, companyProfile?.currency)}</Button>
                                    {canManage && <Button variant="ghost" disabled={busy || !!lines.length} onClick={() => action(async () => {
                                        if (!window.confirm('¿Cancelar la cuenta y retirar sus comandas de cocina?')) return;
                                        const cancelled = await api.post('/restaurant/tabs/' + tab.id + '/cancel', {});
                                        await refetch();
                                        for (const ticket of cancelled) await printTicket(ticket, printer, true);
                                    })}>Cancelar cuenta</Button>}
                                </div>
                            </>
                        )}
                    </section>
                </div>
            ) : !error && <p className="text-ink-muted">{data ? 'No hay mesas creadas.' : 'Cargando mesas…'}</p>}
            {approvalModal}
        </>
    );
}
