// Agenda del día: una columna por barbero (7:00 a 21:00, franjas de 15 min) con las citas como bloques; en el celular, una lista por barbero
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useApi } from '../../hooks/useApi.js';
import { salon } from '../../api/client.js';
import Button from '../../components/ui/Button.jsx';
import Modal from '../../components/ui/Modal.jsx';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import { badgeClass } from '../../components/ui/Badge.jsx';

const field = 'input-base w-full';
const START_HOUR = 7;
const END_HOUR = 21;
const SLOT = 15; // minutos por franja
const SLOT_PX = 20;
const SLOTS = ((END_HOUR - START_HOUR) * 60) / SLOT;
const ANY = 'any'; // columna de las citas sin barbero

const pad = (n) => String(n).padStart(2, '0');
// El negocio opera en hora de República Dominicana (UTC-4, sin horario de verano), sin importar la zona de la PC
const RD_MS = 4 * 3600000;
const rd = (d) => new Date(+d - RD_MS);
const hhmm = (d) => { const r = rd(d); return `${pad(r.getUTCHours())}:${pad(r.getUTCMinutes())}`; };
const slotTime = (i) => { const m = START_HOUR * 60 + i * SLOT; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const todayKey = () => rd(new Date()).toISOString().slice(0, 10);
const toIso = (date, time) => new Date(`${date}T${time}:00-04:00`).toISOString();
const servicesOf = (t) => (t.services || []).map((s) => s.name).join(', ');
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

const NewAppointmentModal = ({ init, date, barbers, onClose, onDone }) => {
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [time, setTime] = useState(init.time);
    const [barberId, setBarberId] = useState(init.barberId);
    const [picked, setPicked] = useState([]);
    const [catalog, setCatalog] = useState([]);
    const [busy, setBusy] = useState(false);
    useEffect(() => { salon.catalog().then((r) => setCatalog((r.data || []).filter((p) => p.isService))).catch(() => toast.error('No se pudieron cargar los servicios.')); }, []);
    const toggle = (id) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
    const save = async () => {
        if (!name.trim()) { toast.error('Escribe el nombre del cliente.'); return; }
        if (!picked.length) { toast.error('Elige al menos un servicio.'); return; }
        setBusy(true);
        try {
            await salon.createTicket({
                customerName: name.trim(),
                ...(phone.trim() && { customerPhone: phone.trim() }),
                barberId: barberId || null,
                scheduledAt: toIso(date, time),
                services: picked.map((productId) => ({ productId, quantity: 1 })),
            });
            onDone();
        } catch (e) { toast.error(e?.message || 'No se pudo crear la cita.'); setBusy(false); }
    };
    return (
        <Modal isOpen onClose={onClose} title="Nueva cita" size="md">
            <div className="space-y-3 text-sm text-ink">
                <label className="block">Nombre<input className={field} value={name} onChange={(e) => setName(e.target.value)} /></label>
                <label className="block">Teléfono (opcional)<input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
                <label className="block">Hora<input type="time" step={SLOT * 60} className={field} value={time} onChange={(e) => setTime(e.target.value)} /></label>
                <BarberSelect value={barberId} onChange={setBarberId} barbers={barbers} />
                <fieldset>
                    <legend className="mb-1">Servicios</legend>
                    {catalog.length === 0 && <p className="text-xs text-ink-muted">No hay servicios creados.</p>}
                    {catalog.map((p) => (
                        <label key={p.id} className="flex items-center gap-2 py-1">
                            <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                            {p.name}
                        </label>
                    ))}
                </fieldset>
                <div className="flex justify-end"><Button disabled={busy} onClick={save}>Crear cita</Button></div>
            </div>
        </Modal>
    );
};

// Una cita: el estado y, si sigue en espera, Mover / Cancelar / No vino
const AppointmentModal = ({ t, date, barbers, onClose, onDone, onSure }) => {
    const [moving, setMoving] = useState(false);
    const [time, setTime] = useState(hhmm(new Date(t.scheduledAt)));
    const [barberId, setBarberId] = useState(t.barberId || '');
    const waiting = t.status === 'waiting';
    const move = async () => {
        try { await salon.updateTicket(t.id, { scheduledAt: toIso(date, time), barberId: barberId || null }); onDone(); }
        catch (e) { toast.error(e?.message || 'No se pudo mover la cita.'); }
    };
    return (
        <Modal isOpen onClose={onClose} title={`${t.label} · ${t.customerName}`} size="sm">
            <div className="space-y-3 text-sm text-ink">
                <p>{hhmm(new Date(t.scheduledAt))} · {t.durationMinutes} min · {servicesOf(t)}</p>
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

// Citas que se pisan (columna "Cualquiera"): cada una en su carril, lado a lado
const layLanes = (list) => {
    const ends = [];
    const out = list.map((t) => {
        const a = +new Date(t.scheduledAt);
        let lane = ends.findIndex((e) => e <= a);
        if (lane < 0) lane = ends.length;
        ends[lane] = a + t.durationMinutes * 60000;
        return { t, lane };
    });
    return out.map((o) => ({ ...o, lanes: ends.length }));
};

const Block = ({ t, onOpen, lane = 0, lanes = 1 }) => {
    const start = new Date(t.scheduledAt);
    const r = rd(start);
    const first = Math.min(SLOTS - 1, Math.max(0, Math.floor(((r.getUTCHours() - START_HOUR) * 60 + r.getUTCMinutes()) / SLOT)));
    const slots = Math.min(SLOTS - first, Math.max(1, Math.ceil(t.durationMinutes / SLOT)));
    const tone = t.late ? 'border-warning-500 bg-warning-50 dark:bg-warning-950/40' : 'border-brand-500 bg-brand-50 dark:bg-brand-950/40';
    return (
        <button type="button" onClick={() => onOpen(t)} aria-label={`${t.label} ${t.customerName} ${hhmm(start)}`}
            className={`absolute z-10 overflow-hidden rounded border-l-4 px-1.5 text-left text-xs leading-tight text-ink ${tone}`}
            style={{ top: first * SLOT_PX, height: slots * SLOT_PX, left: `calc(${(lane * 100) / lanes}% + 4px)`, width: `calc(${100 / lanes}% - 8px)` }}>
            <b>{t.customerName}</b> {servicesOf(t)}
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
    const appts = (q?.appointments || []).filter((t) => t.scheduledAt);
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
                            {Array.from({ length: SLOTS }, (_, i) => <div key={i} style={{ height: SLOT_PX }} className="pr-1 text-right">{i % 4 === 0 ? slotTime(i) : ''}</div>)}
                        </div>
                        {columns.map((col) => (
                            <section key={col.id} aria-label={col.name} className="w-44 shrink-0 border-l border-line">
                                <h3 className="flex h-9 items-center justify-center text-sm font-semibold text-ink">{col.name}</h3>
                                <div className="relative">
                                    {Array.from({ length: SLOTS }, (_, i) => (
                                        <button key={i} type="button" onClick={() => newAt(col, slotTime(i))} aria-label={`${col.name} ${slotTime(i)}`} style={{ height: SLOT_PX }}
                                            className={`block w-full border-t hover:bg-brand-50 dark:hover:bg-brand-950/40 ${i % 4 === 0 ? 'border-line' : 'border-line/40'}`} />
                                    ))}
                                    {layLanes(of(col)).map(({ t, lane, lanes }) => <Block key={t.id} t={t} onOpen={setOpen} lane={lane} lanes={lanes} />)}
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
                                <Button size="sm" variant="secondary" className="min-h-[44px]" onClick={() => newAt(col, slotTime(0))}>Nueva cita</Button>
                            </div>
                            {of(col).length === 0 && <p className="text-sm text-ink-muted">Sin citas.</p>}
                            <ul className="space-y-2">
                                {of(col).map((t) => (
                                    <li key={t.id}>
                                        <button type="button" onClick={() => setOpen(t)} className="min-h-[44px] w-full rounded-lg border border-line bg-surface p-3 text-left text-sm text-ink">
                                            <b>{hhmm(new Date(t.scheduledAt))}</b> · {t.customerName} · <span className="text-xs text-ink-muted">{servicesOf(t)}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}
            {creating && <NewAppointmentModal init={creating} date={date} barbers={barbers} onClose={() => setCreating(null)} onDone={done} />}
            {open && <AppointmentModal key={open.id} t={open} date={date} barbers={barbers} onClose={() => setOpen(null)} onDone={done} onSure={sure} />}
        </div>
    );
}
