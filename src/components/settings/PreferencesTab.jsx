// Preferencias: divisa, personalizar productos y sonidos
import React from 'react';
import toast from 'react-hot-toast';
import { Save, Volume2 } from 'lucide-react';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';

const pick = (p) => ({
    currency: p.currency || 'USD',
    allowCustomization: p.allowCustomization ?? true,
    inventory: { expiryWarningDays: p.inventory?.expiryWarningDays ?? 30 },
    notifications: { ...(p.notifications || {}), sound: { enabled: true, volume: 0.7, ...(p.notifications?.sound || {}) } },
});

const PreferencesTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [formData, setFormData, markSaved] = useDraft(profile, pick, setDirty);
    const soundSettings = formData.notifications.sound;
    const isMasterUser = canEdit;

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Preferencias</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Elige la moneda e implementa reglas de interacción del catálogo.</p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-2 dark:text-slate-300">Divisa principal</label>
                        <select aria-label="Divisa principal"
                            name="currency"
                            value={formData.currency}
                            onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                            className="input-base"
                            disabled={!isMasterUser}
                        >
                            <option value="DOP">Peso Dominicano (DOP)</option>
                            <option value="USD">Dólar Americano (USD)</option>
                            <option value="EUR">Euro (EUR)</option>
                        </select>
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-2 dark:text-slate-300">Personalizar productos</label>
                        <div className="flex items-center gap-3 mt-3">
                            <button
                                type="button"
                                onClick={() => isMasterUser && setFormData({ ...formData, allowCustomization: !formData.allowCustomization })}
                                disabled={!isMasterUser}
                                role="switch" aria-checked={!!formData.allowCustomization} aria-label="Personalizar productos"
                                className={`relative inline-flex items-center h-6 rounded-full w-11 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${formData.allowCustomization ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'}`}
                            >
                                <span className={`inline-block w-5 h-5 bg-white rounded-full shadow-sm transform transition-transform ${formData.allowCustomization ? 'translate-x-5' : 'translate-x-1'}`} />
                            </button>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">Ver el botón "Personalizar" en las tarjetas de producto de venta directa.</span>
                        </div>
                    </div>
                </div>

                <div>
                    <label htmlFor="expiry-days" className="block text-slate-700 text-sm font-medium mb-2 dark:text-slate-300">Avisar antes del vencimiento (días)</label>
                    <input id="expiry-days" type="number" min="1" max="365" step="1" className="input-base w-32" disabled={!isMasterUser}
                        value={formData.inventory.expiryWarningDays}
                        onChange={(e) => setFormData({ ...formData, inventory: { expiryWarningDays: e.target.value === '' ? '' : Number(e.target.value) } })} />
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Los lotes que vencen dentro de estos días salen como "por vencer". Entre 1 y 365.</p>
                </div>

                <div className="border-t border-slate-100 pt-4 dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between">
                        <div>
                            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sonidos de notificación</h4>
                            <p className="text-xs text-slate-500 dark:text-slate-400">Emite alertas audibles en las operaciones de éxito y error.</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                if (!isMasterUser) return;
                                setFormData(prev => ({
                                    ...prev,
                                    notifications: { ...prev.notifications, sound: { ...soundSettings, enabled: !soundSettings.enabled } }
                                }));
                            }}
                            disabled={!isMasterUser}
                            role="switch" aria-checked={!!soundSettings.enabled} aria-label="Sonidos de notificación"
                            className={`relative inline-flex items-center h-6 rounded-full w-11 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${soundSettings.enabled ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'}`}
                        >
                            <span className={`inline-block w-5 h-5 bg-white rounded-full shadow-sm transform transition-transform ${soundSettings.enabled ? 'translate-x-5' : 'translate-x-1'}`} />
                        </button>
                    </div>

                    {soundSettings.enabled && (
                        <div className="space-y-2">
                            <div className="flex items-center gap-3">
                                <Volume2 className="text-slate-400" size={16} />
                                <input
                                    type="range"
                                    aria-label="Volumen de notificaciones"
                                    min="0"
                                    max="100"
                                    value={Math.round((soundSettings.volume ?? 0.7) * 100)}
                                    onChange={(e) => {
                                        if (!isMasterUser) return;
                                        const val = Number(e.target.value) / 100;
                                        setFormData(prev => ({
                                            ...prev,
                                            notifications: { ...prev.notifications, sound: { ...soundSettings, volume: val } }
                                        }));
                                    }}
                                    disabled={!isMasterUser}
                                    className="flex-1 accent-brand-600"
                                />
                                <span className="w-12 text-sm text-slate-600 dark:text-slate-300 text-right font-medium">{Math.round((soundSettings.volume ?? 0.7) * 100)}%</span>
                            </div>
                        </div>
                    )}
                </div>

                {isMasterUser && (
                    <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                        <Button onClick={() => { const d = formData.inventory.expiryWarningDays; if (!Number.isInteger(d) || d < 1 || d > 365) return toast.error('Los días de aviso deben ser un número entero entre 1 y 365.'); saveSettings(formData, { onSaved, onDone: markSaved }); }} className="flex items-center gap-2">
                            <Save size={16} /> Guardar preferencias
                        </Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default PreferencesTab;
