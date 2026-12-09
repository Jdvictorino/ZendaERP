import React, { useState } from 'react';
import Modal from '../ui/Modal.jsx';
import Card from '../ui/Card.jsx';
import { Table, TableHeader, TableRow, TableCell } from '../ui/Table.jsx';
import Button from '../ui/Button.jsx';
import { roundQty } from '../../utils/units.js';
import { CHARGE_KEYS, previewUnitCosts } from '../../utils/receiptCost.js';

const CHARGE_FIELDS = { flete: 'Flete', seguro: 'Seguro', aranceles: 'Aranceles', otros: 'Otros' };

// Un producto que controla lotes reparte lo recibido en lotes (cantidades en unidad base)
const ReceiveModal = ({ isOpen, onClose, order, onSubmit }) => {
    const pending = (i) => roundQty(i.quantity - i.receivedQuantity);
    const [qty, setQty] = useState(() => Object.fromEntries(order.items.map((i) => [i.id, String(pending(i))])));
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);
    const [charges, setCharges] = useState({ flete: '', seguro: '', aranceles: '', otros: '' });
    const [error, setError] = useState('');
    const [lots, setLots] = useState({}); // itemId -> [{ code, expiresAt, quantity }]
    const tracked = (i) => !!i.product?.tracksLots;
    const factorOf = (i) => Number(i.packagingFactor ?? 1) || 1;
    const baseTotal = (i) => roundQty((Number(qty[i.id]) || 0) * factorOf(i));
    const rowsOf = (i) => lots[i.id] || [{ code: '', expiresAt: '', quantity: '' }];
    const setRows = (i, rows) => setLots({ ...lots, [i.id]: rows });
    const missing = (i) => roundQty(baseTotal(i) - rowsOf(i).reduce((n, l) => n + (Number(l.quantity) || 0), 0));
    const lotProblem = order.items.find((i) => tracked(i) && baseTotal(i) > 0 && (missing(i) !== 0 || rowsOf(i).some((l) => !l.code.trim() || !l.expiresAt || !(Number(l.quantity) > 0))));
    const codesMissing = (i) => rowsOf(i).some((l) => !l.code.trim() || !l.expiresAt);
    const amount = (k) => (String(charges[k]).trim() === '' ? 0 : Number(charges[k]));
    const badKey = CHARGE_KEYS.find((k) => !Number.isFinite(amount(k)) || amount(k) < 0);
    const preview = previewUnitCosts(
        order.items.map((i) => ({ itemId: i.id, quantity: Number(qty[i.id]) || 0, unitCost: Number(i.unitCost), factor: Number(i.packagingFactor ?? 1) || 1 })),
        badKey ? {} : charges
    );

    const submit = async () => {
        if (badKey) { setError(`Revisa ${({ flete: 'el flete', seguro: 'el seguro', aranceles: 'los aranceles', otros: 'los otros gastos' })[badKey]}: debe ser un monto de 0 o más.`); return; }
        if (lotProblem) { setError(`Reparte lo recibido de ${lotProblem.product?.name} en lotes con código, vencimiento y cantidad.`); return; }
        setError('');
        setSaving(true);
        try {
            await onSubmit({
                lines: order.items.map((i) => ({
                    itemId: i.id, quantity: Number(qty[i.id]) || 0,
                    ...(tracked(i) && baseTotal(i) > 0 && { lots: rowsOf(i).map((l) => ({ code: l.code.trim(), expiresAt: l.expiresAt, quantity: Number(l.quantity) })) })
                })), notes: notes || undefined,
                charges: Object.fromEntries(CHARGE_KEYS.map((k) => [k, amount(k)]))
            });
        } finally { setSaving(false); }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={`Recibir mercancía — ${order.number}`} size="lg">
            <div className="space-y-5">
                {order.warehouse?.name && <p className="text-sm text-ink-muted">Llega a: <strong>{order.warehouse.name}</strong></p>}
                <Card className="overflow-hidden">
                    <Table scrollLabel="Productos por recibir">
                        <TableHeader>
                            <TableRow hover={false}>
                                <TableCell as="th" scope="col">Producto</TableCell>
                                <TableCell as="th" scope="col">Pedido</TableCell>
                                <TableCell as="th" scope="col">Pendiente</TableCell>
                                <TableCell as="th" scope="col">Recibir</TableCell>
                                <TableCell as="th" scope="col">Costo unitario final</TableCell>
                            </TableRow>
                        </TableHeader>
                        <tbody>
                            {order.items.map((i, k) => (
                                <TableRow key={i.id}>
                                    <TableCell className="min-w-28">{i.product?.name}{i.packagingName ? ` — ${i.packagingName}` : ''}</TableCell>
                                    <TableCell>{i.quantity}</TableCell>
                                    <TableCell>{pending(i)}</TableCell>
                                    <TableCell><input aria-label={`Cantidad a recibir ${k + 1}`} type="number" min="0" step="any" className="input-base w-28" value={qty[i.id]} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} /></TableCell>
                                    <TableCell data-testid={`rc-cost-${i.id}`} className="tabular-nums">{preview[i.id].toFixed(4)}</TableCell>
                                </TableRow>
                            ))}
                        </tbody>
                    </Table>
                </Card>
                {order.items.map((i, k) => tracked(i) && baseTotal(i) > 0 && (
                    <fieldset key={i.id} className="rounded-lg border border-line p-3 space-y-2">
                        <legend className="px-1 text-sm font-medium text-ink-soft">Lotes de {i.product?.name}</legend>
                        <p className="text-xs text-ink-muted">Cantidades en {i.product?.unit || 'unidades'} (unidad base). Total esperado: <strong>{baseTotal(i)}</strong></p>
                        {rowsOf(i).map((l, n) => {
                            const set = (patch) => setRows(i, rowsOf(i).map((x, m) => (m === n ? { ...x, ...patch } : x)));
                            return (
                                <div key={n} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_6rem_auto] gap-2 items-center">
                                    <input aria-label={`Código del lote ${k + 1}.${n + 1}`} placeholder="Lote" className="input-base" value={l.code} onChange={(e) => set({ code: e.target.value })} />
                                    <input aria-label={`Vencimiento del lote ${k + 1}.${n + 1}`} type="date" className="input-base" value={l.expiresAt} onChange={(e) => set({ expiresAt: e.target.value })} />
                                    <input aria-label={`Cantidad del lote ${k + 1}.${n + 1}`} type="number" min="0" step="any" placeholder="Cant." className="input-base" value={l.quantity} onChange={(e) => set({ quantity: e.target.value })} />
                                    <button type="button" aria-label={`Quitar lote ${k + 1}.${n + 1}`} className="min-h-[44px] min-w-[44px] text-ink-muted" disabled={rowsOf(i).length === 1}
                                        onClick={() => setRows(i, rowsOf(i).filter((_x, m) => m !== n))}>×</button>
                                </div>
                            );
                        })}
                        <div className="flex items-center justify-between">
                            <Button variant="secondary" size="sm" onClick={() => setRows(i, [...rowsOf(i), { code: '', expiresAt: '', quantity: '' }])}>Agregar lote</Button>
                            {missing(i) > 0 && <p role="alert" className="text-sm font-medium text-warning-700 dark:text-warning-400">Faltan {missing(i)} por asignar a un lote</p>}
                            {missing(i) < 0 && <p role="alert" className="text-sm font-medium text-danger-700 dark:text-danger-400">Sobran {-missing(i)} en los lotes</p>}
                            {missing(i) === 0 && codesMissing(i) && <p role="alert" className="text-sm font-medium text-warning-700 dark:text-warning-400">Completa código y vencimiento de cada lote</p>}
                        </div>
                    </fieldset>
                ))}
                <details className="group">
                    <summary className="text-sm font-medium text-ink-soft cursor-pointer select-none">Gastos de importación</summary>
                    <div className="mt-2 grid max-w-sm grid-cols-2 gap-3">
                        {CHARGE_KEYS.map((k) => (
                            <div key={k}>
                                <label htmlFor={`rc-${k}`} className="block text-sm text-ink-soft mb-1">{CHARGE_FIELDS[k]}</label>
                                <input id={`rc-${k}`} type="number" min="0" step="any" className="input-base" value={charges[k]} onChange={(e) => setCharges({ ...charges, [k]: e.target.value })} />
                            </div>
                        ))}
                    </div>
                    <p className="mt-2 text-xs text-warning-700 dark:text-warning-400">No incluyas el ITBIS de aduana: es crédito fiscal</p>
                </details>
                {error && <p role="alert" className="text-sm font-medium text-danger-700 dark:text-danger-400">{error}</p>}
                <div>
                    <label htmlFor="rc-notes" className="block text-sm font-medium text-ink-soft mb-1">Notas</label>
                    <textarea id="rc-notes" rows={2} className="input-base" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button onClick={submit} disabled={saving || !!lotProblem}>{saving ? 'Registrando…' : 'Registrar recepción'}</Button>
                </div>
            </div>
        </Modal>
    );
};

export default ReceiveModal;
