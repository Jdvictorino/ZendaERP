import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ticketServicesLabel } from '../../utils/salonModule.js';
import { auth, salon, shifts } from '../../api/client.js';
import { isSessionIdle } from '../../hooks/sessionActivity.js';
import { INACTIVITY_MESSAGE, useIdleSession } from '../../hooks/useIdleSession.js';
import useApproval from '../../hooks/useApproval.js';
import { useApi } from '../../hooks/useApi.js';
import BarberCharge from './BarberCharge.jsx';

const BTN = 'w-full min-h-[44px] rounded-lg px-4 py-2 font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60';
const INPUT = 'w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 px-3';
export const PAGE = 'min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 p-4 flex flex-col gap-4 max-w-md mx-auto';

export const ErrorText = ({ children }) => children ? <p role="alert" className="text-red-600 dark:text-red-400">{children}</p> : null;

export const LoginForm = ({ onDone, notice }) => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true); setError('');
        try { await auth.login(email, password); onDone(); } catch (err) { setError(err.message); setBusy(false); }
    };
    return (
        <form onSubmit={submit} className={`${PAGE} staff-page`}>
            <h1 className="text-xl font-semibold">Entrar</h1>
            {notice && <p>{notice}</p>}
            <label className="flex flex-col gap-1">Correo
                <input type="email" className={INPUT} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
            </label>
            <label className="flex flex-col gap-1">Contraseña
                <input type="password" className={INPUT} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </label>
            <ErrorText>{error}</ErrorText>
            <button type="submit" className={BTN} disabled={busy}>Entrar</button>
        </form>
    );
};

// Salida: si hay turno propio abierto cuenta el efectivo, lo cierra y vuelve a marcar la salida.
// checkOut={false}: solo cierra el turno (la presencia ya se cerró).
export const CheckOut = ({ label = 'Salir', shiftId: knownShift, onDone, checkOut = true }) => {
    const [shiftId, setShiftId] = useState(knownShift || null);
    const [counting, setCounting] = useState(false);
    const [amount, setAmount] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [closed, setClosed] = useState(false); // el cierre ya se hizo: un reintento solo marca la salida
    const { withApproval, approvalModal } = useApproval(); // fuera de la tolerancia el servidor pide el PIN de un gerente

    const inFlight = useRef(false);
    const run = async (fn) => {
        if (inFlight.current) return; // un doble envío no manda dos cierres
        inFlight.current = true;
        setBusy(true); setError('');
        try { await fn(); onDone(); } catch (err) {
            if (err.status === 409 && err.data?.shiftId) { setShiftId(err.data.shiftId); setCounting(true); } else setError(err.message);
        } finally { inFlight.current = false; setBusy(false); }
    };
    const start = () => (knownShift ? setCounting(true) : run(() => salon.checkOut()));
    const close = (e) => {
        e.preventDefault();
        const closingAmount = Number(amount);
        if (amount === '' || !(closingAmount >= 0)) return setError('Escribe el efectivo contado');
        run(async () => {
            if (!closed) {
                await withApproval('shift_close_tolerance', (token) => shifts.close(shiftId, closingAmount, undefined, token));
                setClosed(true);
            }
            if (checkOut) await salon.checkOut();
        });
    };

    if (!counting) return <><ErrorText>{error}</ErrorText><button className={BTN} disabled={busy} onClick={start}>{label}</button></>;
    return (
        <>
        <form onSubmit={close} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">Efectivo contado
                <input type="number" inputMode="decimal" min="0" step="0.01" className={INPUT} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <ErrorText>{error}</ErrorText>
            <button type="submit" className={BTN} disabled={busy}>{checkOut ? 'Cerrar turno y salir' : 'Cerrar turno'}</button>
        </form>
        {/* Fuera del form: los botones del PIN no tienen type y lo enviarían */}
        {approvalModal}
        </>
    );
};

const BTN2 = 'w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 px-4';
const CARD = 'rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 flex flex-col gap-2';

// La fila del barbero: el turno en curso, los que esperan por él (o por el primero libre) y sus terminados por cobrar
export const BarberQueue = ({ onCharging }) => {
    const { data: q, error: loadError, refetch } = useApi('/salon/my-queue', { pollingInterval: 10000 });
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [finished, setFinished] = useState(null); // recién terminado: ¿a caja o cobrar aquí?
    const [charging, setCharging] = useState(null);
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);
    const run = async (fn) => {
        if (inFlight.current) return; // un doble toque no toma dos turnos
        inFlight.current = true;
        setBusy(true); setError(''); setNotice('');
        try { await fn(); } catch (err) { setError(err.message); } finally { inFlight.current = false; setBusy(false); refetch(); }
    };
    useEffect(() => { onCharging?.(!!charging); }, [charging, onCharging]);
    const finish = (t) => run(async () => setFinished({ ...t, ...(await salon.finishTicket(t.id)) }));
    const charge = (t) => { setFinished(null); setNotice(''); setCharging(t); };

    if (charging) {
        return <BarberCharge ticket={charging} onBack={() => { setCharging(null); refetch(); }}
            onDone={(t) => { setCharging(null); setNotice(`Turno ${t.label} cobrado`); refetch(); }} />;
    }
    if (!q) return loadError ? <ErrorText>No se pudo cargar tu fila</ErrorText> : <p>Cargando tu fila…</p>;
    return (
        <>
            {notice && <p role="status" className="text-green-700 dark:text-green-400">{notice}</p>}
            <ErrorText>{error}</ErrorText>
            {finished && (
                <div role="dialog" aria-label={`${finished.label} terminado`} className={CARD}>
                    <p><b>{finished.label}</b> · {finished.customerName} terminado</p>
                    <button type="button" className={BTN} disabled={busy} onClick={() => charge(finished)}>Cobrar</button>
                    <button type="button" className={BTN2} onClick={() => setFinished(null)}>Mandar a caja</button>
                </div>
            )}
            {q.inService && (
                <section aria-label="Atendiendo" className={CARD}>
                    <h2 className="font-semibold">Atendiendo</h2>
                    <p><b>{q.inService.label}</b> · {q.inService.customerName}</p>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{ticketServicesLabel(q.inService)}</p>
                    <button type="button" className={BTN} disabled={busy} onClick={() => finish(q.inService)}>Terminar</button>
                </section>
            )}
            <section aria-label="Tu fila" className="flex flex-col gap-2">
                <h2 className="font-semibold">Tu fila</h2>
                {!q.inService && <button type="button" className={BTN} disabled={busy} onClick={() => run(() => salon.nextTicket())}>Siguiente</button>}
                {q.queue.length === 0 && <p className="text-gray-600 dark:text-gray-400">Nadie espera por ti</p>}
                {q.queue.map((t) => (
                    <div key={t.id} className={CARD}>
                        <p><b>{t.label}</b> · {t.customerName}</p>
                        <p className="text-sm text-gray-600 dark:text-gray-400">{ticketServicesLabel(t)}</p>
                        {t.waitMinutes != null && <p className="text-sm">Espera: {t.waitMinutes} min</p>}
                        {!q.inService && <button type="button" className={BTN2} disabled={busy} onClick={() => run(() => salon.startTicket(t.id))}>Empezar</button>}
                    </div>
                ))}
            </section>
            {q.toCharge.length > 0 && (
                <section aria-label="Por cobrar" className="flex flex-col gap-2">
                    <h2 className="font-semibold">Por cobrar</h2>
                    {q.toCharge.map((t) => (
                        <div key={t.id} className={CARD}>
                            <p><b>{t.label}</b> · {t.customerName}</p>
                            <p className="text-sm text-gray-600 dark:text-gray-400">{ticketServicesLabel(t)}</p>
                            <button type="button" className={BTN2} disabled={busy} onClick={() => charge(t)}>Cobrar</button>
                        </div>
                    ))}
                </section>
            )}
        </>
    );
};

const BarberView = () => {
    const [authed, setAuthed] = useState(() => auth.isAuthenticated());
    const [me, setMe] = useState(null);
    const [error, setError] = useState('');
    const [sessionNotice, setSessionNotice] = useState('');
    const [charging, setCharging] = useState(false);
    const load = useCallback(() => salon.me().then(setMe).catch((e) => (e.status === 401 ? setAuthed(false) : setError(e.message))), []);
    useEffect(() => { if (authed && !isSessionIdle()) load(); }, [authed, load]);

    const logout = useCallback(() => {
        void auth.logout();
        setMe(null);
        setError('');
        setCharging(false);
        setAuthed(false);
    }, []);
    const expireSession = useCallback(() => {
        logout();
        setSessionNotice(INACTIVITY_MESSAGE);
    }, [logout]);
    useIdleSession(authed, expireSession);

    if (!authed) return <LoginForm notice={sessionNotice} onDone={() => { setSessionNotice(''); setAuthed(true); }} />;
    if (error) return <div className={`${PAGE} staff-page`}><ErrorText>{error}</ErrorText></div>;
    if (!me) return <div className={`${PAGE} staff-page`}><p>Cargando…</p></div>;

    const u = auth.getCurrentUser();
    const name = `${u?.firstName || ''} ${u?.lastName || ''}`.trim();
    const since = me.present && new Date(me.presence.checkInAt).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' });
    return (
        <div className={`${PAGE} staff-page`}>
            {name && <h1 className="text-xl font-semibold">{name}</h1>}
            {me.present ? (
                <>
                    <p className="text-lg">{me.branch?.name}</p>
                    <p>Presente desde las {since}</p>
                    {me.shift && <p>Tu turno de caja está abierto</p>}
                    <BarberQueue onCharging={setCharging} />
                    {/* Con un cobro abierto no se cierra el turno: la factura quedaría sin su pago */}
                    {!charging && <CheckOut shiftId={me.shift?.id} onDone={load} />}
                </>
            ) : <>
                <p>No has marcado tu entrada. Escanea el código QR de tu estación</p>
                {me.shift && <>
                    <p role="alert">Tu turno de caja sigue abierto; pide a un gerente que lo cierre o ciérralo aquí</p>
                    <CheckOut label="Cerrar turno" shiftId={me.shift.id} checkOut={false} onDone={load} />
                </>}
            </>}
            <button type="button" onClick={logout} className="w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 px-4">Cerrar sesión</button>
        </div>
    );
};

export default BarberView;
