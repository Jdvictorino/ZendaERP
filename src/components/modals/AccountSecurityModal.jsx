import React, { useEffect, useState } from 'react';
import QRCode from 'react-qr-code';
import { auth } from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Modal from '../ui/Modal.jsx';

export default function AccountSecurityModal({ onClose }) {
    const [enabled, setEnabled] = useState(null);
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [setup, setSetup] = useState(null);
    const [codes, setCodes] = useState([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let mounted = true;
        auth.factorStatus()
            .then(result => { if (mounted) setEnabled(result.enabled); })
            .catch(err => { if (mounted) setError(err.message); });
        return () => { mounted = false; };
    }, []);

    const submit = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try {
            if (setup) {
                const result = await auth.enableFactor(setup.setupToken, code);
                setCodes(result.recoveryCodes);
                setSetup(null);
                setEnabled(true);
            } else if (enabled) {
                await auth.disableFactor(password, code);
                setEnabled(false);
            } else {
                setSetup(await auth.prepareFactor(password));
            }
            setPassword('');
            setCode('');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal isOpen onClose={onClose} title="Seguridad de la cuenta" size="sm"
            showClose={!busy && !codes.length} closeOnBackdrop={false} closeOnEscape={!busy && !codes.length}>
            <div className="space-y-4">
                {error && <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>}
                {codes.length > 0 ? (
                    <>
                        <p role="status">Verificación en dos pasos activada.</p>
                        <p className="text-sm text-ink-soft">Guarda estos códigos en un lugar seguro. Cada código funciona una sola vez y se muestra solo ahora.</p>
                        <ul className="grid grid-cols-1 gap-2 rounded-lg bg-surface-muted p-3 font-mono text-sm sm:grid-cols-2">
                            {codes.map(value => <li key={value}>{value}</li>)}
                        </ul>
                        <Button type="button" onClick={onClose}>Ya guardé mis códigos</Button>
                    </>
                ) : enabled !== null ? (
                    <form onSubmit={submit} className="space-y-4">
                        <p className="text-sm text-ink-soft">
                            {setup ? 'Escanea el código con tu app de autenticación y confirma el código de seis dígitos.'
                                : enabled ? 'La verificación en dos pasos está activada.' : 'Activa un segundo paso con una app de autenticación.'}
                        </p>
                        {setup ? (
                            <>
                                <div className="mx-auto w-fit bg-white p-3"><QRCode value={setup.uri} size={154} title="QR de la app de autenticación" /></div>
                                <p className="break-all text-sm">Clave manual <span className="font-mono">{setup.secret}</span></p>
                            </>
                        ) : (
                            <label className="block text-sm font-semibold">
                                Contraseña actual
                                <input className="input-base mt-1" type="password" autoComplete="current-password" required
                                    value={password} onChange={event => setPassword(event.target.value)} />
                            </label>
                        )}
                        {(setup || enabled) && (
                            <label className="block text-sm font-semibold">
                                {setup ? 'Código de seis dígitos' : 'Código del autenticador o de recuperación'}
                                <input className="input-base mt-1" value={code} onChange={event => setCode(event.target.value)}
                                    autoComplete="one-time-code" inputMode={setup ? 'numeric' : 'text'}
                                    pattern={setup ? '[0-9]{6}' : undefined} maxLength={setup ? 6 : 32} required />
                            </label>
                        )}
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit" disabled={busy}>{setup ? 'Activar' : enabled ? 'Desactivar' : 'Configurar autenticador'}</Button>
                            {setup && <Button type="button" variant="secondary" disabled={busy} onClick={() => { setSetup(null); setCode(''); setError(''); }}>Empezar de nuevo</Button>}
                        </div>
                    </form>
                ) : !error && <p role="status">Cargando opciones de seguridad…</p>}
            </div>
        </Modal>
    );
}
