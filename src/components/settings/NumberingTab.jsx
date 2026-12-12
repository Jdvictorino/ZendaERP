import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { get, put } from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Card, { CardBody } from '../ui/Card.jsx';

function makePatches(draft, original) {
    return draft.flatMap((row, index) => {
        const previous = original[index];
        const patch = { type: row.type };
        if (row.prefix !== previous.prefix) patch.prefix = row.prefix;
        if (row.digits !== previous.digits) patch.digits = Number(row.digits);
        if (row.next !== previous.next) patch.next = row.next;
        return Object.keys(patch).length > 1 ? [patch] : [];
    });
}

export default function NumberingTab({ canEdit, setDirty }) {
    const [original, setOriginal] = useState([]);
    const [draft, setDraft] = useState([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const patches = makePatches(draft, original);
    const dirty = patches.length > 0;

    useEffect(() => {
        let active = true;
        setError('');
        get('/internal-numbering')
            .then(({ data }) => {
                if (active) { setOriginal(data); setDraft(data); }
            })
            .catch(err => { if (active) setError(err.message); });
        return () => { active = false; };
    }, [revision]);

    useEffect(() => { setDirty(dirty); }, [dirty, setDirty]);

    const edit = (type, field, value) => {
        setDraft(rows => rows.map(row => row.type === type ? { ...row, [field]: value } : row));
    };

    const save = async event => {
        event.preventDefault();
        if (!canEdit || !dirty || busy) return;
        setBusy(true);
        setError('');
        try {
            const { data } = await put('/internal-numbering', patches);
            const byType = new Map(data.map(row => [row.type, row]));
            const updated = original.map(row => byType.get(row.type) || row);
            setOriginal(updated);
            setDraft(updated);
            toast.success('Numeración guardada.');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardBody className="space-y-5">
                <div>
                    <h3 className="text-lg font-semibold text-ink">Numeración interna</h3>
                    <p className="text-sm text-ink-muted">Configura el formato de los próximos registros. Los números ya asignados se conservan.</p>
                </div>
                {error && <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>}
                {!draft.length ? (
                    error ? <Button type="button" variant="secondary" onClick={() => setRevision(value => value + 1)}>Reintentar</Button>
                        : <p role="status">Cargando series…</p>
                ) : (
                    <form onSubmit={save} className="space-y-4">
                        {draft.map(row => (
                            <fieldset key={row.type} disabled={!canEdit || busy} className="space-y-3 rounded-xl border border-line p-3">
                                <legend className="px-1 text-sm font-semibold text-ink">{row.label}</legend>
                                <div className="grid gap-3 sm:grid-cols-3">
                                    <label className="block text-sm text-ink-soft">
                                        Prefijo
                                        <input value={row.prefix} onChange={event => edit(row.type, 'prefix', event.target.value.toUpperCase())}
                                            required maxLength={12} autoComplete="off" className="input-base mt-1" />
                                    </label>
                                    <label className="block text-sm text-ink-soft">
                                        Dígitos mínimos
                                        <input type="number" min={1} max={12} step={1} value={row.digits}
                                            onChange={event => edit(row.type, 'digits', event.target.value === '' ? '' : Number(event.target.value))}
                                            required className="input-base mt-1" />
                                    </label>
                                    <label className="block text-sm text-ink-soft">
                                        Próximo consecutivo
                                        <input type="text" inputMode="numeric" pattern="[0-9]{1,16}" value={row.next}
                                            onChange={event => edit(row.type, 'next', event.target.value)}
                                            required className="input-base mt-1" />
                                    </label>
                                </div>
                                <p className="text-sm text-ink-muted">
                                    Vista previa <strong className="font-mono text-ink">
                                        {row.prefix && row.next && row.digits >= 1 && row.digits <= 12
                                            ? `${row.prefix}-${row.next.padStart(row.digits, '0')}` : '—'}
                                    </strong>
                                </p>
                            </fieldset>
                        ))}
                        {canEdit && <Button type="submit" disabled={busy || !dirty}>Guardar numeración</Button>}
                    </form>
                )}
            </CardBody>
        </Card>
    );
}
