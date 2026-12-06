import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { formatQty, unitOf } from '../../utils/units.js';
import { useWarehouses } from '../../hooks/useWarehouses.js';
import api from '../../api/client.js';

const StockModal = ({ product, onClose, onSave }) => {
    const [amount, setAmount] = useState(1);
    const [reason, setReason] = useState('Ajuste manual de stock');
    const [isLoading, setIsLoading] = useState(false);
    const [lotError, setLotError] = useState('');
    const { warehouses, workWarehouseId } = useWarehouses();
    const [pickedWh, setPickedWh] = useState('');
    const warehouseId = pickedWh || workWarehouseId;
    // la existencia por almacén solo viene en el detalle del producto
    const [byWarehouse, setByWarehouse] = useState(null); // null: cargando, false: no se pudo cargar
    useEffect(() => {
        api.products.get(product.id).then((p) => setByWarehouse(p?.stockByWarehouse || [])).catch(() => setByWarehouse(false));
    }, [product.id]);
    const tracks = !!product.tracksLots;
    const variants = tracks ? (product.variants || []) : [];
    const [pickedVariant, setPickedVariant] = useState('');
    const variantId = variants.length ? (pickedVariant || variants[0].id) : null;
    const sameVariant = (r) => (r.variantId || null) === variantId;
    const current = (byWarehouse || []).filter((r) => r.warehouseId === warehouseId && sameVariant(r)).reduce((s, r) => s + Number(r.quantity), 0);
    // Lotes (producto que los controla): los del producto en cualquier almacén para elegir en la entrada; los del almacén para la salida
    const rowsOf = (all) => (byWarehouse || []).filter((r) => sameVariant(r) && (all || r.warehouseId === warehouseId)).flatMap((r) => r.lots || []);
    const entryLots = [...new Map(rowsOf(true).map((l) => [l.lotId, l])).values()];
    const exitLots = rowsOf(false);
    const [entryChoice, setEntryChoice] = useState('new');
    const [exitChoice, setExitChoice] = useState('auto');
    const [newLot, setNewLot] = useState({ code: '', expiresAt: '' });
    const isExit = Number(amount) < 0;
    const resetLot = () => { setEntryChoice('new'); setExitChoice('auto'); setLotError(''); };
    const unitAbbr = product.allowFractions ? unitOf(product.unit).abbr : '';
    const shownStock = !warehouses.length ? formatQty(product.stock ?? 0, unitAbbr)
        : byWarehouse === null ? 'Cargando…' : byWarehouse === false ? 'no se pudo cargar' : formatQty(current, unitAbbr);

    const handleSubmit = async (e) => { 
        e.preventDefault();
        if (tracks && Number(amount) === 0) { setLotError('La cantidad no puede ser 0.'); return; }
        if (!amount || (!tracks && Number(amount) <= 0)) return;
        let lotOpts;
        if (tracks) {
            if (isExit) lotOpts = exitChoice === 'auto' ? {} : { lotId: exitChoice };
            else if (entryChoice !== 'new') lotOpts = { lotId: entryChoice };
            else if (!newLot.code.trim() || !newLot.expiresAt) { setLotError('Indica el código y el vencimiento del lote.'); return; }
            else lotOpts = { lot: { code: newLot.code.trim(), expiresAt: newLot.expiresAt } };
            lotOpts = variantId ? { ...lotOpts, variantId } : (Object.keys(lotOpts).length ? lotOpts : undefined);
        }
        setLotError('');
        setIsLoading(true);
        try {
            await onSave(Number(amount), reason, warehouseId || undefined, lotOpts);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 modal-backdrop flex items-center justify-center z-50 p-4">
            <div className="modal-panel p-6 w-full max-w-md">
                <div className="flex items-start justify-between mb-2">
                    <h3 className="text-lg font-semibold text-ink">Ajustar Stock</h3>
                    <button onClick={onClose}  aria-label="Cerrar" className="modal-close"><X size={18} /></button>
                </div>
                <p className="text-ink-soft dark:text-gray-300 mb-2">Producto: <strong>{product.name}</strong></p>
                <p className="text-ink-soft dark:text-gray-300 mb-4">Stock actual{warehouses.length > 0 ? ' en el almacén' : ''}: <span className="font-mono font-bold text-brand-600">{shownStock}</span></p>
                <form onSubmit={handleSubmit}>
                    {warehouses.length > 0 && (
                        <div className="mb-4">
                            <label htmlFor="stock-warehouse" className="block text-ink-soft dark:text-gray-300 mb-1">Almacén</label>
                            <select id="stock-warehouse" value={warehouseId} onChange={e => { setPickedWh(e.target.value); resetLot(); }} className="input-base w-full">
                                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                            </select>
                        </div>
                    )}
                    {variants.length > 0 && (
                        <div className="mb-4">
                            <label htmlFor="stock-variant" className="block text-ink-soft dark:text-gray-300 mb-1">Variante</label>
                            <select id="stock-variant" value={variantId} onChange={(e) => { setPickedVariant(e.target.value); resetLot(); }} className="input-base w-full">
                                {variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                            </select>
                        </div>
                    )}
                    <div className="mb-4">
                        <label htmlFor="stock-amount" className="block text-ink-soft dark:text-gray-300 mb-1">Cantidad a Añadir</label>
                        <input id="stock-amount" 
                            type="number" 
                            value={amount} 
                            onChange={e => setAmount(e.target.value)} 
                            className="input-base w-full" 
                            required 
                            min={tracks ? undefined : (product.allowFractions ? '0.01' : '1')}
                            step={product.allowFractions ? '0.01' : '1'}
                        />
                        <p className="text-xs text-ink-muted mt-1">Use números negativos para restar stock</p>
                    </div>
                    {tracks && !isExit && (
                        <div className="mb-4 space-y-2">
                            <label htmlFor="stock-lot" className="block text-ink-soft dark:text-gray-300 mb-1">Lote de la entrada</label>
                            <select id="stock-lot" value={entryChoice} onChange={(e) => setEntryChoice(e.target.value)} className="input-base w-full">
                                <option value="new">Crear un lote nuevo</option>
                                {entryLots.map((l) => <option key={l.lotId} value={l.lotId}>{l.code} (vence {String(l.expiresAt).slice(0, 10).split('-').reverse().join('/')}){l.expired ? ' - vencido' : ''}</option>)}
                            </select>
                            {entryChoice === 'new' && (
                                <div className="grid grid-cols-2 gap-2">
                                    <input aria-label="Código del lote" placeholder="Código del lote" className="input-base" value={newLot.code} onChange={(e) => setNewLot({ ...newLot, code: e.target.value })} />
                                    <input aria-label="Vencimiento del lote" type="date" className="input-base" value={newLot.expiresAt} onChange={(e) => setNewLot({ ...newLot, expiresAt: e.target.value })} />
                                </div>
                            )}
                        </div>
                    )}
                    {tracks && isExit && (
                        <div className="mb-4">
                            <label htmlFor="stock-lot" className="block text-ink-soft dark:text-gray-300 mb-1">Lote de la salida</label>
                            <select id="stock-lot" value={exitChoice} onChange={(e) => setExitChoice(e.target.value)} className="input-base w-full">
                                <option value="auto">Repartir automáticamente</option>
                                {exitLots.map((l) => <option key={l.lotId} value={l.lotId}>{l.code}{l.expired ? ' (vencido)' : ''} · {l.quantity}</option>)}
                            </select>
                        </div>
                    )}
                    {lotError && <p role="alert" className="mb-4 text-sm text-danger-600 dark:text-danger-400">{lotError}</p>}
                    <div className="mb-4">
                        <label className="block text-ink-soft dark:text-gray-300 mb-1">Motivo (opcional)</label>
                        <input 
                            type="text" 
                            value={reason} 
                            onChange={e => setReason(e.target.value)} 
                            className="input-base w-full" 
                            placeholder="Ej: Compra de proveedor, Ajuste de inventario..."
                        />
                    </div>
                    <div className="flex justify-end gap-2 mt-6">
                        <Button type="button" variant="secondary" onClick={onClose} disabled={isLoading}>Cancelar</Button>
                        <Button type="submit" disabled={isLoading}>{isLoading ? 'Guardando...' : 'Confirmar'}</Button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default StockModal;