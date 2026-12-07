import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { quantityError } from '../../utils/units.js';

// Receta de un kit: lista controlada de { componentId, quantity }. `products` es el catálogo completo.
// El buscador solo ofrece lo que el servidor aceptaría: sin kits, sin variantes, sin el mismo producto ni inactivos.
const KitComponentsEditor = ({ value = [], onChange, products = [], kitId, label = 'componente' }) => {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const byId = Object.fromEntries(products.map((p) => [p.id, p]));
    const term = query.trim().toLowerCase();
    const options = products.filter((p) => p.id !== kitId && !p.isKit && p.status === 'active' && !(p.variants?.length)
        && !value.some((r) => r.componentId === p.id) && (!term || String(p.name).toLowerCase().includes(term)));
    const setRow = (i, patch) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));

    return (
        <div className="space-y-3">
            {value.map((row, i) => {
                const p = byId[row.componentId];
                const name = p?.name ?? row.name ?? 'Producto';
                const err = quantityError({ quantity: row.quantity, allowFractions: !!p?.allowFractions });
                return (
                    <div key={row.componentId} className="p-3 border border-line rounded-lg bg-surface-muted">
                        <div className="flex items-end gap-2">
                            <div className="flex-1">
                                <label htmlFor={`kit-qty-${i}`} className="block text-sm text-ink-soft mb-1">{name}</label>
                                <input id={`kit-qty-${i}`} aria-label={`Cantidad de ${name}`} type="number" min="0.01"
                                    step={p?.allowFractions ? '0.01' : '1'} className="input-base" value={row.quantity}
                                    onChange={(e) => setRow(i, { quantity: e.target.value })} />
                            </div>
                            <Button type="button" variant="danger" size="sm" aria-label={`Quitar ${name}`}
                                onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={16} /></Button>
                        </div>
                        {err && <p className="text-xs text-danger-600 mt-1">{err}</p>}
                    </div>
                );
            })}
            <div className="relative">
                <input className="input-base" placeholder={`Buscar ${label}...`} aria-label={`Buscar ${label}`} value={query} autoComplete="off"
                    onFocus={() => setOpen(true)} onChange={(e) => { setQuery(e.target.value); setOpen(true); }} />
                {open && (
                    <ul role="listbox" className="absolute z-50 left-0 right-0 mt-1 bg-surface border border-line rounded-xl shadow-lg max-h-48 overflow-y-auto">
                        {options.length === 0 && <li className="px-3 py-2 text-sm text-ink-muted">Sin productos disponibles</li>}
                        {options.map((p) => (
                            <li key={p.id} role="option" aria-selected="false" className="px-3 py-2 text-sm cursor-pointer hover:bg-surface-muted"
                                onClick={() => { onChange([...value, { componentId: p.id, quantity: 1 }]); setQuery(''); setOpen(false); }}>{p.name}</li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default KitComponentsEditor;
