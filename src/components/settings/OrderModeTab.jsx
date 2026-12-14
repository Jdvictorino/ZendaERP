// Modo de pedidos: tienda craft o distribuidor (los modos disponibles los da la licencia)
import React from 'react';
import { Save } from 'lucide-react';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';

const labels = { craft: 'Tienda craft', distributor: 'Distribuidor', restaurant: 'Restaurante' };
const pick = (p) => ({ orderMode: p.orderMode || 'craft' });

const OrderModeTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [formData, setFormData, markSaved] = useDraft(profile, pick, setDirty);
    const isMasterUser = canEdit;
    const availableOrderModes = profile?.availableOrderModes || ['craft'];

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Modo de pedidos</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Controla cómo opera la lógica de empaque y distribución del comercio.</p>
                </div>

                <div className="space-y-4">
                    {availableOrderModes.length > 1 ? (
                        <div className="space-y-3">
                            <span className="text-sm text-slate-700 font-medium dark:text-slate-300">Elige el flujo de facturación activo:</span>
                            <div className="flex flex-wrap gap-2 max-w-md">
                                {availableOrderModes.map(mode => (
                                    <button
                                        key={mode}
                                        type="button"
                                        aria-pressed={formData.orderMode === mode}
                                        disabled={!isMasterUser}
                                        onClick={() => setFormData(prev => ({ ...prev, orderMode: mode }))}
                                        className={`flex-1 min-w-[150px] px-4 py-3 rounded-xl border text-sm font-semibold transition-all shadow-sm ${
                                            formData.orderMode === mode
                                                ? 'bg-brand-600 border-brand-600 text-white dark:bg-brand-700'
                                                : 'bg-surface border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-400'
                                        }`}
                                    >
                                        {labels[mode] || mode}
                                    </button>
                                ))}
                            </div>
                            <p className="text-xs text-slate-400 mt-2">
                                El modo Craft habilita despacho directo e inventario unificado. El modo Distribuidor agrega flujos logísticos.
                            </p>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/40 p-4 border border-slate-100 dark:border-slate-800">
                            <div className="flex items-center gap-3">
                                <span className="text-sm text-slate-700 font-medium dark:text-slate-300">Modo de pedidos activo:</span>
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-400">
                                    {labels[formData.orderMode] || formData.orderMode}
                                </span>
                            </div>
                            <span className="text-xs text-ink-muted mt-1">El propietario de la licencia SaaS administra la disponibilidad de los modos de negocio avanzados.</span>
                        </div>
                    )}
                </div>

                {isMasterUser && (
                    <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                        <Button onClick={() => saveSettings({ orderMode: formData.orderMode }, { onSaved, onDone: markSaved })} className="flex items-center gap-2">
                            <Save size={16} /> Guardar modo de pedidos
                        </Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default OrderModeTab;
