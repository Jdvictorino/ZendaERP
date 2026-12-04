// Cajas y terminales: tolerancia, permiso de supervisor y cajas registradas
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Save, Plus, Trash } from 'lucide-react';
import api from '../../api/client.js';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';

// Clave interna estable por fila (no se guarda): escribir el código no remonta la fila
let keySeq = 0;
const newKey = () => `reg-${++keySeq}`;

const pick = (p) => ({
    tolerance: p.cash?.tolerance ?? 0,
    requireSupervisorBeyondTolerance: p.cash?.requireSupervisorBeyondTolerance ?? true,
    registers: (p.cash?.registers || []).map((r) => ({ ...r, _key: newKey() })),
});

const RegistersTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [cash, setCash, markSaved] = useDraft(profile, pick, setDirty);
    const isMasterUser = canEdit;
    const [branchList, setBranchList] = useState([]);
    useEffect(() => { api.warehouses.list().then((r) => setBranchList((r?.branches || []).filter((b) => b.isActive))).catch(() => {}); }, []);

    const setRegisters = (regs) => setCash({ ...cash, registers: regs });
    const savedIds = new Set((profile?.cash?.registers || []).map((r) => r.id)); // los turnos usan estos códigos
    const save = () => {
        const ids = (cash.registers || []).map((r) => String(r.id || '').trim().toLowerCase());
        if (ids.some((id) => !id)) return toast.error('Cada caja necesita un código');
        if (new Set(ids).size !== ids.length) return toast.error('Dos cajas tienen el mismo código');
        // cash se guarda entero: se conserva la impresora y lo demás que ya tenía
        return saveSettings(
            { cash: { printing: { mode: 'html', printerName: '' }, ...(profile?.cash || {}), ...cash, registers: cash.registers.map(({ _key, ...r }) => r) } },
            { onSaved, onDone: markSaved }
        );
    };
    const nextCode = () => {
        const used = new Set((cash.registers || []).map((r) => r.id));
        let n = Math.max(0, ...[...used].map((id) => Number(/^REG-(\d+)$/.exec(id || '')?.[1] || 0))) + 1;
        while (used.has(`REG-${n}`)) n++;
        return `REG-${n}`;
    };

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Cajas y terminales</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Establece tolerancias financieras y registra las terminales de facturación.</p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-1 dark:text-slate-300">Tolerancia de cierre</label>
                        <input aria-label="Tolerancia de cierre"
                            type="number"
                            step="0.01"
                            className="input-base"
                            value={cash.tolerance}
                            onChange={(e) => isMasterUser && setCash({ ...cash, tolerance: Number(e.target.value || 0) })}
                            disabled={!isMasterUser}
                        />
                        <p className="text-xs text-ink-muted mt-1">Margen máximo aceptable en cuadres de caja antes de disparar avisos.</p>
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-medium mb-1 dark:text-slate-300">Permiso de supervisor</label>
                        <div className="flex items-center gap-3 mt-3">
                            <button
                                type="button"
                                onClick={() => isMasterUser && setCash({ ...cash, requireSupervisorBeyondTolerance: !cash.requireSupervisorBeyondTolerance })}
                                disabled={!isMasterUser}
                                role="switch" aria-checked={!!cash.requireSupervisorBeyondTolerance} aria-label="Requerir supervisor fuera de tolerancia"
                                className={`relative inline-flex items-center h-6 rounded-full w-11 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${cash.requireSupervisorBeyondTolerance ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'}`}
                            >
                                <span className={`inline-block w-5 h-5 bg-white rounded-full shadow-sm transform transition-transform ${cash.requireSupervisorBeyondTolerance ? 'translate-x-5' : 'translate-x-1'}`} />
                            </button>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">Requerir PIN supervisor si se excede la tolerancia.</span>
                        </div>
                    </div>
                </div>

                <div className="border-t border-slate-100 pt-4 dark:border-slate-800 space-y-4">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cajas y terminales registradas</h4>
                    <div className="space-y-3">
                        {(cash.registers || []).map((r, idx) => (
                            <div key={r._key} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center rounded-lg border border-slate-100 p-3 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/30">
                                <input aria-label="Código de la terminal (ej. REG-1)"
                                    className="input-base md:col-span-2"
                                    placeholder="Código de la terminal (ej. REG-1)"
                                    value={r.id || ''}
                                    onChange={(e) => {
                                        if (!isMasterUser) return;
                                        const regs = [...(cash.registers || [])];
                                        regs[idx] = { ...regs[idx], id: e.target.value };
                                        setRegisters(regs);
                                    }}
                                    disabled={!isMasterUser || savedIds.has(r.id)}
                                    title={savedIds.has(r.id) ? 'El código de una caja guardada no se puede cambiar' : undefined}
                                />
                                <input aria-label="Nombre de la terminal"
                                    className="input-base md:col-span-2"
                                    placeholder="Nombre de la terminal"
                                    value={r.name || ''}
                                    onChange={(e) => {
                                        if (!isMasterUser) return;
                                        const regs = [...(cash.registers || [])];
                                        regs[idx] = { ...regs[idx], name: e.target.value };
                                        setRegisters(regs);
                                    }}
                                    disabled={!isMasterUser}
                                />
                                {branchList.length > 1 && (
                                    <select aria-label="Sucursal de la caja" className="input-base md:col-span-5" value={r.branchId || ''} disabled={!isMasterUser}
                                        onChange={(e) => {
                                            const regs = [...(cash.registers || [])];
                                            regs[idx] = { ...regs[idx], branchId: e.target.value || null };
                                            setRegisters(regs);
                                        }}>
                                        <option value="">Sucursal: Principal</option>
                                        {branchList.map((b) => <option key={b.id} value={b.id}>{`Sucursal: ${b.name}`}</option>)}
                                    </select>
                                )}
                                <div className="flex items-center justify-between px-1">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            id={`reg-enabled-${idx}`}
                                            checked={!!r.enabled}
                                            onChange={(e) => {
                                                if (!isMasterUser) return;
                                                const regs = [...(cash.registers || [])];
                                                regs[idx] = { ...regs[idx], enabled: !!e.target.checked };
                                                setRegisters(regs);
                                            }}
                                            disabled={!isMasterUser}
                                            className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
                                        />
                                        <label htmlFor={`reg-enabled-${idx}`} className="text-xs text-slate-500 dark:text-slate-400 font-medium">Activo</label>
                                    </div>
                                    {isMasterUser && (
                                        <button
                                            type="button"
                                            aria-label={`Quitar ${r.id || 'caja'}`}
                                            className="text-red-500 hover:text-red-700 text-xs font-semibold p-1"
                                            onClick={() => {
                                                const regs = [...(cash.registers || [])];
                                                regs.splice(idx, 1);
                                                setRegisters(regs);
                                            }}
                                        >
                                            <Trash size={14} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}

                        {isMasterUser && (
                            <button
                                type="button"
                                className="inline-flex items-center gap-1 text-xs text-brand-600 font-semibold hover:text-brand-800 mt-2"
                                onClick={() => setRegisters([...(cash.registers || []), { id: nextCode(), name: '', enabled: true, _key: newKey() }])}
                            >
                                <Plus size={14} /> Añadir caja/terminal
                            </button>
                        )}
                    </div>
                </div>

                {isMasterUser && (
                    <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                        <Button onClick={save} className="flex items-center gap-2">
                            <Save size={16} /> Guardar cajas
                        </Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default RegistersTab;
