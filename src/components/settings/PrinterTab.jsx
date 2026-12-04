// Impresora de tickets: modo de impresión y nombre de la impresora
import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';
import { DEVICE_PRINTER_KEY, resolvePrinterName } from '../../utils/printer.js';

const pick = (p) => {
    const printing = { mode: 'html', printerName: '', ...(p.cash?.printing || {}) };
    return { ...printing, printerName: resolvePrinterName(printing.printerName) }; // este equipo primero
};

const PrinterTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [printing, setPrinting, markSaved] = useDraft(profile, pick, setDirty);
    const isMasterUser = canEdit;
    const [systemPrinters, setSystemPrinters] = useState([]);

    useEffect(() => {
        if (window?.electronAPI?.getPrinters && isMasterUser) {
            window.electronAPI.getPrinters().then(list => setSystemPrinters(list || []));
        }
    }, [isMasterUser]);

    // La impresora se guarda en este equipo; el valor de la empresa queda como predeterminado (no se pisa)
    const save = () => {
        try { localStorage.setItem(DEVICE_PRINTER_KEY, printing.printerName || ''); } catch { /* sin storage */ }
        return saveSettings(
            // cash se guarda entero: se conservan las cajas y la tolerancia
            { cash: { tolerance: 0, requireSupervisorBeyondTolerance: true, registers: [], ...(profile?.cash || {}), printing: { ...printing, printerName: profile?.cash?.printing?.printerName || '' } } },
            { onSaved, onDone: markSaved }
        );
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

                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-1 dark:text-slate-300">Nombre de la impresora</label>
                        {systemPrinters.length > 0 ? (
                            <select aria-label="Nombre de la impresora"
                                className="input-base"
                                value={printing.printerName || ''}
                                onChange={(e) => isMasterUser && setPrinting({ ...printing, printerName: e.target.value })}
                                disabled={!isMasterUser}
                            >
                                <option value="">-- Usar predeterminada del sistema --</option>
                                {systemPrinters.map(p => <option key={p} value={p}>{p}</option>)}
                            </select>
                        ) : (
                            <input aria-label="Nombre de la impresora"
                                className="input-base"
                                value={printing.printerName || ''}
                                onChange={(e) => isMasterUser && setPrinting({ ...printing, printerName: e.target.value })}
                                disabled={!isMasterUser}
                                placeholder="Introduce el nombre exacto de la impresora térmica"
                            />
                        )}
                    </div>
                </div>

                {isMasterUser && (
                    <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                        <Button onClick={save} className="flex items-center gap-2">
                            <Save size={16} /> Guardar impresora
                        </Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default PrinterTab;
