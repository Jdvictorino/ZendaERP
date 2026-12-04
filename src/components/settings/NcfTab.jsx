// Talonarios NCF: secuencias manuales impresas (se guardan con su propia ruta)
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Settings, AlertTriangle } from 'lucide-react';
import { settings as settingsApi } from '../../api/client.js';
import NcfModal from '../modals/NcfModal.jsx';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';

const buildNcfSummary = (sequences = []) => {
    const summary = {};
    sequences.forEach(seq => {
        const code = seq.code?.toLowerCase();
        if (!code) return;
        summary[`${code}_prefix`] = seq.prefix || seq.code;
        summary[`${code}_sequence_next`] = Number(seq.next || seq.start || 1);
        summary[`${code}_range_end`] = Number(seq.end || 0);
    });
    return summary;
};

const todayRD = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date());
const isExpired = (seq, today) => !['B02', 'B04'].includes(seq.code) && !!seq.expiresAt && today > seq.expiresAt;

/** Talonarios activos con menos de 10 disponibles, agotados o vencidos (end = 0 es sin límite: no avisa por cantidad). */
export const ncfAlerts = (sequences = [], today = todayRD()) => sequences
    .filter(seq => seq.active)
    .filter(seq => {
        const end = Number(seq.end || 0);
        const remaining = end - Number(seq.next || seq.start || 1) + 1;
        return (end > 0 && remaining < 10) || isExpired(seq, today);
    });

const NcfTab = ({ profile, canEdit, onSaved }) => {
    const [showNcfModal, setShowNcfModal] = useState(false);
    const ncfSequences = profile?.ncfSequences || [];
    const alertSequences = ncfAlerts(ncfSequences);

    const handleSaveNcf = async (sentSequences) => {
        try {
            // El servidor devuelve las secuencias con el contador real (nunca retrocede uno ya usado)
            const saved = await settingsApi.updateNcf(sentSequences);
            const newSequences = saved?.ncfSequences || sentSequences;
            if (onSaved) onSaved({ ncfSequences: newSequences, ncf: buildNcfSummary(newSequences) });
            toast.success('Secuencias NCF actualizadas');
        } catch (error) {
            console.error('Error al guardar secuencias NCF:', error);
            toast.error('Error al guardar secuencias NCF');
            throw error;
        }
    };

    return (
        <div className="space-y-6">
            <Card>
                <CardBody className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Talonarios NCF</h3>
                        <p className="text-sm text-slate-500 dark:text-slate-400">Configura prefijos, límites de inicio y fin de secuencias impresas en papel.</p>
                    </div>
                    <Button variant="secondary" onClick={() => setShowNcfModal(true)} className="flex items-center gap-2">
                        <Settings size={16} /> Configurar secuencias NCF
                    </Button>
                </CardBody>
            </Card>

            {alertSequences.length > 0 && (
                <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900/60 dark:bg-amber-950/20">
                    <CardBody className="flex flex-col gap-3">
                        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-semibold">
                            <AlertTriangle size={18} />
                            <span>Talonarios por agotarse o vencidos (menos de 10 disponibles)</span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {alertSequences.map(seq => {
                                const remaining = Number(seq.end || 0) - Number(seq.next || seq.start || 1) + 1;
                                const exhausted = Number(seq.next || 0) > Number(seq.end || 0);
                                const expired = isExpired(seq, todayRD());
                                return (
                                    <div key={seq.code} className="rounded-xl border border-amber-200 bg-surface p-3 text-xs dark:border-amber-800/40 dark:bg-slate-900">
                                        <p className="font-semibold text-slate-900 dark:text-slate-100">{seq.name}</p>
                                        <div className="mt-1 text-ink-muted space-y-0.5">
                                            <p>Próximo NCF: <span className="font-mono text-slate-800 dark:text-slate-300 font-semibold">{seq.prefix}{String(seq.next).padStart(8, '0')}</span></p>
                                            <p>Rango fin: <span className="font-mono text-slate-600 dark:text-slate-400">{seq.prefix}{String(seq.end).padStart(8, '0')}</span></p>
                                        </div>
                                        <p className={`mt-2 font-semibold ${exhausted ? 'text-red-600' : 'text-amber-600'}`}>
                                            {expired ? 'Secuencia vencida' : exhausted ? 'Secuencia agotada' : `${remaining} comprobantes disponibles`}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    </CardBody>
                </Card>
            )}

            <Card>
                <CardBody className="overflow-x-auto">
                    <table className="w-full min-w-[700px] text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600 dark:bg-slate-900/60 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                            <tr>
                                <th className="p-3">Comprobante DGII</th>
                                <th className="p-3">Prefijo</th>
                                <th className="p-3 text-right">Inicio</th>
                                <th className="p-3 text-right">Fin</th>
                                <th className="p-3 text-right">Siguiente</th>
                                <th className="p-3">Vence</th>
                                <th className="p-3">Estado</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {ncfSequences.length > 0 ? (
                                ncfSequences.map(seq => {
                                    const remaining = Number(seq.end || 0) - Number(seq.next || seq.start || 1) + 1;
                                    const expired = isExpired(seq, todayRD());
                                    const exhausted = Number(seq.next || 0) > Number(seq.end || 0) || expired;
                                    return (
                                        <tr key={seq.code} className="hover:bg-slate-50/40 dark:hover:bg-slate-900/10">
                                            <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">{seq.name}</td>
                                            <td className="p-3 font-mono text-xs font-bold text-ink-muted">{seq.prefix}</td>
                                            <td className="p-3 text-right">{seq.start}</td>
                                            <td className="p-3 text-right">{seq.end}</td>
                                            <td className="p-3 text-right font-bold text-brand-600 dark:text-brand-400">{seq.next}</td>
                                            <td className="p-3 text-xs">{['B02', 'B04'].includes(seq.code) ? 'No vence' : seq.expiresAt ? seq.expiresAt.split('-').reverse().join('/') : 'Sin registrar'}</td>
                                            <td className="p-3">
                                                <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                                    exhausted
                                                        ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'
                                                        : seq.active
                                                            ? 'bg-success-100 text-success-700 dark:bg-success-950/40 dark:text-success-400'
                                                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                                }`}>
                                                    {expired ? 'Vencida' : exhausted ? 'Agotado' : seq.active ? 'Activo' : 'Inactivo'}
                                                </span>
                                                <p className="mt-1 text-xs text-slate-400 font-medium">
                                                    {remaining > 0 ? `${remaining} disponibles` : 'Renovar secuencia'}
                                                </p>
                                            </td>
                                        </tr>
                                    );
                                })
                            ) : (
                                <tr>
                                    <td colSpan={7} className="text-center p-6 text-slate-400 font-medium text-xs">
                                        No hay secuencias registradas. Haz clic en "Configurar secuencias NCF" para inicializarlas.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </CardBody>
            </Card>

            {showNcfModal && (
                <NcfModal
                    companyProfile={profile}
                    onClose={() => setShowNcfModal(false)}
                    onSave={handleSaveNcf}
                    isMasterUser={canEdit}
                />
            )}
        </div>
    );
};

export default NcfTab;
