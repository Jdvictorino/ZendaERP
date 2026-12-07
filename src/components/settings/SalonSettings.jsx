// Servicios y turnos: activar el módulo de salón, turno propio de los barberos, QR de entrada y quién está presente
import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import QRCode from 'react-qr-code';
import { Save } from 'lucide-react';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings } from './saveSettings.js';
import { warehouses, salon } from '../../api/client.js';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import { webBase } from '../../utils/webBase.js';

const SALON_TYPES = ['salon', 'barberia'];
const pick = (p) => ({ salon: { enabled: !!p.salon?.enabled, barberOwnShift: !!p.salon?.barberOwnShift } });

const Toggle = ({ label, checked, onChange, disabled, hint }) => (
    <div className="flex items-start gap-3">
        <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
            className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'}`}>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-5' : 'translate-x-1'}`} />
        </button>
        <div>
            <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{label}</span>
            {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
        </div>
    </div>
);

const BranchQr = ({ branch, canEdit, onNewToken }) => {
    const [busy, setBusy] = useState(false);
    const card = useRef(null);
    // Solo se imprime esta tarjeta: la regla de index.css oculta lo demás mientras body lleva printing-qr
    const print = () => {
        const done = () => { document.body.classList.remove('printing-qr'); card.current?.setAttribute('data-print-qr', ''); };
        document.body.classList.add('printing-qr');
        card.current.setAttribute('data-print-qr', 'active');
        window.addEventListener('afterprint', done, { once: true });
        window.print();
    };
    const regenerate = async () => {
        if (!(await confirmDialog('El código impreso dejará de servir. ¿Generar otro?', { title: 'Generar otro código', confirmText: 'Generar otro código' }))) return;
        setBusy(true);
        try { onNewToken(branch.id, (await salon.regenerateStaffQr(branch.id)).staffQrToken); }
        catch (e) { toast.error(e?.message || 'No se pudo generar el código.'); } finally { setBusy(false); }
    };
    return (
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800" data-print-qr="" ref={card}>
            <div className="rounded-lg bg-white p-2"><QRCode value={`${webBase()}/entrada/${branch.staffQrToken}`} size={112} /></div>
            <div className="space-y-2">
                <p className="font-medium text-slate-900 dark:text-slate-100">{branch.name}</p>
                <p className="hidden print:block">Escanea para marcar tu entrada</p>
                <div className="flex flex-wrap gap-2 print:hidden">
                    <Button variant="secondary" onClick={print}>Imprimir</Button>
                    {canEdit && <Button variant="secondary" disabled={busy} onClick={regenerate}>Generar otro código</Button>}
                </div>
            </div>
        </div>
    );
};

// canEdit: administrador (ajustes y "Generar otro código"). canClosePresence: administrador o gerente, como el servidor.
const SalonSettings = ({ profile, canEdit, canClosePresence, onSaved, setDirty }) => {
    const [formData, setFormData, markSaved] = useDraft(profile, pick, setDirty);
    const [touchedOwn, setTouchedOwn] = useState(false); // el servidor solo guarda barberOwnShift si cambia
    const [branches, setBranches] = useState([]);
    const [present, setPresent] = useState([]);
    const show = SALON_TYPES.includes(profile.businessType) || !!profile.salon?.enabled;

    const loadPresence = useCallback(() => salon.presence().then((r) => setPresent(r.data || [])).catch(() => {}), []);
    useEffect(() => {
        if (!show) return;
        warehouses.list().then((r) => setBranches((r.branches || []).filter((b) => b.isActive !== false && b.staffQrToken))).catch(() => {});
        loadPresence();
    }, [show, loadPresence]);

    const set = (key, value) => { if (key === 'barberOwnShift') setTouchedOwn(true); setFormData({ salon: { ...formData.salon, [key]: value } }); };
    const save = () => saveSettings(
        { salon: { enabled: formData.salon.enabled, ...(touchedOwn && { barberOwnShift: formData.salon.barberOwnShift }) } },
        { onSaved, onDone: () => { markSaved(); setTouchedOwn(false); } }
    );
    const newToken = (id, staffQrToken) => setBranches((bs) => bs.map((b) => (b.id === id ? { ...b, staffQrToken } : b)));
    const closePresence = async (p) => {
        if (!(await confirmDialog('Se marcará su salida ahora. Si tiene su turno de caja abierto, ciérralo en Turnos de caja. ¿Cerrar la presencia?', { title: 'Cerrar presencia', confirmText: 'Cerrar presencia' }))) return;
        try { await salon.closePresence(p.id); setPresent((l) => l.filter((x) => x.id !== p.id)); } catch (e) { toast.error(e?.message || 'No se pudo cerrar la presencia.'); }
    };

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Servicios y turnos</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Para salones y barberías: servicios con duración y barberos con su propio turno.</p>
                </div>
                <Toggle label="Activar servicios y turnos" checked={formData.salon.enabled} disabled={!canEdit} onChange={() => set('enabled', !formData.salon.enabled)} />
                {show && (
                    <>
                        <Toggle label="Cada barbero cuadra su propio dinero" checked={formData.salon.barberOwnShift} disabled={!canEdit}
                            onChange={() => set('barberOwnShift', !formData.salon.barberOwnShift)}
                            hint="Se enciende sola al crear el segundo barbero; luego puedes apagarla" />
                        <section className="space-y-3">
                            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Código de entrada de los barberos</h4>
                            {branches.map((b) => <BranchQr key={b.id} branch={b} canEdit={canEdit} onNewToken={newToken} />)}
                        </section>
                        <section className="space-y-3">
                            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Presentes ahora</h4>
                            {present.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">Nadie ha marcado su entrada.</p>}
                            {present.map((p) => (
                                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                                    <span className="text-sm text-slate-800 dark:text-slate-200">{`${p.user?.firstName || ''} ${p.user?.lastName || ''}`.trim()} · {p.branch?.name}</span>
                                    {canClosePresence && <Button variant="secondary" onClick={() => closePresence(p)}>Cerrar presencia</Button>}
                                </div>
                            ))}
                        </section>
                    </>
                )}
                {canEdit && (
                    <div className="flex justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
                        <Button onClick={save} className="flex items-center gap-2"><Save size={16} /> Guardar</Button>
                    </div>
                )}
            </CardBody>
        </Card>
    );
};

export default SalonSettings;
