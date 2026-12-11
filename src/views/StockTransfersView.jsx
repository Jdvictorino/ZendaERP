import PageBanner, { PageBackButton } from '../components/ui/PageBanner.jsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, ArrowLeft, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { stockTransfers, warehouses as warehousesApi, products as productsApi } from '../api/client.js';
import { confirmDialog } from '../utils/confirmDialog.jsx';
import { useLatestRequest } from '../hooks/useApi.js';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Card, { CardHeader } from '../components/ui/Card.jsx';
import Input from '../components/ui/Input.jsx';
import Select from '../components/ui/Select.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import FilterBar from '../components/ui/FilterBar.jsx';
import { Table, TableHeader, TableRow, TableCell } from '../components/ui/Table.jsx';
import Spinner from '../components/ui/Spinner.jsx';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';

const STATUS = { borrador: ['Borrador', 'neutral'], enviada: ['Enviada', 'info'], recibida: ['Recibida', 'success'], cancelada: ['Cancelada', 'neutral'] };
const errMsg = (e) => e?.message || e?.error || 'No se pudo completar la acción.';
const rows = (r) => (Array.isArray(r) ? r : r?.data || []);
const day = (d) => (d ? new Date(d).toLocaleDateString('es-DO') : '');
const keyOf = (l) => `${l.productId}:${l.variantId || ''}`;

const NewTransfer = ({ onCancel, onCreated }) => {
    const [warehouses, setWarehouses] = useState([]);
    const [destinations, setDestinations] = useState([]);
    const [products, setProducts] = useState([]);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [lines, setLines] = useState([]);
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        warehousesApi.list().then((r) => {
            setWarehouses((r?.warehouses || []).filter((w) => w.isActive));
            // Un usuario de sucursal recibe aparte todos los almacenes que pueden ser destino; quien ve todo, con el nombre
            // de la sucursal si hay más de una
            const branchName = (r?.branches || []).length > 1 ? Object.fromEntries(r.branches.map((b) => [b.id, b.name])) : {};
            setDestinations(r?.allWarehouses || (r?.warehouses || []).filter((w) => w.isActive).map((w) => ({ ...w, branchName: branchName[w.branchId] })));
            setFrom(r?.workWarehouseId || '');
        }).catch((e) => toast.error(errMsg(e)));
        productsApi.list().then((r) => setProducts(rows(r).filter((p) => p.status !== 'inactive' && !p.isKit))).catch((e) => toast.error(errMsg(e)));
    }, []);

    // Un producto con variantes se ofrece una vez por variante: la variante es obligatoria
    const matches = useMemo(() => {
        const t = q.trim().toLowerCase();
        if (!t) return [];
        return products.filter((p) => `${p.name} ${p.code || ''} ${p.barcode || ''}`.toLowerCase().includes(t)).slice(0, 8)
            .flatMap((p) => (p.variants?.length
                ? p.variants.map((v) => ({ productId: p.id, variantId: v.id, name: `${p.name} – ${v.name}`, allowFractions: p.allowFractions }))
                : [{ productId: p.id, variantId: null, name: p.name, allowFractions: p.allowFractions }]));
    }, [q, products]);

    const add = (m) => { setLines((s) => (s.some((l) => keyOf(l) === keyOf(m)) ? s : [...s, { ...m, quantity: '' }])); setQ(''); };
    const setQty = (k, v) => setLines((s) => s.map((l) => (keyOf(l) === k ? { ...l, quantity: v } : l)));

    const submit = async (e) => {
        e.preventDefault();
        if (!from || !to) return toast.error('Elige el origen y el destino.');
        if (from === to) return toast.error('El origen y el destino deben ser distintos.');
        if (!lines.length) return toast.error('Agrega al menos un producto.');
        if (lines.some((l) => !(Number(l.quantity) > 0))) return toast.error('Escribe la cantidad de cada producto.');
        setBusy(true);
        try {
            onCreated(await stockTransfers.create({
                fromWarehouseId: from, toWarehouseId: to,
                lines: lines.map((l) => ({ productId: l.productId, ...(l.variantId ? { variantId: l.variantId } : {}), quantity: Number(l.quantity) }))
            }));
        } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
    };

    return (
        <div className="space-y-6">
            <PageBanner title="Nueva transferencia" subtitle="Elige los almacenes y agrega los productos que vas a mover.">
                <PageBackButton onClick={onCancel} />
            </PageBanner>
            <form onSubmit={submit} className="w-full">
                <Card className="space-y-5 p-4 sm:p-6">
                    <div className="form-columns gap-3">
                        <Select id="transfer-from" label="Origen" aria-label="Origen" value={from} onChange={(e) => setFrom(e.target.value)}>
                            <option value="">Selecciona el origen</option>
                            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </Select>
                        <Select id="transfer-to" label="Destino" aria-label="Destino" value={to} onChange={(e) => setTo(e.target.value)}>
                            <option value="">Selecciona el destino</option>
                            {destinations.map((w) => <option key={w.id} value={w.id}>{w.branchName ? w.name + ' (' + w.branchName + ')' : w.name}</option>)}
                        </Select>
                    </div>
                    <div className="max-w-md">
                        <label htmlFor="transfer-product" className="mb-1 block text-sm font-medium text-ink-soft">Buscar producto</label>
                        <Input id="transfer-product" leftIcon={<Search size={16} aria-hidden="true" />} placeholder="Nombre, código o código de barras" value={q} onChange={(e) => setQ(e.target.value)} />
                        {matches.length > 0 && (
                            <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
                                {matches.map((m) => (
                                    <li key={keyOf(m)}>
                                        <button type="button" className="min-h-11 w-full px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted focus-visible:outline-offset-[-2px]" onClick={() => add(m)}>
                                            {m.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    {lines.length > 0 && (
                        <ul aria-label="Productos agregados" className="divide-y divide-line rounded-lg border border-line">
                            {lines.map((l) => (
                                <li key={keyOf(l)} className="flex flex-wrap items-center justify-between gap-3 p-3">
                                    <span className="min-w-0 break-words text-sm font-medium text-ink">{l.name}</span>
                                    <div className="flex items-center gap-2">
                                        <input aria-label={'Cantidad de ' + l.name} type="number" inputMode="decimal" min="0" step={l.allowFractions ? 'any' : '1'}
                                            className="input-base w-24 text-right" value={l.quantity} onChange={(e) => setQty(keyOf(l), e.target.value)} />
                                        <Button type="button" size="sm" variant="ghost" aria-label={'Quitar ' + l.name}
                                            onClick={() => setLines((s) => s.filter((x) => keyOf(x) !== keyOf(l)))}>
                                            <X size={16} aria-hidden="true" />
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                        <Button type="button" variant="secondary" onClick={onCancel}>Cancelar</Button>
                        <Button type="submit" disabled={busy}>Guardar borrador</Button>
                    </div>
                </Card>
            </form>
        </div>
    );
};

const StockTransfersView = ({ currentUserProfile }) => {
    const role = currentUserProfile?.role || 'viewer';
    const canCancel = role === 'admin' || role === 'manager';
    const [branchId, setBranchId] = useBranchFilter('stock-transfers');
    const [list, setList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [transfer, setTransfer] = useState(null);
    const [creating, setCreating] = useState(false);

    const nextRequest = useLatestRequest();
    const loadList = useCallback(async () => {
        const isLatest = nextRequest();
        try { const r = rows(await stockTransfers.list({ branchId: branchId || undefined })); if (isLatest()) setList(r); }
        catch (e) { if (isLatest()) toast.error(errMsg(e)); } finally { if (isLatest()) setLoading(false); }
    }, [branchId, nextRequest]);
    useEffect(() => { loadList(); }, [loadList]);

    const open = async (id) => {
        try { setTransfer(await stockTransfers.get(id)); } catch (e) { toast.error(errMsg(e)); }
    };
    const back = () => { setTransfer(null); loadList(); };

    // Recarga también tras un error: el estado pudo cambiar en otro equipo
    const act = async (fn, okMsg) => {
        try { await fn(transfer.id); toast.success(okMsg); } catch (e) { toast.error(errMsg(e)); }
        await open(transfer.id);
    };
    const send = async () => {
        if (!(await confirmDialog('La mercancía sale del origen y queda en tránsito hasta que el destino la reciba.', { title: 'Enviar transferencia', confirmText: 'Enviar', danger: false }))) return;
        await act(stockTransfers.send, 'Transferencia enviada.');
    };
    const receive = async () => {
        if (!(await confirmDialog('La mercancía entra a la existencia del destino.', { title: 'Recibir transferencia', confirmText: 'Recibir', danger: false }))) return;
        await act(stockTransfers.receive, 'Transferencia recibida.');
    };
    const cancel = async () => {
        if (!(await confirmDialog('El borrador se cancela y no mueve existencia.', { title: 'Cancelar transferencia', confirmText: 'Cancelar transferencia' }))) return;
        await act(stockTransfers.cancel, 'Transferencia cancelada.');
    };

    if (creating) return <NewTransfer onCancel={() => setCreating(false)} onCreated={(t) => { setCreating(false); loadList(); open(t.id); }} />;

    if (transfer) {
        const [label, tone] = STATUS[transfer.status] || [transfer.status, 'neutral'];
        const isDraft = transfer.status === 'borrador';
        return (
            <div className="space-y-6">
                <PageBanner
                    heading={(
                        <>
                            <Button variant="ghost" size="sm" className="mb-2 gap-1" onClick={back}>
                                <ArrowLeft size={16} aria-hidden="true" /> Transferencias
                            </Button>
                            <div className="flex flex-wrap items-center gap-3">
                                <h2 className="page-title">Transferencia #{transfer.number}</h2>
                                <Badge variant={tone}>{label}</Badge>
                            </div>
                        </>
                    )}
                >
                    <div className="flex flex-wrap gap-2">
                        {isDraft && <Button onClick={send}>Enviar</Button>}
                        {isDraft && canCancel && <Button variant="danger" onClick={cancel}>Cancelar transferencia</Button>}
                        {transfer.status === 'enviada' && <Button onClick={receive}>Recibir</Button>}
                    </div>
                </PageBanner>
                <Card className="overflow-hidden">
                    <CardHeader title="Mercancía" />
                    <dl className="flex flex-wrap gap-x-8 gap-y-3 px-4 py-4 sm:px-6">
                        <div><dt className="text-xs font-semibold text-ink-muted">Origen</dt><dd className="text-sm text-ink">{transfer.fromWarehouseName}</dd></div>
                        <div><dt className="text-xs font-semibold text-ink-muted">Destino</dt><dd className="text-sm text-ink">{transfer.toWarehouseName}</dd></div>
                    </dl>
                    <Table scrollLabel="Productos de la transferencia">
                        <TableHeader>
                            <TableRow hover={false}>
                                <TableCell as="th" scope="col">Producto</TableCell>
                                <TableCell as="th" scope="col" className="text-right">Cantidad</TableCell>
                            </TableRow>
                        </TableHeader>
                        <tbody>
                            {transfer.lines.map((l) => (
                                <TableRow key={l.id}>
                                    <TableCell>{l.name}</TableCell>
                                    <TableCell className="text-right whitespace-nowrap">{l.quantity} {l.unit}</TableCell>
                                </TableRow>
                            ))}
                        </tbody>
                    </Table>
                </Card>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <PageBanner title="Transferencias" subtitle="Consulta y registra movimientos de mercancía entre almacenes."
            >
                <BranchFilter value={branchId} onChange={setBranchId} />
                <Button onClick={() => setCreating(true)} className="w-full gap-2 sm:w-auto">
                    <Plus size={16} aria-hidden="true" /> Nueva transferencia
                </Button>
            </PageBanner>
            <FilterBar count={loading ? undefined : list.length} noun={list.length === 1 ? 'transferencia' : 'transferencias'}
                active={Boolean(branchId)} onClear={() => setBranchId('')} className="page-results" />
            <Card className="overflow-hidden">
                {loading ? <div className="p-6"><Spinner text="Cargando transferencias" /></div> : !list.length ? (
                    <EmptyState icon={ArrowLeftRight} title="Sin transferencias"
                        description={branchId ? 'Esta sucursal todavía no tiene transferencias.' : 'Crea una transferencia para mover mercancía entre almacenes.'} />
                ) : (
                    <Table scrollLabel="Transferencias de mercancía">
                        <TableHeader>
                            <TableRow hover={false}>
                                <TableCell as="th" scope="col">Número</TableCell>
                                <TableCell as="th" scope="col">Origen</TableCell>
                                <TableCell as="th" scope="col">Destino</TableCell>
                                <TableCell as="th" scope="col">Estado</TableCell>
                                <TableCell as="th" scope="col">Fecha</TableCell>
                            </TableRow>
                        </TableHeader>
                        <tbody>
                            {list.map((t) => {
                                const [label, tone] = STATUS[t.status] || [t.status, 'neutral'];
                                return (
                                    <TableRow key={t.id}>
                                        <TableCell className="whitespace-nowrap">
                                            <Button variant="ghost" size="sm" onClick={() => open(t.id)}
                                                className="font-semibold text-brand-700 dark:text-brand-300" aria-label={'Ver transferencia #' + t.number}>
                                                #{t.number}
                                            </Button>
                                        </TableCell>
                                        <TableCell className="min-w-28">{t.fromWarehouseName || '—'}</TableCell>
                                        <TableCell className="min-w-28">{t.toWarehouseName || '—'}</TableCell>
                                        <TableCell><Badge variant={tone}>{label}</Badge></TableCell>
                                        <TableCell className="whitespace-nowrap">{day(t.createdAt) || '—'}</TableCell>
                                    </TableRow>
                                );
                            })}
                        </tbody>
                    </Table>
                )}
            </Card>
        </div>
    );
};

export default StockTransfersView;
