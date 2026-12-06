import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import toast from 'react-hot-toast';
import { lots as lotsApi } from '../api/client.js';
import { isLimitedUser } from '../hooks/useBranchScope.js';
import { formatQty } from '../utils/units.js';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Card from '../components/ui/Card.jsx';
import Modal from '../components/ui/Modal.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import Spinner from '../components/ui/Spinner.jsx';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';

const FILTERS = [['vencidos', 'Vencidos'], ['por-vencer', 'Por vencer'], ['todos', 'Todos']];
const errMsg = (e) => e?.message || 'No se pudo completar la acción.';
const day = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const daysText = (n) => (n < 0 ? `Vencido hace ${-n} ${n === -1 ? 'día' : 'días'}` : n === 0 ? 'Vence hoy' : `${n} ${n === 1 ? 'día' : 'días'}`);

export default function ExpiryView({ currentUserProfile }) {
    const [status, setStatus] = useState('vencidos');
    const [branchId, setBranchId] = useBranchFilter('expiry', currentUserProfile);
    const [rows, setRows] = useState(null); // null: cargando
    const [failed, setFailed] = useState(false);
    const [writeOff, setWriteOff] = useState(null); // { row, quantity }
    const [fix, setFix] = useState(null); // { row, code, expiresAt }
    const [busy, setBusy] = useState(false);
    const role = currentUserProfile?.role;
    const canAct = role === 'admin' || role === 'manager' || !!currentUserProfile?.isAdmin;
    const canFix = canAct && !isLimitedUser(currentUserProfile);

    const load = useCallback(() => {
        let alive = true;
        setRows(null); setFailed(false);
        lotsApi.list({ status, ...(branchId ? { branchId } : {}) })
            .then((r) => alive && setRows(Array.isArray(r) ? r : r?.data || []))
            .catch(() => alive && setFailed(true));
        return () => { alive = false; };
    }, [status, branchId]);
    useEffect(() => load(), [load]);

    const run = async (fn, okMsg, close) => {
        setBusy(true);
        try { await fn(); toast.success(okMsg); close(null); load(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
    };
    const confirmWriteOff = () => {
        const q = Number(writeOff.quantity);
        if (!(q > 0) || q > writeOff.row.quantity) { toast.error(`La cantidad debe ser mayor que 0 y no pasar de ${writeOff.row.quantity}.`); return; }
        run(() => lotsApi.writeOff(writeOff.row.lotId, { warehouseId: writeOff.row.warehouseId, quantity: q }), 'Baja registrada', setWriteOff);
    };
    const confirmFix = () => {
        if (!fix.code.trim() || !fix.expiresAt) { toast.error('Indica el código y el vencimiento del lote.'); return; }
        run(() => lotsApi.update(fix.row.lotId, { code: fix.code.trim(), expiresAt: fix.expiresAt }), 'Lote corregido', setFix);
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2 className="page-title">Vencimientos</h2>
                    <p className="page-subtitle">Lotes con existencia, del que vence primero al que vence después.</p>
                </div>
                <BranchFilter value={branchId} onChange={setBranchId} user={currentUserProfile} />
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar lotes">
                {FILTERS.map(([id, label]) => (
                    <Button key={id} size="sm" variant={status === id ? 'primary' : 'secondary'} aria-pressed={status === id} className="min-h-[44px]" onClick={() => setStatus(id)}>{label}</Button>
                ))}
            </div>
            <Card>
                {rows === null && !failed ? <div className="flex justify-center py-10"><Spinner /></div>
                    : failed ? <EmptyState icon={CalendarClock} title="No se pudieron cargar los lotes" action={<Button variant="secondary" onClick={load}>Reintentar</Button>} />
                    : rows.length === 0 ? <EmptyState icon={CalendarClock} title="No hay lotes en esta lista" description="Aquí salen los productos que controlan lotes y vencimiento." />
                    : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-left text-ink-muted"><th className="p-3">Producto</th><th>Lote</th><th>Vence</th><th>Días</th><th>Almacén</th><th className="text-right">Cantidad</th>{canAct && <th><span className="sr-only">Acciones</span></th>}</tr></thead>
                                <tbody>
                                    {rows.map((r) => (
                                        <tr key={`${r.lotId}:${r.warehouseId}`} className="border-t border-line">
                                            <td className="p-3">{r.productName}{r.variantName ? ` — ${r.variantName}` : ''}</td>
                                            <td className="font-mono">{r.code}</td>
                                            <td>{day(r.expiresAt)}</td>
                                            <td><Badge variant={r.daysLeft < 0 ? 'danger' : r.expiringSoon ? 'warning' : 'neutral'}>{daysText(r.daysLeft)}</Badge></td>
                                            <td>{r.warehouseName}</td>
                                            <td className="text-right tabular-nums">{formatQty(r.quantity, r.unit)}</td>
                                            {canAct && (
                                                <td className="whitespace-nowrap text-right">
                                                    <Button size="sm" variant="ghost" className="min-h-[44px]" aria-label={`Dar de baja ${r.productName} lote ${r.code}`} onClick={() => setWriteOff({ row: r, quantity: String(r.quantity) })}>Dar de baja</Button>
                                                    {canFix && <Button size="sm" variant="ghost" className="min-h-[44px]" aria-label={`Corregir lote ${r.code} de ${r.productName}`} onClick={() => setFix({ row: r, code: r.code, expiresAt: String(r.expiresAt).slice(0, 10) })}>Corregir lote</Button>}
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
            </Card>

            {writeOff && (
                <Modal isOpen onClose={() => setWriteOff(null)} title="Dar de baja por vencido" size="sm">
                    <div className="p-6 space-y-4">
                        <p className="text-sm text-ink-soft">{writeOff.row.productName}, lote <strong>{writeOff.row.code}</strong> en {writeOff.row.warehouseName}. Sale del inventario con el motivo "Vencido".</p>
                        <div>
                            <label htmlFor="wo-qty" className="block text-sm font-medium text-ink-soft mb-1">Cantidad a dar de baja</label>
                            <input id="wo-qty" type="number" min="0" step="any" className="input-base" value={writeOff.quantity} onChange={(e) => setWriteOff({ ...writeOff, quantity: e.target.value })} />
                        </div>
                        <div className="flex justify-end gap-2">
                            <Button variant="secondary" onClick={() => setWriteOff(null)}>Cancelar</Button>
                            <Button variant="danger" onClick={confirmWriteOff} disabled={busy}>Confirmar baja</Button>
                        </div>
                    </div>
                </Modal>
            )}
            {fix && (
                <Modal isOpen onClose={() => setFix(null)} title="Corregir lote" size="sm">
                    <div className="p-6 space-y-4">
                        <p className="text-sm text-ink-soft">{fix.row.productName}. El cambio vale para el lote en todos los almacenes.</p>
                        <div>
                            <label htmlFor="fx-code" className="block text-sm font-medium text-ink-soft mb-1">Código del lote</label>
                            <input id="fx-code" className="input-base" value={fix.code} onChange={(e) => setFix({ ...fix, code: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="fx-date" className="block text-sm font-medium text-ink-soft mb-1">Vencimiento</label>
                            <input id="fx-date" type="date" className="input-base" value={fix.expiresAt} onChange={(e) => setFix({ ...fix, expiresAt: e.target.value })} />
                        </div>
                        <div className="flex justify-end gap-2">
                            <Button variant="secondary" onClick={() => setFix(null)}>Cancelar</Button>
                            <Button onClick={confirmFix} disabled={busy}>Guardar</Button>
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    );
}
