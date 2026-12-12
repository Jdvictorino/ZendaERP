import CustomRecordFields, { useCustomRecordFields } from '../common/CustomRecordFields.jsx';
import { FormPageHeader } from '../ui/PageBanner.jsx';
import React, { useState, useEffect } from 'react';
import { Loader2, Check, X, Settings, Trash2 } from 'lucide-react';
import Button from '../ui/Button.jsx';
import SupplierModal from './SupplierModal.jsx';
import toast from 'react-hot-toast';
import ConfirmationModal from './ConfirmationModal.jsx';
import api from '../../api/client.js';
import { formatCurrency } from '../../utils/formatCurrency.js';
import { productRate } from '../../utils/productRate.js';
import { round2 } from '../../utils/tax.js';
import { BASE_UNITS, unitOf, quantityError, formatQty } from '../../utils/units.js';
import PackagingsEditor from '../products/PackagingsEditor.jsx';
import KitComponentsEditor from '../products/KitComponentsEditor.jsx';
import { useWarehouses } from '../../hooks/useWarehouses.js';
import CategoryPricesEditor, { isCompletePriceRow } from '../products/CategoryPricesEditor.jsx';

// --- Componente: Modal para Gestionar Categorías ---
const ManageCategoriesModal = ({ onClose, categories, handleDeleteCategory, isMasterUser }) => (
    <div className="fixed inset-0 modal-backdrop flex items-center justify-center z-[60] p-4">
        <div className="modal-panel p-6 w-full max-w-md">
            <div className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center mb-4 gap-2">
                <h3 className="text-lg font-semibold text-ink">Gestionar Categorías</h3>
                <button onClick={onClose}  aria-label="Cerrar" className="modal-close"><X size={18} /></button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
                {(categories || []).map(cat => (
                    <div key={cat.id} className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center p-2 bg-surface-muted rounded-lg gap-2">
                        <span>{cat.name}</span>
                        {isMasterUser && (
                            <Button variant="danger" size="sm" onClick={() => handleDeleteCategory(cat)} aria-label="Eliminar Categoría"><Trash2 size={16} /></Button>
                        )}
                    </div>
                ))}
            </div>
        </div>
    </div>
);


const ITBIS_RATES = [18, 16, 0];

const ProductModal = ({ product, onClose, onSave, suppliers, categories, isMasterUser, onCategoryAdded, onSupplierAdded, currency = 'DOP', fullPage = false, customerCategories, products = [], customFieldDefinitions }) => {
    const custom = useCustomRecordFields(customFieldDefinitions?.products, product);
    const [formData, setFormData] = useState({ 
        name: '', salePrice: 0, purchasePrice: 0, stock: 0, stockThreshold: 5,
        code: '', imageUrl: '', supplierId: '', supplierName: '',
        categoryId: '', categoryName: '',
        taxRate: 18, iscIncluded: false, unit: 'unidad', allowFractions: false
    });
    const [isKit, setIsKit] = useState(false);
    const [isService, setIsService] = useState(false);
    const [durationMinutes, setDurationMinutes] = useState('');
    const [durationError, setDurationError] = useState('');
    const [tracksLots, setTracksLots] = useState(!!product?.tracksLots);
    const [initialLot, setInitialLot] = useState({ code: '', expiresAt: '' });
    const [kitComponents, setKitComponents] = useState([]);
    const [packagings, setPackagings] = useState([]);
    const [packagingsTouched, setPackagingsTouched] = useState(false);
    const [categoryPrices, setCategoryPrices] = useState([]);
    const [categoryPricesTouched, setCategoryPricesTouched] = useState(false);
    const [showAddSupplier, setShowAddSupplier] = useState(false);
    const [showAddCategory, setShowAddCategory] = useState(false);
    const [showManageCategories, setShowManageCategories] = useState(false);
    const [confirmDeleteCategory, setConfirmDeleteCategory] = useState(null);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const { warehouses } = useWarehouses();
    const hasVariants = product?.variants?.length > 0; // la existencia va por variante: el desglose del producto daría ceros
    const [stockRows, setStockRows] = useState(null); // existencia por almacén; null: cargando, false: no se pudo cargar
    useEffect(() => {
        if (!product?.id || product.isKit || product.isService || hasVariants) return;
        api.products.get(product.id).then((p) => setStockRows(p?.stockByWarehouse || [])).catch(() => setStockRows(false));
    }, [product?.id, product?.isKit, product?.isService, hasVariants]);
    const productRows = (stockRows || []).filter((r) => !r.variantId);
    const qtyIn = (wid) => productRows.filter((r) => r.warehouseId === wid).reduce((s, r) => s + Number(r.quantity), 0);
    // Los almacenes activos y, además, los que tienen existencia sin estar en la lista (p. ej. En tránsito)
    const listed = new Set(warehouses.map((w) => w.id));
    const unlisted = new Map(productRows.filter((r) => !listed.has(r.warehouseId)).map((r) => [r.warehouseId, { id: r.warehouseId, name: r.warehouseName }]));
    const stockPlaces = [...warehouses, ...unlisted.values()];

    const suppliersAvailable = Array.isArray(suppliers) && suppliers.length > 0;

    useEffect(() => {
        if (product && product.id) {
            setFormData({
                name: product.name || '', salePrice: product.salePrice || 0,
                purchasePrice: product.purchasePrice || 0, stock: product.stock || 0,
                stockThreshold: product.stockThreshold || 5, code: product.code || '',
                imageUrl: product.imageUrl || '', supplierId: product.supplierId || '',
                supplierName: product.supplierName || '', categoryId: product.categoryId || '',
                categoryName: product.categoryName || '',
                taxRate: productRate(product), iscIncluded: product.iscIncluded === true,
                unit: product.unit || 'unidad', allowFractions: !!product.allowFractions,
            });
            setIsService(!!product.isService);
            setDurationMinutes(product.durationMinutes != null ? String(product.durationMinutes) : '');
            setIsKit(!!product.isKit && !product.isService);
            setTracksLots(!!product.tracksLots);
            setKitComponents((product.components || []).map(({ componentId, quantity, name }) => ({ componentId, quantity, name })));
            setPackagings((product.packagings || []).map(k => ({ ...k, salePrice: k.salePrice ?? '' })));
            setPackagingsTouched(false);
            setCategoryPrices((product.categoryPrices || []).map(r => ({ ...r, packagingId: r.packagingId ?? null })));
            setCategoryPricesTouched(false);
        }
    }, [product]);

    const handleChange = (e) => {
        const { name, value } = e.target;
        if (name === "supplierId") {
            if (value === "add_new") setShowAddSupplier(true);
            else {
                const selectedSupplier = (suppliers || []).find(s => s && s.id === value);
                setFormData(prev => ({ ...prev, supplierId: value, supplierName: selectedSupplier ? selectedSupplier.name : '' }));
            }
        } else if (name === "categoryId") {
            if (value === "add_new") setShowAddCategory(true);
            else {
                const selectedCategory = (categories || []).find(c => c && c.id === value);
                setFormData(prev => ({ ...prev, categoryId: value, categoryName: selectedCategory ? selectedCategory.name : '' }));
            }
        } else {
            setFormData(prev => ({ ...prev, [name]: value }));
        }
    };
    
    const handleImageChange = (e) => {
        if (e.target.files && e.target.files[0]) {
            const reader = new FileReader();
            reader.onloadend = () => setFormData(prev => ({ ...prev, imageUrl: reader.result }));
            reader.readAsDataURL(e.target.files[0]);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            const { id, ...dataToSave } = formData;
            Object.assign(dataToSave, custom.payload());
            dataToSave.taxRate = Number(dataToSave.taxRate);
            if (product?.id && !ITBIS_RATES.includes(dataToSave.taxRate) && dataToSave.taxRate === productRate(product)) delete dataToSave.taxRate;
            const byId = Object.fromEntries(products.map((p) => [p.id, p]));
            const badQuantity = () => kitComponents.find((r) => quantityError({ quantity: r.quantity, allowFractions: !!byId[r.componentId]?.allowFractions }));
            // Igual que los empaques: solo se reescriben los precios por categoría si se tocaron.
            const priceRows = () => (categoryPricesTouched ? {
                categoryPrices: categoryPrices.filter(r => isCompletePriceRow(r, packagings)).map(({ category, packagingId, minQuantity, price }) => ({
                    category, packagingId: packagingId || null, minQuantity: Number(minQuantity), price: Number(price),
                })),
            } : {});
            if (isService) {
                const d = Number(durationMinutes);
                if (!Number.isInteger(d) || d < 5 || d > 600) { setDurationError('La duración va de 5 a 600 minutos'); return; }
                setDurationError('');
                if (badQuantity()) { toast.error('Revisa las cantidades de los materiales.'); return; }
                delete dataToSave.stock;
                await onSave({ ...dataToSave, isService: true, durationMinutes: d, allowFractions: false, ...priceRows(),
                    components: kitComponents.map(({ componentId, quantity }) => ({ componentId, quantity: Number(quantity) })) });
                return;
            }
            if (isKit) {
                if (kitComponents.length === 0) { toast.error('Agrega al menos un componente al kit.'); return; }
                if (badQuantity()) { toast.error('Revisa las cantidades de los componentes.'); return; }
            }
            // En edición la existencia no se toca aquí (se cambia con Ajustar stock, por almacén).
            if (product?.id) delete dataToSave.stock;
            const lots = tracksLots && !isKit;
            if (lots && !product?.id && Number(dataToSave.stock) > 0) {
                if (!initialLot.code.trim() || !initialLot.expiresAt) { toast.error('Indica el lote y el vencimiento de la existencia inicial.'); return; }
                dataToSave.initialLot = { code: initialLot.code.trim(), expiresAt: initialLot.expiresAt };
            }
            // En edición solo se manda si cambió; el servidor decide si se puede apagar
            if (product?.id ? lots !== !!product.tracksLots : lots) dataToSave.tracksLots = lots;
            // Solo se mandan los empaques si se tocaron o el producto es nuevo: editar otro campo no los reescribe.
            if (!isKit && (packagingsTouched || !product?.id)) {
                dataToSave.packagings = packagings.map(({ id: pid, name, factor, unitCode, barcode, salePrice }) => ({
                    ...(pid ? { id: pid } : {}), name: String(name).trim(), factor: Number(factor), unitCode,
                    barcode: String(barcode ?? '').trim(),
                    salePrice: salePrice === '' || salePrice == null ? null : Number(salePrice),
                }));
            }
            if (isKit) {
                dataToSave.isKit = true;
                dataToSave.allowFractions = false; // un kit se vende por unidades enteras
                if (!product?.id) dataToSave.stock = 0; // un kit nuevo no lleva existencia propia
                dataToSave.components = kitComponents.map(({ componentId, quantity }) => ({ componentId, quantity: Number(quantity) }));
            }
            await onSave({ ...dataToSave, ...priceRows() });
        } finally {
            setIsLoading(false);
        }
    };

    const handleNewSupplierSave = async (supplierData) => {
        try {
            const result = await api.post('/suppliers', { ...supplierData, status: 'active' });
            setFormData(prev => ({ ...prev, supplierId: result.id, supplierName: supplierData.name }));
            setShowAddSupplier(false);
            onSupplierAdded?.();
        } catch (error) {
            console.error('Error al crear proveedor:', error);
            toast.error('No se pudo crear el proveedor');
            throw error;
        }
    };

    const handleNewCategorySave = async () => {
        if (!newCategoryName.trim()) return;
        const newCategory = { name: newCategoryName.trim() };
        
        const promise = api.post('/categories', newCategory).then((result) => {
            setFormData(prev => ({ ...prev, categoryId: result.id, categoryName: newCategory.name }));
            setShowAddCategory(false);
            setNewCategoryName('');
            onCategoryAdded?.();
        });

        toast.promise(promise, {
            loading: 'Guardando categoría...',
            success: '¡Categoría guardada!',
            error: 'No se pudo guardar.'
        });
    };

    const handleDeleteCategory = async () => {
        if (!confirmDeleteCategory) return;
        const promise = api.delete(`/categories/${confirmDeleteCategory.id}`);

        await toast.promise(promise, {
            loading: 'Eliminando categoría...',
            success: '¡Categoría eliminada!',
            error: 'No se pudo eliminar.'
        });
        setConfirmDeleteCategory(null);
    };

    return (
        <>
            <div className={fullPage ? 'w-full' : 'fixed inset-0 modal-backdrop flex items-center justify-center z-50 p-4'}>
                <div className={fullPage ? 'modal-panel p-6 w-full' : 'modal-panel p-6 w-full max-w-md max-h-[90vh] overflow-y-auto'}>
                    <FormPageHeader fullPage={fullPage} title={product?.id ? 'Modificar Producto' : 'Nuevo Producto Base'} onClose={onClose} />
                    <form onSubmit={handleSubmit} className="space-y-5 sm:space-y-6 [container-type:inline-size]">
                        <div>
                            <label className="block text-ink-soft mb-1">Nombre</label>
                            <input type="text" name="name" value={formData.name} onChange={handleChange} className="input-base" required />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div><label className="block text-ink-soft mb-1">Precio Compra</label><input type="number" name="purchasePrice" value={formData.purchasePrice} onChange={handleChange} className="input-base" required={!isKit && !isService} min="0" step="any" /></div>
                            <div>
                                <label className="block text-ink-soft mb-1">Precio de venta (sin ITBIS)</label>
                                <input type="number" name="salePrice" value={formData.salePrice} onChange={handleChange} className="input-base" required min="0" step="0.01" />
                                <p className="text-xs text-ink-muted mt-1">{(() => { const rate = productRate(formData); return rate > 0 ? `Con ITBIS: ${formatCurrency(round2((Number(formData.salePrice) || 0) * (1 + rate / 100)), currency)}` : 'Exento'; })()}</p>
                            </div>
                        </div>
                        {!isService && <div className="grid grid-cols-2 gap-4">
                            {!isKit && (product?.id ? (
                                <div>
                                    <span className="block text-ink-soft mb-1">Existencia total</span>
                                    <p className="font-mono font-bold">{formatQty(Number(product.stock) || 0, formData.allowFractions ? unitOf(formData.unit).abbr : '')}</p>
                                </div>
                            ) : <div>
                                <label htmlFor="stock" className="block text-ink-soft mb-1">Existencia inicial</label>
                                <input id="stock" type="number" name="stock" value={formData.stock} onChange={handleChange} className="input-base" required min="0" step={formData.allowFractions ? '0.01' : '1'} />
                                <p className="text-xs text-ink-muted mt-1">Entra a tu almacén de trabajo.</p>
                            </div>)}
                            <div>
                                <label className="block text-ink-soft mb-1">Alerta Stock Mínimo</label>
                                <input type="number" name="stockThreshold" value={formData.stockThreshold} onChange={handleChange} className="input-base" required min="0" step={formData.allowFractions ? '0.01' : '1'} />
                            </div>
                        </div>}

                        {product?.id && !isKit && !isService && (hasVariants ? (
                            <p className="text-xs text-ink-muted">La existencia de este producto se maneja por variante.</p>
                        ) : (
                            <div>
                                {stockRows === null ? <p className="text-sm text-ink-muted">Cargando existencia por almacén…</p>
                                    : stockRows === false ? <p className="text-sm text-ink-muted" role="alert">No se pudo cargar la existencia por almacén.</p>
                                    : stockPlaces.length > 0 && (
                                <table className="w-full text-sm" aria-label="Existencia por almacén">
                                    <thead><tr className="text-left text-ink-muted"><th>Almacén</th><th className="text-right">Existencia</th></tr></thead>
                                    <tbody>{stockPlaces.map((w) => <tr key={w.id}><td>{w.name}</td><td className="text-right font-mono">{formatQty(qtyIn(w.id), formData.allowFractions ? unitOf(formData.unit).abbr : '')}</td></tr>)}</tbody>
                                </table>
                                )}
                                <p className="text-xs text-ink-muted mt-1">Para cambiarla usa Ajustar stock.</p>
                            </div>
                        ))}

                        <div className="grid max-w-5xl items-start gap-x-6 gap-y-5 [@container(min-width:24rem)]:grid-cols-2 [@container(min-width:46rem)]:grid-cols-[repeat(4,minmax(0,13rem))] [@container(min-width:46rem)]:justify-between">
                            <div className="min-w-0">
                                <label htmlFor="unit" className="mb-2 block text-sm font-medium text-ink-soft">Unidad base</label>
                                <select id="unit" name="unit" value={formData.unit} onChange={handleChange} className="input-base">
                                    {BASE_UNITS.map(u => <option key={u.code} value={u.code}>{u.label} ({u.abbr})</option>)}
                                </select>
                            </div>
                            <div className="min-w-0">
                                <label htmlFor="product-supplierId" className="mb-2 block text-sm font-medium text-ink-soft">Proveedor</label>
                                <select id="product-supplierId" name="supplierId" value={formData.supplierId} onChange={handleChange} className="input-base">
                                    <option value="">-- Sin Proveedor --</option>
                                    {(suppliers || []).filter(s => s && s.id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    <option value="add_new" className="font-bold text-brand-600">+ Añadir Nuevo Proveedor</option>
                                </select>
                            </div>
                            <div className="min-w-0">
                                <label htmlFor="product-itbis" className="mb-2 block text-sm font-medium text-ink-soft">Impuestos</label>
                                <select id="product-itbis" aria-label="ITBIS" name="taxRate" className="input-base" value={formData.taxRate} onChange={handleChange}>
                                    <option value={18}>ITBIS 18%</option>
                                    <option value={16}>ITBIS 16%</option>
                                    <option value={0}>Exento de ITBIS</option>
                                    {!ITBIS_RATES.includes(Number(formData.taxRate)) && <option value={formData.taxRate}>ITBIS {formData.taxRate}% (guardado)</option>}
                                </select>
                            </div>
                            <div className="min-w-0">
                                <label htmlFor="product-categoryId" className="mb-2 block text-sm font-medium text-ink-soft">Categoría</label>
                                <div className="flex items-center gap-2">
                                    <select id="product-categoryId" name="categoryId" value={formData.categoryId} onChange={handleChange} className="input-base">
                                        <option value="">-- Sin Categoría --</option>
                                        {(categories || []).filter(c => c && c.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        <option value="add_new" className="font-bold text-brand-600">+ Añadir Nueva Categoría</option>
                                    </select>
                                    <Button type="button" variant="secondary" size="sm" onClick={() => setShowManageCategories(true)} title="Gestionar Categorías"><Settings size={20} /></Button>
                                </div>
                            </div>
                        </div>

                        {showAddCategory && (
                            <div className="p-3 border rounded-lg bg-surface-muted">
                                <label className="block text-sm font-medium text-ink-soft">Nombre de la Nueva Categoría</label>
                                <div className="mt-1 flex gap-2">
                                    <input type="text" value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} className="input-base" placeholder="Ej: Tazas Personalizadas"/>
                                    <Button type="button" variant="primary" size="sm" onClick={handleNewCategorySave}><Check size={20}/></Button>
                                    <Button type="button" variant="secondary" size="sm" onClick={() => setShowAddCategory(false)}><X size={20}/></Button>
                                </div>
                            </div>
                        )}

                        <div className="grid max-w-5xl items-start gap-x-8 gap-y-4 py-2 [@container(min-width:30rem)]:grid-cols-2">
                            {!isKit && !isService && <label className="flex items-start gap-2 text-sm text-ink-soft">
                                <input type="checkbox" className="mt-0.5" checked={formData.allowFractions} onChange={(e) => setFormData(prev => ({ ...prev, allowFractions: e.target.checked }))} />
                                Permite fracciones (vender por peso o medida)
                            </label>}

                            {!isKit && !isService && (
                                <div>
                                    <label className="flex items-start gap-2 text-sm text-ink-soft">
                                        <input type="checkbox" className="mt-0.5" checked={tracksLots} onChange={(e) => setTracksLots(e.target.checked)} />
                                        Controla lotes y vencimiento
                                    </label>
                                    {tracksLots && !product?.id && Number(formData.stock) > 0 && (
                                        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
                                            <input aria-label="Lote inicial" placeholder="Lote inicial" className="input-base" value={initialLot.code} onChange={(e) => setInitialLot({ ...initialLot, code: e.target.value })} />
                                            <input aria-label="Vencimiento del lote inicial" type="date" className="input-base" value={initialLot.expiresAt} onChange={(e) => setInitialLot({ ...initialLot, expiresAt: e.target.value })} />
                                        </div>
                                    )}
                                </div>
                            )}

                            <div>
                                <label className="flex items-start gap-2 text-sm text-ink-soft">
                                    <input type="checkbox" className="mt-0.5" checked={isService} disabled={!!product?.isService || isKit}
                                        onChange={(e) => setIsService(e.target.checked)} />
                                    Es un servicio
                                </label>
                                {isService && !!product?.id && !product.isService && Number(formData.stock) > 0 && <p role="alert" className="text-sm text-danger-600 mt-1">Este producto tiene existencia; déjala en 0 (ajuste de inventario) para convertirlo en servicio.</p>}
                                {isService && <div className="mt-2 space-y-3">
                                    <div>
                                        <label htmlFor="durationMinutes" className="block text-ink-soft mb-1">Duración (minutos)</label>
                                        <input id="durationMinutes" type="number" min="5" max="600" step="1" className="input-base" value={durationMinutes}
                                            aria-invalid={!!durationError} onChange={(e) => setDurationMinutes(e.target.value)} />
                                        {durationError && <p role="alert" className="text-sm text-danger-600 mt-1">{durationError}</p>}
                                    </div>
                                    <div>
                                        <h4 className="block text-ink-soft mb-1">Materiales (opcional)</h4>
                                        <KitComponentsEditor value={kitComponents} onChange={setKitComponents} products={products} kitId={product?.id} label="material" />
                                    </div>
                                </div>}
                            </div>

                            {!isService && <div>
                                <label className="flex items-start gap-2 text-sm text-ink-soft">
                                    <input type="checkbox" className="mt-0.5" checked={isKit} disabled={!!product?.isKit} onChange={(e) => setIsKit(e.target.checked)} />
                                    Es un kit (combo)
                                </label>
                                {isKit && !!product?.id && !product.isKit && Number(formData.stock) > 0 && <p role="alert" className="text-sm text-danger-600 mt-1">Este producto tiene existencia; déjala en 0 (ajuste de inventario) para convertirlo en kit.</p>}
                                {isKit && !product?.isKit && packagings.length > 0 && <p role="alert" className="text-sm text-danger-600 mt-1">Este producto tiene empaques; quítalos para convertirlo en kit.</p>}
                                {isKit && <div className="mt-2">
                                    <h4 className="block text-ink-soft mb-1">Componentes</h4>
                                    <KitComponentsEditor value={kitComponents} onChange={setKitComponents} products={products} kitId={product?.id} />
                                </div>}
                            </div>}
                            <label className="flex items-start gap-2 text-sm text-ink-soft">
                                <input type="checkbox" className="mt-0.5" checked={formData.iscIncluded}
                                    onChange={(e) => setFormData(prev => ({ ...prev, iscIncluded: e.target.checked }))} />
                                ISC incluido en el costo
                            </label>
                        </div>

                        <div className="grid items-start gap-6 lg:gap-8 [@container(min-width:43rem)]:grid-cols-2">
                            {!isKit && !isService && <section aria-labelledby="product-packagings-title" className="min-w-0 rounded-xl border border-line p-4 sm:p-5">
                                <h4 id="product-packagings-title" className="mb-4 text-sm font-semibold text-ink">Empaques</h4>
                                <PackagingsEditor value={packagings} onChange={(v) => { setPackagings(v); setPackagingsTouched(true); }}
                                    baseUnitAbbr={unitOf(formData.unit).abbr} basePrice={Number(formData.salePrice) || 0} />
                            </section>}

                            <section aria-labelledby="product-category-prices-title" className="min-w-0 rounded-xl border border-line p-4 sm:p-5">
                                <h4 id="product-category-prices-title" className="mb-4 text-sm font-semibold text-ink">Precios por categoría de cliente</h4>
                                <CategoryPricesEditor value={categoryPrices} onChange={(v) => { setCategoryPrices(v); setCategoryPricesTouched(true); }}
                                    categories={customerCategories?.length ? customerCategories : ['General', 'VIP', 'Mayorista']}
                                    packagings={packagings} baseUnitLabel={unitOf(formData.unit).label} />
                            </section>
                        </div>

                        <div>
                            <label htmlFor="imageUrl" className="block text-ink-soft mb-1">Imagen de Muestra</label>
                            <input type="file" id="imageUrl" name="imageUrl" onChange={handleImageChange} className="input-base" accept="image/*" />
                            {formData.imageUrl && <img src={formData.imageUrl} alt="Preview" className="mt-4 w-24 h-24 object-cover rounded-md"/>}
                        </div>
                        <CustomRecordFields model={custom} />
                        <div className="flex flex-col sm:flex-row gap-2 sm:justify-end pt-4">
                            <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                            <Button type="submit" disabled={isLoading} className="w-28">
                                {isLoading ? <Loader2 className="animate-spin" /> : 'Guardar'}
                            </Button>
                        </div>
                    </form>
                </div>
            </div>

            {showManageCategories && !confirmDeleteCategory && <ManageCategoriesModal 
                onClose={() => setShowManageCategories(false)} 
                categories={categories}
                handleDeleteCategory={(cat) => setConfirmDeleteCategory(cat)}
                isMasterUser={isMasterUser}
            />}
            
            <ConfirmationModal 
                show={!!confirmDeleteCategory}
                onClose={() => setConfirmDeleteCategory(null)}
                onConfirm={handleDeleteCategory}
                title="Eliminar Categoría"
                message={`¿Estás seguro de que quieres eliminar la categoría "${confirmDeleteCategory?.name}"? Esta acción es permanente.`}
            />

            {showAddSupplier && <SupplierModal customFieldDefinitions={customFieldDefinitions} onSave={handleNewSupplierSave} isQuickAdd={true} onClose={() => setShowAddSupplier(false)} supplier={{}} />}
        </>
    );
};

export default ProductModal;
