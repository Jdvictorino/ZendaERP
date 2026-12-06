import React, { useEffect, useState } from 'react';
import { auth, salon } from '../../api/client.js';
import { PAGE, ErrorText, LoginForm, CheckOut } from './BarberView.jsx';

const KEY = 'staffCheckInToken';

// Solo la URL manda: un token viejo en localStorage no se usa si la URL no trae uno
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
        if (token) localStorage.setItem(KEY, token);
    }, [token]);

    useEffect(() => {
        if (!authed || !token) return;
        salon.checkIn(token)
            .then((r) => { localStorage.removeItem(KEY); setResult({ branch: r.branch }); })
            .catch((e) => { localStorage.removeItem(KEY); setResult({ error: e.message, status: e.status }); });
    }, [authed, token]);

    if (bad) return <div className={PAGE}><ErrorText>Código no válido</ErrorText></div>;
    if (!token) return <div className={PAGE}><ErrorText>Código no válido. Escanea el QR de tu estación</ErrorText></div>;
    if (!authed) return <LoginForm onDone={() => setAuthed(true)} notice="Entra para marcar tu entrada" />;
    if (left) return <div className={PAGE}><p>Salida marcada</p></div>;
    if (!result) return <div className={PAGE}><p>Marcando entrada…</p></div>;
    return (
        <div className={PAGE}>
            {result.branch ? <p className="text-lg font-semibold">Entrada marcada en {result.branch.name}</p> : <ErrorText>{result.error}</ErrorText>}
            {result.status === 409 && <CheckOut label="Marcar salida" onDone={() => setLeft(true)} />}
        </div>
    );
};

export default StaffCheckInView;
