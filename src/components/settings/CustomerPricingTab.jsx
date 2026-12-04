// Categorías y precios: categorías de cliente, descuentos por categoría y descuento máximo sin PIN
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Save, Plus, AlertTriangle } from 'lucide-react';
import { categoryPrices } from '../../api/client.js';
import { buildCategoryMigrations } from '../../utils/categoryMigrations.js';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';

const pick = (p) => ({
    customerCategories: p.customerCategories || ['General', 'VIP', 'Mayorista'],
    pricing: { categoryDiscounts: {}, maxDiscountPercent: 5, ...(p.pricing || {}) },
    // Nombres de categoría tal como se cargaron/guardaron, fila por fila (null = fila nueva)
    origCategories: p.customerCategories ? [...p.customerCategories] : [],
    loadedCategories: p.customerCategories ? [...p.customerCategories] : [], // inmutable hasta guardar/cargar
    pendingMigrations: [], // [{from, to}] a aplicar a los clientes al guardar
});

const CustomerPricingTab = ({ profile, canEdit, canImportPrices = false, onSaved, setDirty }) => {
    const [formData, setFormData, markSaved] = useDraft(profile, pick, setDirty);
    const { origCategories, loadedCategories, pendingMigrations } = formData;
    const isMasterUser = canEdit;
    const [applyMigrations, setApplyMigrations] = useState(false);
    const [priceCounts, setPriceCounts] = useState({});
    const refreshPriceCounts = () => categoryPrices.summary().then((s) => setPriceCounts(s || {})).catch(() => {});
    const priceCountOf = (name) => {
        const key = String(name ?? '').trim().toLowerCase();
        return Object.entries(priceCounts).reduce((n, [k, v]) => (k.trim().toLowerCase() === key ? n + Number(v) : n), 0);
    };
    useEffect(() => { refreshPriceCounts(); }, []);

    const setPendingMigrations = (fn) => setFormData((prev) => ({ ...prev, pendingMigrations: typeof fn === 'function' ? fn(prev.pendingMigrations) : fn }));

    const handleSave = () => {
        const names = (formData.customerCategories || []).map((c) => String(c ?? '').trim().toLowerCase());
        if (names.some(Boolean) && new Set(names).size !== names.length) { toast.error('Hay dos categorías con el mismo nombre'); return; }
        const { entries, error } = buildCategoryMigrations(origCategories, formData.customerCategories || [], pendingMigrations, loadedCategories);
        if (error) { toast.error(error); return; }
        return saveSettings({
            customerCategories: formData.customerCategories,
            pricing: formData.pricing,
            _categoryMigrations: { apply: applyMigrations, entries, pricesAware: true, base: loadedCategories },
        }, { onSaved, onDone: () => { markSaved(); refreshPriceCounts(); } });
    };

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Categorías y precios</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Crea categorías de descuento institucional que se aplicarán automáticamente a clientes vinculados.</p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 items-start">
                    {/* Categories list editor */}
                    <div className="space-y-3">
                        <label className="block text-slate-700 text-sm font-semibold dark:text-slate-300">Categorías de cliente</label>
                        <div className="space-y-2">
                            {(formData.customerCategories || []).map((cat, idx) => (
                                <div key={idx} className="flex items-center gap-2">
                                    <input
                                        aria-label={`Categoría ${cat}`}
                                        className="input-base flex-1"
                                        value={cat}
                                        onChange={(e) => {
                                            if (!isMasterUser) return;
                                            const val = e.target.value;
                                            const arr = [...(formData.customerCategories || [])];
                                            const old = arr[idx];
                                            arr[idx] = val;

                                            const discounts = { ...(formData.pricing?.categoryDiscounts || {}) };
                                            // El descuento sigue a la categoría aunque el nombre quede vacío un momento (sin pisar el de otra)
                                            if (old !== val && discounts.hasOwnProperty(old) && !discounts.hasOwnProperty(val)) {
                                                discounts[val] = discounts[old];
                                                delete discounts[old];
                                            }

                                            setFormData({
                                                ...formData,
                                                customerCategories: arr,
                                                pricing: { ...(formData.pricing || {}), categoryDiscounts: discounts }
                                            });
                                        }}
                                        disabled={!isMasterUser}
                                    />
                                    {priceCountOf(origCategories[idx] ?? cat) > 0 && (
                                        <span className="text-xs text-slate-500 whitespace-nowrap">{priceCountOf(origCategories[idx] ?? cat)} precios propios</span>
                                    )}
                                    {isMasterUser && (
                                        <button
                                            type="button"
                                            className="text-red-500 hover:text-red-700 text-xs font-semibold p-2"
                                            onClick={async () => {
                                                const name = formData.customerCategories[idx];
                                                const nPrices = priceCountOf(origCategories[idx] ?? name);
                                                if (!(await confirmDialog(`¿Eliminar la categoría "${name}"?${nPrices > 0 ? ` También se borrarán sus ${nPrices} precios propios.` : ''}`, { confirmText: 'Eliminar' }))) return;
                                                const arr = [...(formData.customerCategories || [])];
                                                arr.splice(idx, 1);
                                                const origName = origCategories[idx];
                                                let migrations = pendingMigrations;

                                                const discounts = { ...(formData.pricing?.categoryDiscounts || {}) };
                                                if (discounts.hasOwnProperty(name)) delete discounts[name];

                                                if (arr.length > 0 && await confirmDialog('¿Quieres reasignar los clientes de esta categoría a otra?', { title: 'Reasignar clientes', confirmText: 'Reasignar', cancelText: 'No', danger: false })) {
                                                    const dest = window.prompt(`Ingresa el nombre de la nueva categoría destino exacto: (${arr.join(', ')})`, arr[0]);
                                                    if (dest && arr.includes(dest)) {
                                                        if (origName != null) migrations = [...migrations.filter(m => m.from !== origName), { from: origName, to: dest }];
                                                    }
                                                }

                                                setFormData({
                                                    ...formData,
                                                    customerCategories: arr,
                                                    origCategories: origCategories.filter((_, j) => j !== idx),
                                                    pendingMigrations: migrations,
                                                    pricing: { ...(formData.pricing || {}), categoryDiscounts: discounts }
                                                });
                                            }}
                                        >
                                            Eliminar
                                        </button>
                                    )}
                                </div>
                            ))}
                            {isMasterUser && (
                                <button
                                    type="button"
                                    className="inline-flex items-center gap-1 text-xs text-brand-600 font-semibold hover:text-brand-800 mt-1"
                                    onClick={() => {
                                        const base = 'Nueva categoría';
                                        let name = base;
                                        const set = new Set((formData.customerCategories || []));
                                        let i = 1;
                                        while (set.has(name)) { name = `${base} ${i++}`; }
                                        setFormData({ ...formData, origCategories: [...origCategories, null], customerCategories: [...(formData.customerCategories || []), name] });
                                    }}
                                >
                                    <Plus size={14} /> Añadir categoría
                                </button>
                            )}
                            {canImportPrices && (
                                <button
                                    type="button"
                                    className="block text-xs text-brand-600 font-semibold hover:text-brand-800 mt-1 text-left"
                                    onClick={async () => {
                                        const cur = formData.customerCategories || [];
                                        const dirty = pendingMigrations.length > 0 || origCategories.length !== loadedCategories.length
                                            || cur.some((n, i) => origCategories[i] == null || origCategories[i] !== n);
                                        if (dirty) { toast.error('Guarda primero los cambios de categorías'); return; }
                                        if (!(await confirmDialog('Esto copia los precios al por mayor de los productos como precios de la categoría Mayorista. Cambia lo que pagan los clientes Mayorista. ¿Continuar?', { title: 'Precios de Mayorista', confirmText: 'Continuar', danger: false }))) return;
                                        try {
                                            const r = await categoryPrices.importWholesale();
                                            if (r?.customerCategories) {
                                                // Las categorías ya quedaron guardadas; los descuentos sin guardar siguen pendientes
                                                const pricingDirty = JSON.stringify(formData.pricing) !== JSON.stringify(pick(profile || {}).pricing);
                                                setFormData(prev => ({ ...prev, customerCategories: r.customerCategories, origCategories: [...r.customerCategories], loadedCategories: [...r.customerCategories] }));
                                                if (!pricingDirty) markSaved();
                                                onSaved?.({ customerCategories: r.customerCategories });
                                            }
                                            toast.success(r?.created ? `Se crearon ${r.created} precios para Mayorista` : 'No había precios al por mayor nuevos');
                                            refreshPriceCounts();
                                        } catch (err) {
                                            toast.error('No se pudieron importar los precios al por mayor.');
                                        }
                                    }}
                                >
                                    Usar los precios al por mayor como precios de la categoría Mayorista
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Discounts percentages */}
                    <div className="space-y-3">
                        <label className="block text-slate-700 text-sm font-semibold dark:text-slate-300">Descuentos por categoría (%)</label>
                        <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                            {(formData.customerCategories || []).map((cat, idx) => {
                                const val = Number((formData.pricing?.categoryDiscounts || {})[cat] ?? 0);
                                return (
                                    <div key={idx} className="grid grid-cols-3 gap-2 items-center p-2 rounded-lg bg-slate-50 dark:bg-slate-900/30">
                                        <div className="col-span-2 text-sm text-slate-700 dark:text-slate-300 truncate font-medium" title={cat}>{cat}</div>
                                        <div className="relative">
                                            <input
                                                aria-label={`Descuento de ${cat}`}
                                                type="number"
                                                className="input-base pr-6 text-right"
                                                min={0}
                                                max={100}
                                                step={0.5}
                                                value={isNaN(val) ? 0 : val}
                                                onChange={(e) => {
                                                    if (!isMasterUser) return;
                                                    let v = parseFloat(e.target.value);
                                                    if (isNaN(v)) v = 0;
                                                    v = Math.max(0, Math.min(100, v));
                                                    setFormData({
                                                        ...formData,
                                                        pricing: {
                                                            ...(formData.pricing || {}),
                                                            categoryDiscounts: { ...(formData.pricing?.categoryDiscounts || {}), [cat]: v }
                                                        }
                                                    });
                                                }}
                                                disabled={!isMasterUser}
                                            />
                                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">%</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                <div className="max-w-xs space-y-1">
                    <label htmlFor="maxDiscountPercent" className="block text-slate-700 text-sm font-semibold dark:text-slate-300">Descuento máximo sin PIN (%)</label>
                    <input
                        id="maxDiscountPercent"
                        type="number"
                        className="input-base text-right"
                        min={0}
                        max={100}
                        step={0.5}
                        value={formData.pricing?.maxDiscountPercent ?? 5}
                        onChange={(e) => {
                            if (!isMasterUser) return;
                            const v = Math.max(0, Math.min(100, parseFloat(e.target.value) || 0));
                            setFormData({ ...formData, pricing: { ...(formData.pricing || {}), maxDiscountPercent: v } });
                        }}
                        disabled={!isMasterUser}
                    />
                    <p className="text-xs text-slate-500 dark:text-slate-400">Un descuento mayor en una línea necesita el PIN de un gerente.</p>
                </div>

                {isMasterUser && (
                    <div className="mt-4 border-t pt-4 border-slate-100 dark:border-slate-800 space-y-4">
                        <div className="flex items-center gap-2">
                            <input
                                id="applyMigrations"
                                type="checkbox"
                                className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
                                checked={applyMigrations}
                                onChange={(e) => setApplyMigrations(!!e.target.checked)}
                            />
                            <label htmlFor="applyMigrations" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                                Aplicar re-nombramiento y actualización de descuentos a todos los clientes existentes en base de datos.
                            </label>
                        </div>
                        {pendingMigrations.length > 0 && (
                            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 dark:bg-amber-950/20 dark:border-amber-900/40 dark:text-amber-300">
                                <p className="font-semibold flex items-center gap-1.5"><AlertTriangle size={14} /> Re-asignaciones pendientes al guardar:</p>
                                <ul className="list-disc list-inside mt-1 space-y-0.5 border-b border-amber-200 pb-2 dark:border-amber-900/40">
                                    {pendingMigrations.map((m, i) => (
                                        <li key={`${m.from}->${m.to}-${i}`}>{m.from} → {m.to}</li>
                                    ))}
                                </ul>
                                <button type="button" className="text-brand-600 dark:text-brand-400 font-semibold mt-2 hover:underline" onClick={() => setPendingMigrations([])}>Limpiar cola de migraciones</button>
                            </div>
                        )}

                        <div className="flex justify-end pt-2">
                            <Button onClick={handleSave} className="flex items-center gap-2">
                                <Save size={16} /> Guardar categorías y precios
                            </Button>
                        </div>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default CustomerPricingTab;
