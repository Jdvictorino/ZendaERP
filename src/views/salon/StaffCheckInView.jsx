import React, { useEffect, useState } from 'react';
import { auth, salon } from '../../api/client.js';
import { PAGE, ErrorText, LoginForm, CheckOut } from './BarberView.jsx';

// Solo la URL manda: tras entrar la página sigue en la misma URL, así que el token no se guarda aparte
const readToken = () => {
    const raw = window.location.pathname.slice('/entrada'.length).replace(/^\//, '');
    try { return { token: decodeURIComponent(raw) }; } catch { return { token: '', bad: true }; }
};

const StaffCheckInView = () => {
    const [authed, setAuthed] = useState(() => auth.isAuthenticated());
    const [{ token, bad }] = useState(readToken);
    const [result, setResult] = useState(null); // { branch } | { error, status }
    const [left, setLeft] = useState(false);

    useEffect(() => {
        if (!authed || !token) return;
        salon.checkIn(token)
            .then((r) => setResult({ branch: r.branch }))
            .catch((e) => setResult({ error: e.message, status: e.status }));
    }, [authed, token]);

    if (bad) return <div className={`${PAGE} staff-page`}><ErrorText>Código no válido</ErrorText></div>;
    if (!token) return <div className={`${PAGE} staff-page`}><ErrorText>Código no válido. Escanea el QR de tu estación</ErrorText></div>;
    if (!authed) return <LoginForm onDone={() => setAuthed(true)} notice="Entra para marcar tu entrada" />;
    if (left) return <div className={`${PAGE} staff-page`}><p>Salida marcada</p></div>;
    if (!result) return <div className={`${PAGE} staff-page`}><p>Marcando entrada…</p></div>;
    return (
        <div className={`${PAGE} staff-page`}>
            {result.branch ? <>
                <p className="text-lg font-semibold">Entrada marcada en {result.branch.name}</p>
                <a href="/barbero" className="w-full min-h-[44px] rounded-lg px-4 py-2 font-medium bg-brand-600 text-white hover:bg-brand-700 flex items-center justify-center">Ir a mi página</a>
            </> : <ErrorText>{result.error}</ErrorText>}
            {result.status === 409 && <CheckOut label="Marcar salida" onDone={() => setLeft(true)} />}
        </div>
    );
};

export default StaffCheckInView;
