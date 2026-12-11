import React, { useEffect, useRef, useState } from 'react';
import { API_URL } from '../../api/client.js';
import Button from '../../components/ui/Button.jsx';

const field = 'input-base w-full';
const liveStatuses = ['waiting', 'in_service', 'done'];
const statusLabel = {
    waiting: 'En espera', in_service: 'En servicio', done: 'Servicio terminado',
    charged: 'Pagado', cancelled: 'Cancelado', no_show: 'Turno vencido',
};

async function publicRequest(token, path = '', options = {}) {
    const response = await fetch(API_URL + '/public/salon/' + encodeURIComponent(token) + path, {
        ...options, credentials: 'omit', headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'No se pudo conectar con la fila'), { status: response.status });
    return data;
}

function useLiveQueue(token, path, polling) {
    const [result, setResult] = useState({ data: null, error: '' });

    useEffect(() => {
        const controller = new AbortController();
        let timer;
        setResult({ data: null, error: '' });
        async function load() {
            try {
                const data = await publicRequest(token, path, { signal: controller.signal });
                if (!controller.signal.aborted) setResult({ data, error: '' });
            } catch (error) {
                if (controller.signal.aborted) return;
                const permanent = error.status === 404 || error.status === 403;
                setResult((previous) => ({ data: permanent ? null : previous.data, error: error.message }));
                if (permanent) return;
            }
            if (polling && !controller.signal.aborted) timer = window.setTimeout(load, 10000);
        }
        load();
        return () => { controller.abort(); window.clearTimeout(timer); };
    }, [token, path, polling]);

    return result;
}

function QueueKiosk({ token }) {
    const key = 'zenda-salon-ticket:' + token;
    const [ticketId, setTicketId] = useState(() => sessionStorage.getItem(key));
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [barberId, setBarberId] = useState('');
    const [services, setServices] = useState([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const pending = useRef(false);
    const { data, error: connectionError } = useLiveQueue(token, ticketId ? '/tickets/' + ticketId : '', Boolean(ticketId));

    function remember(id) {
        if (id) sessionStorage.setItem(key, id);
        else sessionStorage.removeItem(key);
        setTicketId(id);
    }

    async function send() {
        if (pending.current) return;
        pending.current = true;
        setBusy(true);
        setError('');
        try {
            if (ticketId) {
                await publicRequest(token, '/tickets/' + ticketId, { method: 'DELETE' });
                remember(null);
                setServices([]);
            } else {
                const ticket = await publicRequest(token, '/tickets', {
                    method: 'POST', body: JSON.stringify({ name, phone, barberId: barberId || null, services }),
                });
                remember(ticket.id);
            }
        } catch (err) {
            setError(err.message);
        } finally {
            pending.current = false;
            setBusy(false);
        }
    }

    return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-5 p-5 sm:p-8">
            <h1 className="text-2xl font-semibold text-ink">{ticketId ? 'Tu turno' : data?.branch || 'Tomar un turno'}</h1>
            {(error || connectionError) && <p role="alert" className="text-sm text-ink">{error || connectionError}</p>}
            {!data && !connectionError && <p role="status">Cargando la fila…</p>}
            {!data && connectionError && ticketId && <Button type="button" variant="secondary" onClick={() => remember(null)}>Volver a la fila</Button>}
            {ticketId && data && (
                <section className="space-y-4 rounded-xl border border-line bg-surface p-5" aria-live="polite">
                    <p className="text-4xl font-bold text-brand-700 dark:text-brand-300">{data.number}</p>
                    <p className="text-lg font-medium">{statusLabel[data.status]}</p>
                    {data.status === 'waiting' && (
                        <>
                            {data.position == null ? <p>La espera aún no está disponible.</p> : <p>Posición {data.position} · Espera estimada {data.wait} min</p>}
                            <Button type="button" variant="secondary" disabled={busy} onClick={send}>Cancelar turno</Button>
                        </>
                    )}
                    {!liveStatuses.includes(data.status) && <Button type="button" variant="secondary" onClick={() => { remember(null); setServices([]); }}>Tomar otro turno</Button>}
                </section>
            )}
            {!ticketId && data && (
                <form className="space-y-4 rounded-xl border border-line bg-surface p-5" onSubmit={(event) => { event.preventDefault(); send(); }}>
                    <label className="block">Nombre<input required maxLength={100} autoComplete="name" className={field} value={name} onChange={(e) => setName(e.target.value)} /></label>
                    <label className="block">Teléfono<input required type="tel" maxLength={30} autoComplete="tel" className={field} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
                    <label className="block">Barbero
                        <select className={field} value={barberId} onChange={(e) => setBarberId(e.target.value)}>
                            <option value="">Primero libre</option>
                            {data.barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.name}</option>)}
                        </select>
                    </label>
                    <fieldset className="space-y-2">
                        <legend className="mb-2 font-medium">Servicios</legend>
                        {data.services.length === 0 && <p>No hay servicios disponibles.</p>}
                        {data.services.map((service) => (
                            <label key={service.id} className="flex items-center gap-2">
                                <input type="checkbox" checked={services.includes(service.id)}
                                    onChange={(e) => setServices((current) => e.target.checked ? [...current, service.id] : current.filter((id) => id !== service.id))} />
                                {service.name} · {service.durationMinutes} min
                            </label>
                        ))}
                    </fieldset>
                    <Button type="submit" disabled={busy || services.length === 0}>Tomar turno</Button>
                </form>
            )}
        </main>
    );
}

function Upcoming({ tickets }) {
    return (
        <ul className="space-y-2">
            {tickets.map((ticket) => (
                <li key={ticket.number} className="flex justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2 text-xl">
                    <b>{ticket.number}</b><span>{ticket.wait == null ? '—' : ticket.wait + ' min'}</span>
                </li>
            ))}
        </ul>
    );
}

function QueueScreen({ token }) {
    const { data, error } = useLiveQueue(token, '/screen', true);
    return (
        <main className="min-h-screen p-5 md:p-8">
            <h1 className="mb-5 text-3xl font-semibold">{data?.branch || 'Turnos del salón'}</h1>
            {error && <p role="alert">{error}</p>}
            {!data && !error && <p role="status">Cargando la fila…</p>}
            {data && (
                <>
                    {data.barbers.length === 0 && <p>No hay barberos presentes.</p>}
                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                        {data.barbers.map((barber, index) => (
                            <section key={index} className="space-y-4 rounded-xl border border-line bg-surface p-5">
                                <h2 className="flex items-center gap-3 text-2xl font-semibold">
                                    {barber.photo && <img src={barber.photo} referrerPolicy="no-referrer" alt="" className="h-12 w-12 rounded-full object-cover" />}
                                    {barber.name}
                                </h2>
                                {barber.current ? (
                                    <div className="space-y-2 rounded-lg bg-surface-muted p-3">
                                        <p className="text-sm font-medium">En servicio</p>
                                        <p className="text-2xl font-bold">{barber.current.number} · {barber.current.client}</p>
                                        {barber.current.image && <img src={barber.current.image} referrerPolicy="no-referrer" alt="" className="aspect-video w-full rounded-lg object-cover" />}
                                        <p>{barber.current.service}</p>
                                    </div>
                                ) : <p className="text-lg">Disponible</p>}
                                <Upcoming tickets={barber.next} />
                            </section>
                        ))}
                    </div>
                    {data.firstFree.length > 0 && (
                        <section className="mt-6 rounded-xl border border-line bg-surface p-5">
                            <h2 className="mb-3 text-2xl font-semibold">Primero libre</h2>
                            <Upcoming tickets={data.firstFree} />
                        </section>
                    )}
                </>
            )}
        </main>
    );
}

export default function PublicSalonView() {
    const [, view, token] = window.location.pathname.split('/');
    if (!token || !/^[0-9a-f]{48}$/.test(token)) return <main className="p-5 text-ink">Código de sucursal no válido.</main>;
    return <div className="min-h-screen bg-surface-muted text-ink">{view === 'pantalla' ? <QueueScreen token={token} /> : <QueueKiosk token={token} />}</div>;
}
