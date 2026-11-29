import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, ArrowLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { stockTransfers, warehouses as warehousesApi, products as productsApi } from '../api/client.js';
import { confirmDialog } from '../utils/confirmDialog.jsx';
import { useLatestRequest } from '../hooks/useApi.js';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Card from '../components/ui/Card.jsx';
import Input from '../components/ui/Input.jsx';
import Select from '../components/ui/Select.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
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
        <form onSubmit={submit} className="space-y-4 max-w-3xl mx-auto p-4">
            <button type="button" className="inline-flex items-center gap-1 text-sm text-ink-muted" onClick={onCancel}><ArrowLeft size={16} /> Transferencias</button>
            <h2 className="text-xl font-semibold text-ink">Nueva transferencia</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select aria-label="Origen" value={from} onChange={(e) => setFrom(e.target.value)}>
                    <option value="">Origen…</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
                <Select aria-label="Destino" value={to} onChange={(e) => setTo(e.target.value)}>
                    <option value="">Destino…</option>
                    {destinations.map((w) => <option key={w.id} value={w.id}>{w.branchName ? `${w.name} (${w.branchName})` : w.name}</option>)}
                </Select>
            </div>
            <Input aria-label="Buscar producto" placeholder="Buscar producto…" value={q} onChange={(e) => setQ(e.target.value)} />
            {matches.map((m) => (
                <button type="button" key={keyOf(m)} className="block w-full text-left text-sm px-2 py-2 rounded hover:bg-surface-muted" onClick={() => add(m)}>{m.name}</button>
            ))}
            <ul>
                {lines.map((l) => (
                    <li key={keyOf(l)} className="flex items-center justify-between gap-3 py-2 border-b border-line">
                        <span className="text-ink break-words min-w-0">{l.name}</span>
                        <span className="flex items-center gap-2 shrink-0">
                            <input aria-label={`Cantidad de ${l.name}`} type="number" inputMode="decimal" min="0" step={l.allowFractions ? 'any' : '1'}
                                className="input-base w-24 text-right" value={l.quantity} onChange={(e) => setQty(keyOf(l), e.target.value)} />
                            <Button type="button" size="sm" variant="secondary" aria-label={`Quitar ${l.name}`} onClick={() => setLines((s) => s.filter((x) => keyOf(x) !== keyOf(l)))}>×</Button>
                        </span>
                    </li>
                ))}
            </ul>
            <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={onCancel}>Cancelar</Button>
                <Button type="submit" disabled={busy}>Guardar borrador</Button>
            </div>
        </form>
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
        return (
            <div className="space-y-4 max-w-3xl mx-auto p-4">
                <button className="inline-flex items-center gap-1 text-sm text-ink-muted" onClick={back}><ArrowLeft size={16} /> Transferencias</button>
                <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-semibold text-ink">Transferencia #{transfer.number}</h2>
                    <Badge variant={tone}>{label}</Badge>
                </div>
                <p className="text-ink">{transfer.fromWarehouseName} → {transfer.toWarehouseName}</p>
                {transfer.status === 'borrador' && (
                    <div className="flex flex-wrap gap-2">
                        <Button onClick={send}>Enviar</Button>
                        {canCancel && <Button variant="danger" onClick={cancel}>Cancelar transferencia</Button>}
                    </div>
                )}
                {transfer.status === 'enviada' && <Button onClick={receive}>Recibir</Button>}
                <ul>
                    {transfer.lines.map((l) => (
                        <li key={l.id} className="flex justify-between gap-3 py-2 border-b border-line">
                            <span className="text-ink break-words">{l.name}</span>
                            <span className="text-ink-muted shrink-0">{l.quantity} {l.unit}</span>
                        </li>
                    ))}
                </ul>
            </div>
        );
    }

    return (
        <div className="space-y-4 max-w-3xl mx-auto p-4">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold text-ink flex items-center gap-2"><ArrowLeftRight size={20} /> Transferencias</h2>
                <BranchFilter value={branchId} onChange={setBranchId} />
                <Button onClick={() => setCreating(true)}><Plus size={16} className="mr-1" /> Nueva transferencia</Button>
            </div>
            {loading ? <Spinner /> : !list.length ? <EmptyState title="Sin transferencias" description="Mueve existencia de un almacén a otro." /> : (
                <ul className="space-y-2">
                    {list.map((t) => {
                        const [label, tone] = STATUS[t.status] || [t.status, 'neutral'];
                        return (
                            <li key={t.id}>
                                <Card className="p-3 flex items-center justify-between gap-2 cursor-pointer" role="button" tabIndex={0} onClick={() => open(t.id)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(t.id); } }}>
                                    <div className="min-w-0">
                                        <p className="font-medium text-ink">#{t.number}</p>
                                        <p className="text-sm text-ink break-words">{t.fromWarehouseName} → {t.toWarehouseName}</p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <Badge variant={tone}>{label}</Badge>
                                        <p className="text-xs text-ink-muted mt-1">{day(t.createdAt)}</p>
                                    </div>
                                </Card>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

export default StockTransfersView;
