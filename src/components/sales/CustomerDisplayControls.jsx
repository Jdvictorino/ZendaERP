import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Modal from '../ui/Modal.jsx';
import { webBase } from '../../utils/webBase.js';
import { lineAmounts, round2 } from '../../utils/tax.js';

export const customerDisplayLines = (lines) => lines.map((line) => {
    const { base, itbis } = lineAmounts(line);
    return { name: line.name, quantity: line.quantity, total: round2(base + itbis) };
});

const storageKey = 'zenda:customerDisplay';
const storedSession = () => {
    try { return sessionStorage.getItem(storageKey) || ''; } catch { return ''; }
};
const saveSession = (token) => {
    try { if (token) sessionStorage.setItem(storageKey, token); else sessionStorage.removeItem(storageKey); } catch { /* almacenamiento no disponible */ }
};

export default function CustomerDisplayControls({ lines, currency, total, tax }) {
    const [token, setToken] = useState(storedSession);
    const [show, setShow] = useState(false);
    const [busy, setBusy] = useState(false);
    const [available, setAvailable] = useState(true);
    const revision = useRef(0);
    const payload = JSON.stringify({
        lines: lines.filter((line) => line.name && line.quantity > 0).slice(0, 100).map((line) => ({
            name: String(line.name).slice(0, 160), quantity: line.quantity, total: line.total,
        })),
        currency: currency || 'DOP', total, tax,
    });
    const live = useRef(payload);
    live.current = payload;
    const nextRevision = () => {
        revision.current = Math.max(Date.now(), revision.current + 1);
        return revision.current;
    };

    useEffect(() => {
        if (!token) return;
        let active = true;
        const publish = () => api.put('/customer-display', { token, revision: nextRevision(), cart: JSON.parse(live.current) })
            .then(() => { if (active) setAvailable(true); })
            .catch((error) => {
                if (!active) return;
                setAvailable(false);
                if (error.status === 404) { saveSession(''); setToken(''); }
            });
        const beat = setInterval(publish, 10000);
        return () => {
            active = false;
            clearInterval(beat);
            api.put('/customer-display', { token, revision: nextRevision(), cart: null }).catch(() => {});
        };
    }, [token]);

    useEffect(() => {
        if (!token) return;
        let active = true;
        const timer = setTimeout(() => {
            api.put('/customer-display', { token, revision: nextRevision(), cart: JSON.parse(payload) })
                .then(() => { if (active) setAvailable(true); }).catch((error) => {
                    if (!active) return;
                    setAvailable(false);
                    if (error.status === 404) { saveSession(''); setToken(''); }
                });
        }, 150);
        return () => { active = false; clearTimeout(timer); };
    }, [token, payload]);

    const url = token ? webBase().replace(/\/$/, '') + '/#pantalla=' + token : '';
    async function configure() {
        setShow(true);
        if (token || busy) return;
        setBusy(true);
        try {
            const session = await api.post('/customer-display', {});
            saveSession(session.token);
            setToken(session.token);
        } catch (error) { toast.error(error.message); }
        finally { setBusy(false); }
    }

    async function disconnect() {
        setBusy(true);
        try {
            await api.post('/customer-display/close', { token });
            saveSession('');
            setToken('');
            setShow(false);
        } catch (error) { toast.error(error.message); }
        finally { setBusy(false); }
    }

    return (
        <>
            <Button size="sm" variant="secondary" onClick={configure}>Pantalla del cliente</Button>
            <Modal isOpen={show} onClose={() => setShow(false)} title="Pantalla del cliente" size="sm">
                {busy && <p role="status">Conectando pantalla…</p>}
                {!busy && !token && <Button onClick={configure}>Generar enlace</Button>}
                {token && (
                    <div className="space-y-4">
                        {!available && <p role="status">La pantalla está intentando reconectarse.</p>}
                        <label className="block text-sm">Enlace para otro dispositivo
                            <input aria-label="Enlace para otro dispositivo" readOnly value={url} className="input-base mt-1" onFocus={(event) => event.target.select()} />
                        </label>
                        <div className="flex flex-wrap gap-2">
                            <Button onClick={async () => {
                                try {
                                    if (window.electronAPI?.openCustomerDisplay) {
                                        if (!await window.electronAPI.openCustomerDisplay(token)) throw new Error('No se pudo abrir el monitor del cliente');
                                    } else window.open(url, '_blank', 'noopener,noreferrer');
                                } catch (error) { toast.error(error.message); }
                            }}>Abrir pantalla</Button>
                            <Button variant="secondary" onClick={async () => {
                                try { await navigator.clipboard.writeText(url); toast.success('Enlace copiado'); }
                                catch { toast.error('Selecciona el enlace para copiarlo.'); }
                            }}>Copiar enlace</Button>
                            <Button variant="ghost" disabled={busy} onClick={disconnect}>Desconectar</Button>
                        </div>
                    </div>
                )}
            </Modal>
        </>
    );
}
