import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, Plus, Printer, ArrowLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { inventoryCounts, products as productsApi, categories as categoriesApi } from '../api/client.js';
import { confirmDialog } from '../utils/confirmDialog.jsx';
import { useLatestRequest } from '../hooks/useApi.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Card from '../components/ui/Card.jsx';
import Input from '../components/ui/Input.jsx';
import Select from '../components/ui/Select.jsx';
import Modal from '../components/ui/Modal.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import Spinner from '../components/ui/Spinner.jsx';
import { useWarehouses } from '../hooks/useWarehouses.js';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';

const STATUS = { abierto: ['Abierto', 'info'], en_revision: ['En revisión', 'warning'], aplicado: ['Aplicado', 'success'], cancelado: ['Cancelado', 'neutral'] };
const errMsg = (e) => e?.message || e?.error || 'No se pudo completar la acción.';
const rows = (r) => (Array.isArray(r) ? r : r?.data || []);
const fmt = (n) => (n > 0 ? `+${n}` : String(n));
const lineLabel = (l) => l.name;

const NewCountModal = ({ onClose, onCreated }) => {
    const [name, setName] = useState('');
    const [type, setType] = useState('todos');
    const [categoryId, setCategoryId] = useState('');
    const [categories, setCategories] = useState([]);
    const [products, setProducts] = useState([]);
    const [picked, setPicked] = useState([]);
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);
    const { warehouses, workWarehouseId } = useWarehouses();
    const [pickedWh, setPickedWh] = useState('');
    const warehouseId = pickedWh || workWarehouseId;

    useEffect(() => {
        categoriesApi.list().then((r) => setCategories(rows(r))).catch(() => {});
        productsApi.list().then((r) => setProducts(rows(r).filter((p) => p.status !== 'inactive' && !p.isKit))).catch(() => {});
    }, []);

    const matches = useMemo(() => {
        const t = q.trim().toLowerCase();
        return t ? products.filter((p) => `${p.name} ${p.code || ''} ${p.barcode || ''}`.toLowerCase().includes(t)).slice(0, 8) : [];
    }, [q, products]);

    const submit = async (e) => {
        e.preventDefault();
        if (type === 'categoria' && !categoryId) return toast.error('Elige una categoría.');
        if (type === 'productos' && !picked.length) return toast.error('Elige al menos un producto.');
        const scope = type === 'categoria' ? { type, categoryId } : type === 'productos' ? { type, productIds: picked.map((p) => p.id) } : { type };
        setBusy(true);
        try {
            onCreated(await inventoryCounts.create({ name: name.trim(), scope, ...(warehouseId ? { warehouseId } : {}) }));
        } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
    };

    return (
        <Modal isOpen onClose={onClose} title="Nuevo conteo">
            <form onSubmit={submit} className="space-y-3">
                <Input aria-label="Nombre del conteo" placeholder="Nombre (ej. Pasillo 1)" value={name} onChange={(e) => setName(e.target.value)} required />
                {warehouses.length > 0 && (
                    <Select aria-label="Almacén" value={warehouseId} onChange={(e) => setPickedWh(e.target.value)}>
                        {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </Select>
                )}
                <Select aria-label="Alcance" value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="todos">Todos los productos</option>
                    <option value="categoria">Una categoría</option>
                    <option value="productos">Productos elegidos</option>
                </Select>
                {type === 'categoria' && (
                    <Select aria-label="Categoría" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">Categoría…</option>
                        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                )}
                {type === 'productos' && (
                    <div className="space-y-2">
                        <Input aria-label="Buscar producto" placeholder="Buscar producto…" value={q} onChange={(e) => setQ(e.target.value)} />
                        {matches.map((p) => (
                            <button type="button" key={p.id} className="block w-full text-left text-sm px-2 py-2 rounded hover:bg-surface-muted"
                                onClick={() => { setPicked((s) => (s.some((x) => x.id === p.id) ? s : [...s, p])); setQ(''); }}>{p.name}</button>
                        ))}
                        <div className="flex flex-wrap gap-1">
                            {picked.map((p) => (
                                <button type="button" key={p.id} aria-label={`Quitar ${p.name}`} onClick={() => setPicked((s) => s.filter((x) => x.id !== p.id))}>
                                    <Badge variant="brand">{p.name} ×</Badge>
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" disabled={busy || !name.trim()}>Crear conteo</Button>
                </div>
            </form>
        </Modal>
    );
};

const PrintSheet = ({ count }) => (
    <div className="hidden print:block text-black">
        <h1 className="text-xl font-bold">Conteo #{count.number} – {count.name}</h1>
        <table className="w-full mt-4 text-sm border-collapse">
            <thead><tr className="text-left border-b border-black"><th>Producto</th><th>Código</th><th>Unidad</th><th className="w-32">Contado</th></tr></thead>
            <tbody>
                {count.lines.map((l) => (
                    <tr key={l.id} className="border-b border-gray-400">
                        <td className="py-2">{lineLabel(l)}</td><td>{l.code || l.barcode || ''}</td><td>{l.unit}</td>
                        <td><span className="inline-block w-24 h-6 border border-black" /></td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const CountLine = ({ line, inputRef, onSave }) => {
    const [draft, setDraft] = useState(line.countedQty == null ? '' : String(line.countedQty));
    const sent = useRef(draft);
    const save = async () => {
        if (draft === sent.current) return;
        const prev = sent.current;
        sent.current = draft;
        // Si falla, se restaura para que el próximo blur/Enter reintente
        if (!(await onSave(line, draft === '' ? null : Number(draft)))) sent.current = prev;
    };
    return (
        <li className="flex items-center justify-between gap-3 py-3 border-b border-line">
            <div className="min-w-0">
                <p className="font-medium text-ink break-words">{lineLabel(line)}</p>
                <p className="text-xs text-ink-muted">{[line.code, line.unit].filter(Boolean).join(' · ')}</p>
            </div>
            <input ref={inputRef} aria-label={`Cantidad de ${line.name}`} type="number" inputMode="decimal" min="0"
                step={line.allowFractions ? 'any' : '1'} className="input-base w-28 h-12 text-lg text-right shrink-0"
                value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
        </li>
    );
};

const OpenCount = ({ count, onSave }) => {
    const [q, setQ] = useState('');
    const refs = useRef({});
    const t = q.trim().toLowerCase();
    const shown = t ? count.lines.filter((l) => `${l.name} ${l.code || ''} ${l.barcode || ''}`.toLowerCase().includes(t)) : count.lines;
    const onSearchKey = (e) => {
        if (e.key !== 'Enter' || !t) return;
        const hit = count.lines.find((l) => l.code?.toLowerCase() === t || l.barcode?.toLowerCase() === t);
        if (hit) { setQ(''); setTimeout(() => refs.current[hit.id]?.focus(), 0); }
    };
    return (
        <>
            <Input aria-label="Buscar en el conteo" placeholder="Buscar por nombre, código o código de barras" value={q}
                onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
            <ul>{shown.map((l) => <CountLine key={l.id} line={l} onSave={onSave} inputRef={(el) => { refs.current[l.id] = el; }} />)}</ul>
            {!shown.length && <p className="text-sm text-ink-muted py-4">Nada coincide con la búsqueda.</p>}
        </>
    );
};

const Review = ({ count, canSee }) => {
    if (count.status === 'en_revision' && !canSee) return <p className="text-ink py-4">En revisión: un gerente o administrador lo aplicará.</p>;
    const counted = count.lines.filter((l) => l.countedQty != null);
    const uncounted = count.uncounted || count.lines.filter((l) => l.countedQty == null);
    // Aplicado no trae "value": se calcula con el costo guardado
    const value = (l) => (l.value != null ? l.value : Number(l.difference || 0) * Number(l.unitCost || 0));
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
                <Card className="p-3"><p className="text-xs text-ink-muted">Faltantes</p><p className="text-lg font-semibold text-danger-700">{formatCurrency(count.shortageValue || 0)}</p></Card>
                <Card className="p-3"><p className="text-xs text-ink-muted">Sobrantes</p><p className="text-lg font-semibold text-success-700">{formatCurrency(count.surplusValue || 0)}</p></Card>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead><tr className="text-left text-ink-muted"><th>Producto</th><th className="text-right">Sistema</th><th className="text-right">Contado</th><th className="text-right">Diferencia</th><th className="text-right">Valor</th></tr></thead>
                    <tbody>
                        {counted.map((l) => (
                            <tr key={l.id} className="border-t border-line">
                                <td className="py-2">{lineLabel(l)}{l.noCost || Number(l.unitCost) === 0 ? <Badge variant="warning" className="ml-2">Sin costo</Badge> : null}</td>
                                <td className="text-right">{l.systemQty}</td><td className="text-right">{l.countedQty}</td>
                                <td className="text-right">{fmt(Number(l.difference))}</td><td className="text-right">{formatCurrency(value(l))}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <section>
                <h3 className="font-semibold text-ink">Sin contar</h3>
                {uncounted.length ? <ul className="text-sm list-disc pl-5">{uncounted.map((l) => <li key={l.id}>{lineLabel(l)}</li>)}</ul>
                    : <p className="text-sm text-ink-muted">Todo se contó.</p>}
            </section>
            {count.status === 'aplicado' && <p className="text-sm text-ink-muted">Aplicado el {new Date(count.appliedAt).toLocaleString('es-DO')}.</p>}
        </div>
    );
};

const InventoryCountsView = ({ currentUserProfile }) => {
    const role = currentUserProfile?.role || 'viewer';
    const canApply = role === 'admin' || role === 'manager';
    const [branchId, setBranchId] = useBranchFilter('inventory-counts');
    const [list, setList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [count, setCount] = useState(null);
    const [creating, setCreating] = useState(false);

    const nextRequest = useLatestRequest();
    const loadList = useCallback(async () => {
        const isLatest = nextRequest();
        try { const r = rows(await inventoryCounts.list({ branchId: branchId || undefined })); if (isLatest()) setList(r); }
        catch (e) { if (isLatest()) toast.error(errMsg(e)); } finally { if (isLatest()) setLoading(false); }
    }, [branchId, nextRequest]);
    useEffect(() => { loadList(); }, [loadList]);

    const openCount = async (id) => {
        try { setCount(await inventoryCounts.get(id)); } catch (e) { toast.error(errMsg(e)); }
    };
    const back = () => { setCount(null); loadList(); };

    const saveLine = async (line, qty) => {
        try {
            const saved = await inventoryCounts.count(count.id, line.id, qty);
            setCount((c) => ({ ...c, lines: c.lines.map((l) => (l.id === line.id ? { ...l, countedQty: saved?.countedQty ?? qty } : l)) }));
            return true;
        } catch (e) { toast.error(errMsg(e)); return false; }
    };

    // Cambia de estado y recarga el conteo (también tras un error: pudo cambiar en otro equipo)
    const act = async (fn, okMsg) => {
        try { await fn(count.id); toast.success(okMsg); } catch (e) { toast.error(errMsg(e)); }
        await openCount(count.id);
    };
    const close = async () => {
        const pending = count.lines.filter((l) => l.countedQty == null).length;
        if (pending && !(await confirmDialog(`Hay ${pending} productos sin contar; no se ajustarán.`, { title: 'Cerrar conteo', confirmText: 'Cerrar conteo', danger: false }))) return;
        await act(inventoryCounts.close, 'Conteo cerrado.');
    };
    const apply = async () => {
        const msg = `Se ajustará la existencia. Faltantes: ${formatCurrency(count.shortageValue || 0)}. Sobrantes: ${formatCurrency(count.surplusValue || 0)}.`;
        if (!(await confirmDialog(msg, { title: 'Aplicar conteo', confirmText: 'Aplicar conteo', danger: false }))) return;
        await act(inventoryCounts.apply, 'Conteo aplicado.');
    };
    const cancel = async () => {
        if (!(await confirmDialog('El conteo se cancela y no cambia la existencia.', { title: 'Cancelar conteo', confirmText: 'Cancelar conteo' }))) return;
        await act(inventoryCounts.cancel, 'Conteo cancelado.');
    };

    if (count) {
        const [label, tone] = STATUS[count.status] || [count.status, 'neutral'];
        return (
            <div className="space-y-4 max-w-3xl mx-auto p-4">
                <div className="print:hidden space-y-4">
                    <button className="inline-flex items-center gap-1 text-sm text-ink-muted" onClick={back}><ArrowLeft size={16} /> Conteos</button>
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-semibold text-ink">Conteo #{count.number} – {count.name}</h2>
                        <Badge variant={tone}>{label}</Badge>
                        {count.warehouseName && <span className="text-sm text-ink-muted">Almacén: {count.warehouseName}</span>}
                    </div>
                    {count.status === 'abierto' && (
                        <>
                            <div className="flex flex-wrap gap-2">
                                <Button variant="secondary" onClick={() => window.print()}><Printer size={16} className="mr-1" /> Imprimir hoja</Button>
                                <Button onClick={close}>Cerrar conteo</Button>
                                {canApply && <Button variant="danger" onClick={cancel}>Cancelar conteo</Button>}
                            </div>
                            <OpenCount count={count} onSave={saveLine} />
                        </>
                    )}
                    {(count.status === 'en_revision' || count.status === 'aplicado') && (
                        <>
                            {count.status === 'en_revision' && canApply && (
                                <div className="flex flex-wrap gap-2">
                                    <Button onClick={apply}>Aplicar conteo</Button>
                                    <Button variant="secondary" onClick={() => act(inventoryCounts.reopen, 'Conteo reabierto.')}>Volver a abrir</Button>
                                    <Button variant="danger" onClick={cancel}>Cancelar conteo</Button>
                                </div>
                            )}
                            <Review count={count} canSee={canApply} />
                        </>
                    )}
                    {count.status === 'cancelado' && <p className="text-ink-muted">Este conteo fue cancelado.</p>}
                </div>
                {count.status === 'abierto' && <PrintSheet count={count} />}
            </div>
        );
    }

    return (
        <div className="space-y-4 max-w-3xl mx-auto p-4">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold text-ink flex items-center gap-2"><ClipboardList size={20} /> Conteos de inventario</h2>
                <BranchFilter value={branchId} onChange={setBranchId} />
                <Button onClick={() => setCreating(true)}><Plus size={16} className="mr-1" /> Nuevo conteo</Button>
            </div>
            {loading ? <Spinner /> : !list.length ? <EmptyState title="Sin conteos" description="Crea un conteo para comparar lo que hay con el sistema." /> : (
                <ul className="space-y-2">
                    {list.map((c) => {
                        const [label, tone] = STATUS[c.status] || [c.status, 'neutral'];
                        return (
                            <li key={c.id}>
                                <Card className="p-3 flex items-center justify-between gap-2 cursor-pointer" role="button" tabIndex={0} onClick={() => openCount(c.id)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCount(c.id); } }}>
                                    <div className="min-w-0">
                                        <p className="font-medium text-ink">#{c.number}</p>
                                        <p className="text-sm text-ink break-words">{c.name}</p>
                                        {c.warehouseName && <p className="text-xs text-ink-muted">{c.warehouseName}</p>}
                                    </div>
                                    <div className="text-right shrink-0">
                                        <Badge variant={tone}>{label}</Badge>
                                        <p className="text-xs text-ink-muted mt-1">{c.countedLines}/{c.totalLines} contados</p>
                                    </div>
                                </Card>
                            </li>
                        );
                    })}
                </ul>
            )}
            {creating && <NewCountModal onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); loadList(); openCount(c.id); }} />}
        </div>
    );
};

export default InventoryCountsView;
