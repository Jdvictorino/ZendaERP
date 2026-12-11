// Fila del salón en la caja: una columna por barbero, "Primero libre", citas con barbero ausente y lo que falta por cobrar
import React, { useState } from 'react';
import { CHARGE_KEY, ticketServicesLabel } from '../../utils/salonModule.js';
import toast from 'react-hot-toast';
import { useApi } from '../../hooks/useApi.js';
import { salon } from '../../api/client.js';
import Button from '../../components/ui/Button.jsx';
import Modal from '../../components/ui/Modal.jsx';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import { badgeClass } from '../../components/ui/Badge.jsx';
import NewSalonTicketModal from './NewSalonTicketModal.jsx';

const field = 'input-base w-full';


const TicketCard = ({ t, onStart, onChange, onCancel, onNoShow }) => (
    <li className="rounded-lg border border-line bg-surface p-3 text-sm text-ink space-y-2">
        <div className="flex items-start justify-between gap-2">
            <p><b>{t.label}</b> · {t.customerName}</p>
            {t.late && <span className={badgeClass('warning', 'sm')}>Atrasada</span>}
        </div>
        <p className="text-xs text-ink-muted">{ticketServicesLabel(t)}</p>
        {t.waitMinutes != null && <p className="text-xs text-ink-muted">Espera: {t.waitMinutes} min</p>}
        <div className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => onStart(t)}>Empezar</Button>
            <Button size="sm" variant="secondary" onClick={() => onChange(t)}>Cambiar barbero</Button>
            <Button size="sm" variant="ghost" onClick={() => onCancel(t)}>Cancelar</Button>
            <Button size="sm" variant="ghost" onClick={() => onNoShow(t)}>No vino</Button>
        </div>
    </li>
);

// Elegir barbero: para cambiarlo o para empezar un turno de "primero libre"
const BarberModal = ({ ask, barbers, onClose, onDone }) => {
    const [barberId, setBarberId] = useState('');
    if (!ask) return null;
    const start = ask.mode === 'start';
    const go = async () => {
        try {
            if (start) await salon.startTicket(ask.ticket.id, { barberId });
            else await salon.updateTicket(ask.ticket.id, { barberId: barberId || null });
            onDone();
        } catch (e) { toast.error(e?.message || 'No se pudo guardar.'); }
    };
    return (
        <Modal isOpen onClose={onClose} title={start ? `Empezar ${ask.ticket.label}` : `Cambiar barbero de ${ask.ticket.label}`} size="sm">
            <label className="block text-sm text-ink">Barbero
                <select className={field} value={barberId} onChange={(e) => setBarberId(e.target.value)}>
                    <option value="">{start ? 'Elige un barbero' : 'Primero libre'}</option>
                    {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
            </label>
            <div className="mt-4 flex justify-end"><Button disabled={start && !barberId} onClick={go}>{start ? 'Empezar' : 'Guardar'}</Button></div>
        </Modal>
    );
};

export default function QueueView({ setView, currentUserProfile }) {
    const { data: q, error, refetch } = useApi('/salon/queue', { pollingInterval: 10000 });
    const [showNew, setShowNew] = useState(false);
    const [ask, setAsk] = useState(null);
    const barbers = (q?.barbers || []).filter((b) => b.present);
    // El servidor deja cancelar uno en servicio o terminado solo a admin y gerente
    const manager = !!currentUserProfile?.isAdmin || ['admin', 'manager'].includes(currentUserProfile?.role);

    const act = (fn) => async (t) => {
        try { await fn(t); refetch(); } catch (e) { toast.error(e?.message || 'No se pudo hacer el cambio.'); }
    };
    const start = (t) => (t.barberId ? act((x) => salon.startTicket(x.id))(t) : setAsk({ mode: 'start', ticket: t }));
    const sure = (text, status) => async (t) => {
        if (await confirmDialog(`${text} ${t.label} · ${t.customerName}.`, { title: text, confirmText: text })) await act((x) => salon.updateTicket(x.id, { status }))(t);
    };
    const cancel = sure('Cancelar el turno', 'cancelled');
    const noShow = sure('Marcar como "No vino"', 'no_show');
    const finish = act((t) => salon.finishTicket(t.id));
    const change = (t) => setAsk({ mode: 'change', ticket: t });
    const charge = (t) => { sessionStorage.setItem(CHARGE_KEY, t.id); setView?.('orders'); };
    const actions = { onStart: start, onChange: change, onCancel: cancel, onNoShow: noShow };
    const done = () => { setAsk(null); setShowNew(false); refetch(); };

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-semibold text-ink">Fila</h2>
                <Button onClick={() => setShowNew(true)}>Anotar cliente</Button>
            </div>
            {error && !q && <p role="alert" className="text-sm text-danger-600 dark:text-danger-400">No se pudo cargar la fila.</p>}
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {(q?.barbers || []).map((b) => (
                    <section key={b.id} className="rounded-xl border border-line bg-surface-muted p-3 space-y-2" aria-label={b.name}>
                        <h3 className="font-semibold text-ink">{b.name}{!b.present && <span className="ml-2 text-xs font-normal text-ink-muted">Ausente</span>}</h3>
                        {b.inService && (
                            <div className="rounded-lg bg-brand-50 p-3 text-sm text-ink dark:bg-brand-950/40">
                                <p>En curso: <b>{b.inService.label}</b> · {b.inService.customerName}</p>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                    <Button size="sm" onClick={() => finish(b.inService)}>Terminar</Button>
                                    {manager && <Button size="sm" variant="ghost" onClick={() => cancel(b.inService)}>Cancelar</Button>}
                                </div>
                            </div>
                        )}
                        <ul className="space-y-2">{b.queue.map((t) => <TicketCard key={t.id} t={t} {...actions} />)}</ul>
                    </section>
                ))}
                <section className="rounded-xl border border-line bg-surface-muted p-3 space-y-2" aria-label="Primero libre">
                    <h3 className="font-semibold text-ink">Primero libre</h3>
                    <ul className="space-y-2">{(q?.unassigned || []).map((t) => <TicketCard key={t.id} t={t} {...actions} />)}</ul>
                </section>
            </div>
            {(q?.absentAppointments || []).length > 0 && (
                <section className="space-y-2">
                    <h3 className="font-semibold text-ink">Citas con barbero ausente</h3>
                    <ul className="space-y-2">
                        {q.absentAppointments.map((t) => (
                            <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-sm text-ink">
                                <span><b>{t.label}</b> · {t.customerName} · <span className="text-xs text-ink-muted">{ticketServicesLabel(t)}</span></span>
                                <Button size="sm" variant="secondary" onClick={() => change(t)}>Cambiar barbero</Button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            <section className="space-y-2">
                <h3 className="font-semibold text-ink">Por cobrar</h3>
                {(q?.toCharge || []).length === 0 && <p className="text-sm text-ink-muted">No hay turnos por cobrar.</p>}
                <ul className="space-y-2">
                    {(q?.toCharge || []).map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-sm text-ink">
                            <span><b>{t.label}</b> · {t.customerName} · <span className="text-xs text-ink-muted">{ticketServicesLabel(t)}</span></span>
                            <div className="flex flex-wrap gap-1.5">
                                <Button size="sm" onClick={() => charge(t)}>Cobrar en caja</Button>
                                {manager && <Button size="sm" variant="ghost" onClick={() => cancel(t)}>Cancelar</Button>}
                            </div>
                        </li>
                    ))}
                </ul>
            </section>
            {showNew && <NewSalonTicketModal barbers={barbers} onClose={() => setShowNew(false)} onDone={done} />}
            {ask && <BarberModal key={`${ask.mode}:${ask.ticket.id}`} ask={ask} barbers={barbers} onClose={() => setAsk(null)} onDone={done} />}
        </div>
    );
}
