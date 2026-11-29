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
    const { warehouses, workWarehouseId } = useWarehouses();
    const [pickedWh, setPickedWh] = useState('');
    const warehouseId = pickedWh || workWarehouseId;
    // la existencia por almacén solo viene en el detalle del producto
    const [byWarehouse, setByWarehouse] = useState(null); // null: cargando, false: no se pudo cargar
    useEffect(() => {
        api.products.get(product.id).then((p) => setByWarehouse(p?.stockByWarehouse || [])).catch(() => setByWarehouse(false));
    }, [product.id]);
    const current = (byWarehouse || []).filter((r) => r.warehouseId === warehouseId && !r.variantId).reduce((s, r) => s + Number(r.quantity), 0);
    const unitAbbr = product.allowFractions ? unitOf(product.unit).abbr : '';
    const shownStock = !warehouses.length ? formatQty(product.stock ?? 0, unitAbbr)
        : byWarehouse === null ? 'Cargando…' : byWarehouse === false ? 'no se pudo cargar' : formatQty(current, unitAbbr);

    const handleSubmit = async (e) => { 
        e.preventDefault();
        if (!amount || Number(amount) <= 0) return;
        setIsLoading(true);
        try {
            await onSave(Number(amount), reason, warehouseId || undefined); 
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
                            <select id="stock-warehouse" value={warehouseId} onChange={e => setPickedWh(e.target.value)} className="input-base w-full">
                                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                            </select>
                        </div>
                    )}
                    <div className="mb-4">
                        <label className="block text-ink-soft dark:text-gray-300 mb-1">Cantidad a Añadir</label>
                        <input 
                            type="number" 
                            value={amount} 
                            onChange={e => setAmount(e.target.value)} 
                            className="input-base w-full" 
                            required 
                            min={product.allowFractions ? '0.01' : '1'}
                            step={product.allowFractions ? '0.01' : '1'}
                        />
                        <p className="text-xs text-ink-muted mt-1">Use números negativos para restar stock</p>
                    </div>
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