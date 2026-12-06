import React, { useEffect, useState } from 'react';
import { auth, salon } from '../../api/client.js';
import { PAGE, ErrorText, LoginForm, CheckOut } from './BarberView.jsx';

const KEY = 'staffCheckInToken';

const StaffCheckInView = () => {
    const [authed, setAuthed] = useState(() => auth.isAuthenticated());
    const [result, setResult] = useState(null); // { branch } | { error, status }
    const [left, setLeft] = useState(false);

    useEffect(() => {
        const fromUrl = decodeURIComponent(window.location.pathname.slice('/entrada/'.length));
        if (fromUrl) localStorage.setItem(KEY, fromUrl);
    }, []);

    useEffect(() => {
        const token = localStorage.getItem(KEY) || decodeURIComponent(window.location.pathname.slice('/entrada/'.length));
        if (!authed || !token) return;
        salon.checkIn(token)
            .then((r) => { localStorage.removeItem(KEY); setResult({ branch: r.branch }); })
            .catch((e) => { localStorage.removeItem(KEY); setResult({ error: e.message, status: e.status }); });
    }, [authed]);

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
