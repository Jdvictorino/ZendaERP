// Impresora de tickets: modo de impresión y nombre de la impresora
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Save } from 'lucide-react';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';
import { DEVICE_PRINTER_KEY } from '../../utils/printer.js';

const pick = (p) => ({ mode: 'html', printerName: '', ...(p.cash?.printing || {}) });

const readDevice = () => { try { return localStorage.getItem(DEVICE_PRINTER_KEY) || ''; } catch { return ''; } };

// Lista de impresoras del sistema si la app las da; si no, texto libre
const PrinterField = ({ label, value, onChange, disabled, systemPrinters, emptyLabel, hint }) => (
    <div>
        <label className="block text-slate-700 text-sm font-medium mb-1 dark:text-slate-300">{label}</label>
        {systemPrinters.length > 0 ? (
            <select aria-label={label} className="input-base" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
                <option value="">{emptyLabel}</option>
                {systemPrinters.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
        ) : (
            <input aria-label={label} className="input-base" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
                placeholder="Introduce el nombre exacto de la impresora térmica" />
        )}
        {hint && <p className="text-xs text-ink-muted mt-1">{hint}</p>}
    </div>
);

const PrinterTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [printing, setPrinting, markSaved] = useDraft(profile, pick, setDirty);
    const isMasterUser = canEdit;
    const [device, setDevice] = useState(readDevice);
    const [systemPrinters, setSystemPrinters] = useState([]);

    useEffect(() => {
        if (window?.electronAPI?.getPrinters) {
            window.electronAPI.getPrinters().then(list => setSystemPrinters(list || []));
        }
    }, []);

    // La impresora de este equipo es solo de este equipo (localStorage): no pide permisos. Vacía = usar la de la empresa.
    const save = async () => {
        try { localStorage.setItem(DEVICE_PRINTER_KEY, device.trim()); } catch { /* sin storage */ }
        // Solo printing: el servidor lo completa con las cajas guardadas. Sin cambios de empresa no hay PUT.
        if (!isMasterUser || JSON.stringify(printing) === JSON.stringify(pick(profile || {}))) {
            markSaved(); toast.success('Impresora de este equipo guardada'); return;
        }
        await saveSettings({ cash: { printing } }, { onSaved, onDone: markSaved });
    };

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Impresora de tickets</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Configura la impresión térmica de los tickets de venta.</p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-1 dark:text-slate-300">Modo de impresión</label>
                        <select aria-label="Modo de impresión"
                            className="input-base"
                            value={printing.mode || 'html'}
                            onChange={(e) => isMasterUser && setPrinting({ ...printing, mode: e.target.value })}
                            disabled={!isMasterUser}
                        >
                            <option value="html">HTML (estándar del navegador)</option>
                            <option value="escpos">ESC/POS (impresión térmica directa)</option>
                        </select>
                    </div>

                    <PrinterField label="Impresora de este equipo" value={device} systemPrinters={systemPrinters}
                        emptyLabel="-- Usar la de la empresa --" hint="Esta opción se guarda solo en este equipo"
                        onChange={(v) => { setDevice(v); setDirty?.(true); }} />

                    <PrinterField label="Impresora predeterminada de la empresa" value={printing.printerName || ''} systemPrinters={systemPrinters}
                        emptyLabel="-- Usar predeterminada del sistema --" disabled={!isMasterUser}
                        onChange={(v) => isMasterUser && setPrinting({ ...printing, printerName: v })} />
                </div>

                <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                    <Button onClick={save} className="flex items-center gap-2">
                        <Save size={16} /> Guardar impresora
                    </Button>
                </div>
            </CardBody>
        </Card>
    );
};

export default PrinterTab;
