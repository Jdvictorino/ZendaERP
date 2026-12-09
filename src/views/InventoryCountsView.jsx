import PageBanner from '../components/ui/PageBanner.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, Plus, Printer, ArrowLeft, Search, TrendingDown, TrendingUp } from 'lucide-react';
import toast from 'react-hot-toast';
import { inventoryCounts, products as productsApi, categories as categoriesApi } from '../api/client.js';
import { confirmDialog } from '../utils/confirmDialog.jsx';
import { useLatestRequest } from '../hooks/useApi.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Card, { CardBody, CardHeader } from '../components/ui/Card.jsx';
import FilterBar from '../components/ui/FilterBar.jsx';
import KpiCard from '../components/ui/KpiCard.jsx';
import { Table, TableHeader, TableRow, TableCell } from '../components/ui/Table.jsx';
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
            <form onSubmit={submit} className="space-y-5">
                <div className="max-w-md">
                    <label htmlFor="count-name" className="mb-1 block text-sm font-medium text-ink-soft">Nombre del conteo</label>
                    <Input id="count-name" placeholder="Ej. Pasillo 1" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="form-columns gap-3">
                    {warehouses.length > 0 && (
                        <Select id="count-warehouse" label="Almacén" value={warehouseId} onChange={(e) => setPickedWh(e.target.value)}>
                            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </Select>
                    )}
                    <Select id="count-scope" label="Alcance" value={type} onChange={(e) => setType(e.target.value)}>
                        <option value="todos">Todos los productos</option>
                        <option value="categoria">Una categoría</option>
                        <option value="productos">Productos elegidos</option>
                    </Select>
                    {type === 'categoria' && (
                        <Select id="count-category" label="Categoría" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                            <option value="">Categoría…</option>
                            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </Select>
                    )}
                </div>
                {type === 'productos' && (
                    <div className="max-w-md space-y-2">
                        <label htmlFor="count-product" className="block text-sm font-medium text-ink-soft">Buscar producto</label>
                        <Input id="count-product" leftIcon={<Search size={16} aria-hidden="true" />} placeholder="Nombre, código o código de barras" value={q} onChange={(e) => setQ(e.target.value)} />
                        {matches.map((p) => (
                            <button type="button" key={p.id} className="block min-h-11 w-full rounded-lg border border-line px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted"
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
                <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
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
        <li className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="min-w-0">
                <p className="font-medium text-ink break-words">{lineLabel(line)}</p>
                <p className="text-xs text-ink-muted">{[line.code, line.unit].filter(Boolean).join(' · ')}</p>
            </div>
            <input ref={inputRef} aria-label={`Cantidad de ${line.name}`} type="number" inputMode="decimal" min="0"
                step={line.allowFractions ? 'any' : '1'} className="input-base h-12 w-24 shrink-0 text-right text-lg"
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
            <FilterBar count={shown.length} noun={shown.length === 1 ? 'producto' : 'productos'}
                active={Boolean(t)} onClear={() => setQ('')}>
                <div className="filter-field filter-search">
                    <label htmlFor="count-search" className="mb-1.5 block text-xs font-semibold text-ink-soft">Buscar en el conteo</label>
                    <Input id="count-search" leftIcon={<Search size={16} aria-hidden="true" />}
                        placeholder="Nombre, código o código de barras" value={q}
                        onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
                </div>
            </FilterBar>
            <Card>
                {shown.length ? (
                    <ul className="divide-y divide-line">
                        {shown.map((l) => <CountLine key={l.id} line={l} onSave={onSave} inputRef={(el) => { refs.current[l.id] = el; }} />)}
                    </ul>
                ) : (
                    <EmptyState icon={ClipboardList} title={t ? 'Nada coincide con la búsqueda.' : 'Sin productos para contar'} />
                )}
            </Card>
        </>
    );
};

const Review = ({ count, canSee }) => {
    if (count.status === 'en_revision' && !canSee) return <Card className="p-4 text-sm text-ink-muted">En revisión: un gerente o administrador lo aplicará.</Card>;
    const counted = count.lines.filter((l) => l.countedQty != null);
    const uncounted = count.uncounted || count.lines.filter((l) => l.countedQty == null);
    // Aplicado no trae "value": se calcula con el costo guardado
    const value = (l) => (l.value != null ? l.value : Number(l.difference || 0) * Number(l.unitCost || 0));
    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <KpiCard label="Faltantes" value={formatCurrency(count.shortageValue || 0)} icon={TrendingDown} tone="danger" />
                <KpiCard label="Sobrantes" value={formatCurrency(count.surplusValue || 0)} icon={TrendingUp} tone="success" />
            </div>
            <Card className="overflow-hidden">
                <CardHeader title="Resultados del conteo" />
                <Table scrollLabel="Resultados del conteo">
                    <TableHeader>
                        <TableRow hover={false}>
                            <TableCell as="th" scope="col">Producto</TableCell>
                            <TableCell as="th" scope="col" className="text-right">Sistema</TableCell>
                            <TableCell as="th" scope="col" className="text-right">Contado</TableCell>
                            <TableCell as="th" scope="col" className="text-right">Diferencia</TableCell>
                            <TableCell as="th" scope="col" className="text-right">Valor</TableCell>
                        </TableRow>
                    </TableHeader>
                    <tbody>
                        {counted.map((l) => (
                            <TableRow key={l.id}>
                                <TableCell className="min-w-32">{lineLabel(l)}{l.noCost || Number(l.unitCost) === 0 ? <Badge variant="warning" className="ml-2">Sin costo</Badge> : null}</TableCell>
                                <TableCell className="text-right">{l.systemQty}</TableCell>
                                <TableCell className="text-right">{l.countedQty}</TableCell>
                                <TableCell className="text-right">{fmt(Number(l.difference))}</TableCell>
                                <TableCell className="text-right whitespace-nowrap">{formatCurrency(value(l))}</TableCell>
                            </TableRow>
                        ))}
                    </tbody>
                </Table>
            </Card>
            <Card>
                <CardHeader title="Sin contar" />
                <CardBody className="text-sm text-ink-muted">
                    {uncounted.length ? <ul className="list-disc space-y-1 pl-5">{uncounted.map((l) => <li key={l.id}>{lineLabel(l)}</li>)}</ul>
                        : <p>Todo se contó.</p>}
                </CardBody>
            </Card>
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
            <div className="space-y-6">
                <div className="print:hidden space-y-6">
                    <PageBanner
                        heading={(
                            <>
                                <Button variant="ghost" size="sm" className="mb-2 gap-1" onClick={back}>
                                    <ArrowLeft size={16} aria-hidden="true" /> Conteos
                                </Button>
                                <div className="flex flex-wrap items-center gap-3">
                                    <h2 className="page-title">Conteo #{count.number} – {count.name}</h2>
                                    <Badge variant={tone}>{label}</Badge>
                                </div>
                                {count.warehouseName && <p className="page-subtitle">Almacén: {count.warehouseName}</p>}
                            </>
                        )}
                    >
                        {count.status === 'abierto' && (
                            <div className="flex shrink-0 flex-wrap gap-2">
                                <Button variant="secondary" className="gap-2" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Imprimir hoja</Button>
                                <Button onClick={close}>Cerrar conteo</Button>
                                {canApply && <Button variant="danger" onClick={cancel}>Cancelar conteo</Button>}
                            </div>
                        )}
                        {count.status === 'en_revision' && canApply && (
                            <div className="flex shrink-0 flex-wrap gap-2">
                                <Button onClick={apply}>Aplicar conteo</Button>
                                <Button variant="secondary" onClick={() => act(inventoryCounts.reopen, 'Conteo reabierto.')}>Volver a abrir</Button>
                                <Button variant="danger" onClick={cancel}>Cancelar conteo</Button>
                            </div>
                        )}
                    </PageBanner>
                    {count.status === 'abierto' && <OpenCount count={count} onSave={saveLine} />}
                    {(count.status === 'en_revision' || count.status === 'aplicado') && <Review count={count} canSee={canApply} />}
                    {count.status === 'cancelado' && <Card className="p-4 text-sm text-ink-muted">Este conteo fue cancelado.</Card>}
                </div>
                {count.status === 'abierto' && <PrintSheet count={count} />}
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <PageBanner title="Conteos de inventario" subtitle="Registra cantidades físicas y revisa las diferencias de inventario."
            >
                <BranchFilter value={branchId} onChange={setBranchId} />
                <Button onClick={() => setCreating(true)} className="w-full gap-2 sm:w-auto">
                    <Plus size={16} aria-hidden="true" /> Nuevo conteo
                </Button>
            </PageBanner>
            <FilterBar count={loading ? undefined : list.length} noun={list.length === 1 ? 'conteo' : 'conteos'}
                active={Boolean(branchId)} onClear={() => setBranchId('')} className="page-results" />
            <Card className="overflow-hidden">
                {loading ? <div className="p-6"><Spinner text="Cargando conteos" /></div> : !list.length ? (
                    <EmptyState icon={ClipboardList} title="Sin conteos"
                        description={branchId ? 'Esta sucursal todavía no tiene conteos.' : 'Crea un conteo para comparar lo que hay con el sistema.'} />
                ) : (
                    <Table scrollLabel="Conteos de inventario">
                        <TableHeader>
                            <TableRow hover={false}>
                                <TableCell as="th" scope="col">Conteo</TableCell>
                                <TableCell as="th" scope="col">Almacén</TableCell>
                                <TableCell as="th" scope="col">Estado</TableCell>
                                <TableCell as="th" scope="col" className="text-right">Contados</TableCell>
                            </TableRow>
                        </TableHeader>
                        <tbody>
                            {list.map((c) => {
                                const [label, tone] = STATUS[c.status] || [c.status, 'neutral'];
                                return (
                                    <TableRow key={c.id}>
                                        <TableCell className="min-w-36">
                                            <Button size="sm" variant="ghost" className="h-auto min-h-8 gap-2 py-1 text-left text-brand-700 dark:text-brand-300" onClick={() => openCount(c.id)}>
                                                <span className="shrink-0 text-ink-muted">#{c.number}</span>
                                                <span className="min-w-0 break-words">{c.name}</span>
                                            </Button>
                                        </TableCell>
                                        <TableCell>{c.warehouseName || '—'}</TableCell>
                                        <TableCell><Badge variant={tone}>{label}</Badge></TableCell>
                                        <TableCell className="text-right whitespace-nowrap">{c.countedLines}/{c.totalLines}</TableCell>
                                    </TableRow>
                                );
                            })}
                        </tbody>
                    </Table>
                )}
            </Card>
            {creating && <NewCountModal onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); loadList(); openCount(c.id); }} />}
        </div>
    );
};

export default InventoryCountsView;
