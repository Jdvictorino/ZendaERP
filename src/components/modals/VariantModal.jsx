import React, { useState, useEffect } from 'react';
import { Trash2, Palette, X, Pencil } from 'lucide-react';
import { products as productsApi } from '../../api/client.js';
import toast from 'react-hot-toast';
import { formatCurrency } from '../../utils/formatCurrency.js';
import { formatQty, unitOf } from '../../utils/units.js';
import Button from '../ui/Button.jsx';
import { PLACEHOLDER_IMG } from '../../utils/placeholderImage.js';
import { confirmDialog } from '../../utils/confirmDialog.jsx';

const HEX = /^#[0-9a-fA-F]{6}$/;
const EMPTY = { name: '', color: '#000000', imageUrl: '', purchasePrice: 0, salePrice: 0, stock: 0 };

const VariantModal = ({ product, onClose, companyProfile, role }) => {
    const [form, setForm] = useState(EMPTY);
    const [editingId, setEditingId] = useState(null);
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [variants, setVariants] = useState([]);
    const [variantsLoading, setVariantsLoading] = useState(true);
    const currency = companyProfile?.currency || 'USD';
    const canDelete = role === 'admin' || role === 'manager';
    const unitAbbr = product.allowFractions ? unitOf(product.unit).abbr : '';

    useEffect(() => {
        const loadVariants = async () => {
            if (!product?.id) return;
            setVariantsLoading(true);
            try {
                const result = await productsApi.getVariants(product.id);
                setVariants(result.data || []);
            } catch (err) {
                console.error('Error cargando variantes:', err);
                toast.error('Error cargando variantes');
            } finally {
                setVariantsLoading(false);
            }
        };
        loadVariants();
    }, [product?.id]);

    const handleChange = (e) => {
        const { name, value } = e.target;
        setForm(prev => ({ ...prev, [name]: value }));
        setError('');
    };

    const handleImageChange = (e) => {
        if (e.target.files && e.target.files[0]) {
            const reader = new FileReader();
            reader.onloadend = () => setForm(prev => ({ ...prev, imageUrl: reader.result }));
            reader.readAsDataURL(e.target.files[0]);
        }
    };

    const reset = () => { setForm(EMPTY); setEditingId(null); setError(''); };

    const startEdit = (v) => {
        setEditingId(v.id);
        setError('');
        setForm({
            name: v.name, color: v.attributes?.color || '#000000', imageUrl: v.imageUrl || '',
            purchasePrice: v.purchasePrice ?? 0, salePrice: v.salePrice ?? 0, stock: 0,
        });
    };

    const validate = () => {
        if (!form.name.trim()) return 'El nombre es obligatorio';
        if (!(parseFloat(form.salePrice) > 0)) return 'El precio de venta debe ser mayor que 0';
        if (!HEX.test(form.color)) return 'El color debe ser un hex válido (#RRGGBB)';
        return '';
    };

    const handleSaveVariant = async (e) => {
        e.preventDefault();
        const problem = validate();
        setError(problem);
        if (problem) return;
        setIsLoading(true);
        try {
            const existing = variants.find(v => v.id === editingId);
            const variantData = {
                name: form.name.trim(),
                imageUrl: form.imageUrl,
                purchasePrice: parseFloat(form.purchasePrice) || 0,
                salePrice: parseFloat(form.salePrice) || 0,
                attributes: { ...(existing?.attributes || {}), color: form.color.toLowerCase() },
            };
            if (editingId) {
                const updated = await productsApi.updateVariant(product.id, editingId, variantData);
                setVariants(prev => prev.map(v => (v.id === editingId ? { ...v, ...updated } : v)));
                toast.success('¡Variante actualizada!');
            } else {
                // con lotes, la existencia entra por Ajustar stock
                if (!product.tracksLots) variantData.stock = (product.allowFractions ? parseFloat(form.stock) : parseInt(form.stock, 10)) || 0;
                const created = await productsApi.createVariant(product.id, variantData);
                setVariants(prev => [created, ...prev]);
                toast.success('¡Variante guardada con éxito!');
            }
            reset();
        } catch (err) {
            console.error('Error guardando variante:', err);
            toast.error([400, 409].includes(err.status) && err.message ? err.message : 'No se pudo guardar la variante.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleDeleteVariant = async (variantId) => {
        if (!(await confirmDialog('¿Eliminar esta variante?', { confirmText: 'Eliminar' }))) return;
        try {
            await productsApi.deleteVariant(product.id, variantId);
            toast.success('¡Variante eliminada!');
            setVariants(prev => prev.filter(v => v.id !== variantId));
            if (editingId === variantId) reset();
        } catch (err) {
            console.error('Error eliminando variante:', err);
            toast.error('No se pudo eliminar.');
        }
    };

    const colorOk = HEX.test(form.color);

    return (
        <div className="fixed inset-0 modal-backdrop flex items-center justify-center z-50 p-4">
            <div className="modal-panel p-4 sm:p-6 w-full max-w-4xl max-h-[90vh] flex flex-col">
                <div className="flex justify-between items-center mb-4 border-b border-line dark:border-gray-700 pb-4">
                    <div>
                        <h3 className="text-lg font-semibold text-ink dark:text-gray-100 flex items-center gap-2"><Palette /> Variantes de color</h3>
                        <p className="text-ink-soft dark:text-gray-400">{product.name}</p>
                    </div>
                    <button onClick={onClose} aria-label="Cerrar" className="modal-close"><X size={18} /></button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 flex-1 overflow-y-auto">
                    <div className="p-4 border border-line dark:border-gray-700 rounded-lg">
                        <h4 className="text-lg font-semibold mb-4 text-ink dark:text-gray-100">{editingId ? 'Editar variante' : 'Añadir variante'}</h4>
                        <form onSubmit={handleSaveVariant} className="space-y-4" noValidate>
                            <img src={form.imageUrl || PLACEHOLDER_IMG} alt="Previsualización" className="w-32 h-32 object-cover rounded-lg mx-auto mb-2"/>
                            <input type="file" accept="image/*" aria-label="Imagen (opcional)" onChange={handleImageChange} className="text-sm w-full" />
                            <input name="name" aria-label="Nombre del color" value={form.name} onChange={handleChange} placeholder="Nombre del color (ej. Rojo)" className="input-base" />
                            <div className="flex items-center gap-3">
                                <input type="color" aria-label="Selector de color" value={colorOk ? form.color.toLowerCase() : '#000000'} onChange={(e) => handleChange({ target: { name: 'color', value: e.target.value } })} className="h-11 w-14 p-1 rounded-lg border border-line dark:border-gray-700 bg-surface cursor-pointer" />
                                <input name="color" aria-label="Color (hex)" value={form.color} onChange={handleChange} placeholder="#RRGGBB" maxLength={7} className="input-base font-mono" />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <input type="number" name="purchasePrice" value={form.purchasePrice} onChange={handleChange} placeholder="Precio de compra" aria-label="Precio de compra" className="input-base" step="0.01" min="0" />
                                <input type="number" name="salePrice" value={form.salePrice} onChange={handleChange} placeholder="Precio de venta (sin ITBIS)" aria-label="Precio de venta (sin ITBIS)" className="input-base" step="0.01" min="0" />
                            </div>
                            {!editingId && (product.tracksLots
                                ? <p className="text-sm text-ink-soft dark:text-gray-400">La existencia de esta variante se carga con Ajustar stock, con su lote</p>
                                : <input type="number" name="stock" value={form.stock} onChange={handleChange} placeholder="Existencia inicial (va a tu almacén de trabajo)" aria-label="Existencia inicial" className="input-base" step={product.allowFractions ? '0.01' : '1'} min="0" />)}
                            {editingId && <p className="text-sm text-ink-soft dark:text-gray-400">La existencia se cambia con Ajustar stock, eligiendo la variante</p>}
                            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                            <div className="flex gap-2">
                                <Button type="submit" disabled={isLoading} className="flex-1 min-h-[44px]">
                                    {isLoading ? 'Guardando...' : (editingId ? 'Guardar cambios' : 'Añadir variante')}
                                </Button>
                                {editingId && <Button type="button" variant="secondary" onClick={reset} className="min-h-[44px]">Cancelar</Button>}
                            </div>
                        </form>
                    </div>

                    <div className="p-4 border border-line dark:border-gray-700 rounded-lg overflow-y-auto">
                        <h4 className="text-lg font-semibold mb-4 text-ink dark:text-gray-100">Variantes existentes</h4>
                        {variantsLoading && <p className="text-ink-soft dark:text-gray-400">Cargando variantes...</p>}
                        {!variantsLoading && variants.length === 0 && <p className="text-ink-soft dark:text-gray-400">Este producto aún no tiene variantes</p>}
                        <div className="space-y-3">
                            {variants.map(variant => (
                                <div key={variant.id} className="flex items-center gap-3 p-2 border border-line dark:border-gray-700 rounded-lg">
                                    {variant.imageUrl && <img src={variant.imageUrl} alt={variant.name} className="w-12 h-12 object-cover rounded-md" />}
                                    {variant.attributes?.color && <span role="img" aria-label={`Color ${variant.attributes.color}`} className="w-6 h-6 shrink-0 rounded-full border border-line dark:border-gray-600" style={{ backgroundColor: variant.attributes.color }} />}
                                    <div className="flex-1 min-w-0">
                                        <p className="font-semibold text-ink dark:text-gray-100 truncate">{variant.name}</p>
                                        <p className="text-sm text-ink-soft dark:text-gray-400">Venta (sin ITBIS): {formatCurrency(variant.salePrice, currency)} | Existencia: {formatQty(variant.stock || 0, unitAbbr)}</p>
                                    </div>
                                    <Button variant="ghost" onClick={() => startEdit(variant)} aria-label={`Editar ${variant.name}`} title="Editar" className="min-h-[44px] min-w-[44px]">
                                        <Pencil size={18} />
                                    </Button>
                                    {canDelete && (
                                        <Button variant="ghost" onClick={() => handleDeleteVariant(variant.id)} aria-label={`Eliminar ${variant.name}`} title="Eliminar" className="min-h-[44px] min-w-[44px] text-red-600 hover:text-red-700 dark:text-red-400">
                                            <Trash2 size={18} />
                                        </Button>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default VariantModal;
