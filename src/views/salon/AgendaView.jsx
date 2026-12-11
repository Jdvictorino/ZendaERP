// Agenda del día por barbero, con franjas de 15 minutos o una lista en móvil.
import React, { useEffect, useState } from 'react';
import { ticketServicesLabel } from '../../utils/salonModule.js';
import toast from 'react-hot-toast';
import { useApi } from '../../hooks/useApi.js';
import { salon } from '../../api/client.js';
import Button from '../../components/ui/Button.jsx';
import Modal from '../../components/ui/Modal.jsx';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import { badgeClass } from '../../components/ui/Badge.jsx';
import NewSalonTicketModal, { appointmentIso } from './NewSalonTicketModal.jsx';

const field = 'input-base w-full';
const START_HOUR = 7;
const END_HOUR = 21;
const SLOT = 15; // minutos por franja
const SLOT_PX = 20;
const ANY = 'any'; // columna de las citas sin barbero

const pad = (n) => String(n).padStart(2, '0');
// El negocio opera en hora de República Dominicana (UTC-4, sin horario de verano), sin importar la zona de la PC
const RD_MS = 4 * 3600000;
const rd = (d) => new Date(+d - RD_MS);
const hhmm = (d) => { const r = rd(d); return `${pad(r.getUTCHours())}:${pad(r.getUTCMinutes())}`; };
const minutesInDay = (date) => {
    const local = rd(date);
    return local.getUTCHours() * 60 + local.getUTCMinutes();
};
const slotTime = (index, start) => {
    const minute = start + index * SLOT;
    return pad(Math.floor(minute / 60)) + ':' + pad(minute % 60);
};
const todayKey = () => rd(new Date()).toISOString().slice(0, 10);
const useWide = () => {
    const query = () => window.matchMedia?.('(min-width: 768px)');
    const [wide, setWide] = useState(() => query()?.matches ?? true);
    useEffect(() => {
        const mq = query();
        if (!mq?.addEventListener) return undefined;
        const on = () => setWide(mq.matches);
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);
    return wide;
};

const BarberSelect = ({ value, onChange, barbers }) => (
    <label className="block">Barbero
        <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Cualquiera</option>
            {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
    </label>
);

// Una cita: el estado y, si sigue en espera, Mover / Cancelar / No vino
const AppointmentModal = ({ t, date, barbers, onClose, onDone, onSure }) => {
    const [moving, setMoving] = useState(false);
    const [time, setTime] = useState(hhmm(new Date(t.scheduledAt)));
    const [barberId, setBarberId] = useState(t.barberId || '');
    const waiting = t.status === 'waiting';
    const move = async () => {
        try { await salon.updateTicket(t.id, { scheduledAt: appointmentIso(date, time), barberId: barberId || null }); onDone(); }
        catch (e) { toast.error(e?.message || 'No se pudo mover la cita.'); }
    };
    return (
        <Modal isOpen onClose={onClose} title={`${t.label} · ${t.customerName}`} size="sm">
            <div className="space-y-3 text-sm text-ink">
                <p>{hhmm(new Date(t.scheduledAt))} · {t.durationMinutes} min · {ticketServicesLabel(t)}</p>
                {t.late && <span className={badgeClass('warning', 'sm')}>Atrasada</span>}
                {!waiting && <p className="text-ink-muted">Esta cita ya no se puede cambiar.</p>}
                {waiting && !moving && (
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setMoving(true)}>Mover</Button>
                        <Button size="sm" variant="ghost" onClick={() => onSure('Cancelar el turno', 'cancelled', t)}>Cancelar</Button>
                        <Button size="sm" variant="ghost" onClick={() => onSure('Marcar como "No vino"', 'no_show', t)}>No vino</Button>
                    </div>
                )}
                {waiting && moving && (
                    <>
                        <label className="block">Hora<input type="time" step={SLOT * 60} className={field} value={time} onChange={(e) => setTime(e.target.value)} /></label>
                        <BarberSelect value={barberId} onChange={setBarberId} barbers={barbers} />
                        <div className="flex justify-end"><Button onClick={move}>Mover cita</Button></div>
                    </>
                )}
            </div>
        </Modal>
    );
};

// Las citas conectadas por un solapamiento comparten el ancho de su grupo.
const layLanes = (appointments) => {
    const placed = [];
    let group = [];
    let laneEnds = [];
    let groupEnd = -Infinity;
    const flushGroup = () => {
        placed.push(...group.map((item) => ({ ...item, lanes: laneEnds.length })));
        group = [];
        laneEnds = [];
    };
    for (const ticket of appointments) {
        const start = Date.parse(ticket.scheduledAt);
        if (start >= groupEnd) flushGroup();
        const end = start + ticket.durationMinutes * 60000;
        const available = laneEnds.findIndex((laneEnd) => laneEnd <= start);
        const lane = available === -1 ? laneEnds.length : available;
        laneEnds[lane] = end;
        groupEnd = Math.max(groupEnd, end);
        group.push({ t: ticket, lane });
    }
    flushGroup();
    return placed;
};

const Block = ({ t, onOpen, lane, lanes, gridStart, gridEnd }) => {
    const start = new Date(t.scheduledAt);
    const minute = minutesInDay(start);
    const top = (minute - gridStart) * SLOT_PX / SLOT;
    const height = Math.min(gridEnd - minute, t.durationMinutes) * SLOT_PX / SLOT;
    const tone = t.late ? 'border-warning-500 bg-warning-50 dark:bg-warning-950/40' : 'border-brand-500 bg-brand-50 dark:bg-brand-950/40';
    return (
        <button type="button" onClick={() => onOpen(t)} aria-label={`${t.label} ${t.customerName} ${hhmm(start)}`}
            className={`absolute z-10 overflow-hidden rounded border-l-4 px-1.5 text-left text-xs leading-tight text-ink ${tone}`}
            style={{ top, height, left: `calc(${(lane * 100) / lanes}% + 4px)`, width: `calc(${100 / lanes}% - 8px)` }}>
            <b>{t.customerName}</b> {ticketServicesLabel(t)}
        </button>
    );
};

export default function AgendaView() {
    const [date, setDate] = useState(todayKey);
    const { data: q, error, refetch } = useApi('/salon/queue', { params: { date }, pollingInterval: 10000 });
    const [creating, setCreating] = useState(null);
    const [open, setOpen] = useState(null);
    const wide = useWide();
    const barbers = q?.branchBarbers || [];
    const columns = [...barbers.map((b) => ({ ...b })), { id: ANY, name: 'Cualquiera' }];
    const appts = (q?.appointments || []).filter((ticket) => ticket.scheduledAt);
    const window = appts.reduce((range, ticket) => {
        const start = minutesInDay(new Date(ticket.scheduledAt));
        return {
            start: Math.min(range.start, Math.floor(start / 60) * 60),
            end: Math.max(range.end, Math.min(1440, Math.ceil((start + ticket.durationMinutes) / 60) * 60)),
        };
    }, { start: START_HOUR * 60, end: END_HOUR * 60 });
    const slots = (window.end - window.start) / SLOT;
    const of = (col) => appts.filter((t) => (col.id === ANY ? !t.barberId : t.barberId === col.id)).sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
    const done = () => { setCreating(null); setOpen(null); refetch(); };
    const sure = async (text, status, t) => {
        if (!await confirmDialog(`${text} ${t.label} · ${t.customerName}.`, { title: text, confirmText: text })) return;
        try { await salon.updateTicket(t.id, { status }); done(); } catch (e) { toast.error(e?.message || 'No se pudo hacer el cambio.'); }
    };
    const newAt = (col, time) => setCreating({ time, barberId: col.id === ANY ? '' : col.id });

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 className="text-xl font-semibold text-ink">Agenda</h2>
                <label className="text-sm text-ink">Fecha<input type="date" className="input-base ml-2" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
            </div>
            {error && !q && <p role="alert" className="text-sm text-danger-600 dark:text-danger-400">No se pudo cargar la agenda.</p>}
            {wide ? (
                <div className="overflow-auto rounded-xl border border-line bg-surface">
                    <div className="flex min-w-max">
                        <div className="w-14 shrink-0 text-xs text-ink-muted">
                            <div className="h-9" />
                            {Array.from({ length: slots }, (_, i) => <div key={i} style={{ height: SLOT_PX }} className="pr-1 text-right">{i % 4 === 0 ? slotTime(i, window.start) : ''}</div>)}
                        </div>
                        {columns.map((col) => (
                            <section key={col.id} aria-label={col.name} className="w-44 shrink-0 border-l border-line">
                                <h3 className="flex h-9 items-center justify-center text-sm font-semibold text-ink">{col.name}</h3>
                                <div className="relative">
                                    {Array.from({ length: slots }, (_, i) => (
                                        <button key={i} type="button" onClick={() => newAt(col, slotTime(i, window.start))} aria-label={`${col.name} ${slotTime(i, window.start)}`} style={{ height: SLOT_PX }}
                                            className={`block w-full border-t hover:bg-brand-50 dark:hover:bg-brand-950/40 ${i % 4 === 0 ? 'border-line' : 'border-line/40'}`} />
                                    ))}
                                    {layLanes(of(col)).map(({ t, lane, lanes }) => <Block key={t.id} t={t} onOpen={setOpen} lane={lane} lanes={lanes} gridStart={window.start} gridEnd={window.end} />)}
                                </div>
                            </section>
                        ))}
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    {columns.map((col) => (
                        <section key={col.id} aria-label={col.name} className="rounded-xl border border-line bg-surface-muted p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="font-semibold text-ink">{col.name}</h3>
                                <Button size="sm" variant="secondary" className="min-h-[44px]" onClick={() => newAt(col, slotTime(0, window.start))}>Nueva cita</Button>
                            </div>
                            {of(col).length === 0 && <p className="text-sm text-ink-muted">Sin citas.</p>}
                            <ul className="space-y-2">
                                {of(col).map((t) => (
                                    <li key={t.id}>
                                        <button type="button" onClick={() => setOpen(t)} className="min-h-[44px] w-full rounded-lg border border-line bg-surface p-3 text-left text-sm text-ink">
                                            <b>{hhmm(new Date(t.scheduledAt))}</b> · {t.customerName} · <span className="text-xs text-ink-muted">{ticketServicesLabel(t)}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}
            {creating && <NewSalonTicketModal date={date} initialTime={creating.time} initialBarber={creating.barberId} barbers={barbers} onClose={() => setCreating(null)} onDone={done} />}
            {open && <AppointmentModal key={open.id} t={open} date={date} barbers={barbers} onClose={() => setOpen(null)} onDone={done} onSure={sure} />}
        </div>
    );
}
