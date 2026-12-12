import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { put } from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Card, { CardBody } from '../ui/Card.jsx';

const ENTITIES = { products: 'Productos', customers: 'Clientes', suppliers: 'Proveedores' };
const TYPES = { text: 'Texto', number: 'Número', date: 'Fecha', boolean: 'Sí o no', select: 'Lista de opciones' };
const blankField = { label: '', type: 'text', active: true, optionsText: '' };

export default function CustomFieldsTab({ profile, canEdit, onSaved, setDirty }) {
    const [entity, setEntity] = useState('products');
    const [draft, setDraft] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const fields = profile?.customFieldDefinitions?.[entity] || [];

    const editing = Boolean(draft);
    const previous = draft?.id ? fields.find(field => field.id === draft.id) : blankField;
    const dirty = !!draft && (draft.label !== previous?.label || draft.type !== previous?.type ||
        draft.active !== previous?.active || draft.optionsText !== (previous?.options?.join('\n') || ''));
    useEffect(() => { setDirty(dirty); }, [dirty, setDirty]);

    const edit = field => {
        setDraft(field ? { ...field, optionsText: (field.options || []).join('\n') } : { ...blankField });
        setError('');
    };

    const cancel = () => {
        setDraft(null);
        setError('');
    };

    const save = async event => {
        event.preventDefault();
        if (!canEdit || busy || !draft) return;
        setError('');
        setBusy(true);
        const { optionsText, options, ...field } = draft;
        try {
            const result = await put(`/settings/custom-fields/${entity}`, {
                ...field, options: field.type === 'select' ? optionsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [],
            });
            onSaved?.(result);
            setDraft(null);
            toast.success('Campo personalizado guardado.');
        } catch (err) {
            setError(err.data?.details?.[0]?.message || err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardBody className="space-y-4">
                <div>
                    <h3 className="text-lg font-semibold text-ink">Campos personalizados</h3>
                    <p className="text-sm text-ink-muted">Agrega datos opcionales a los formularios de tu empresa.</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <label className="block text-sm font-medium">Formulario
                        <select className="input-base mt-1" value={entity} disabled={editing}
                            onChange={event => setEntity(event.target.value)}>
                            {Object.entries(ENTITIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                        </select>
                    </label>
                    {canEdit && !editing && <Button type="button" onClick={() => edit(null)}>Añadir campo</Button>}
                </div>
                {editing && (
                    <form onSubmit={save} className="space-y-3 rounded-xl border border-line p-4" aria-label="Editar campo personalizado">
                        <fieldset disabled={busy} className="space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="block text-sm font-medium">Nombre del campo
                                    <input className="input-base mt-1" value={draft.label} required maxLength={60}
                                        onChange={event => setDraft({ ...draft, label: event.target.value })} />
                                </label>
                                <label className="block text-sm font-medium">Tipo de dato
                                    <select className="input-base mt-1" value={draft.type} disabled={!!draft.id}
                                        onChange={event => setDraft({ ...draft, type: event.target.value })}>
                                        {Object.entries(TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                                    </select>
                                </label>
                            </div>
                            {draft.type === 'select' && (
                                <label className="block text-sm font-medium">Opciones, una por línea
                                    <textarea className="input-base mt-1" rows={4} required value={draft.optionsText}
                                        onChange={event => setDraft({ ...draft, optionsText: event.target.value })} />
                                </label>
                            )}
                            {draft.id && (
                                <label className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" checked={!draft.active} onChange={event => setDraft({ ...draft, active: !event.target.checked })} />
                                    Archivar campo y conservar sus valores
                                </label>
                            )}
                        </fieldset>
                        {error && <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit" disabled={busy}>Guardar campo</Button>
                            <Button type="button" variant="secondary" disabled={busy} onClick={cancel}>Cancelar</Button>
                        </div>
                    </form>
                )}
                {fields.length ? (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {fields.map(field => (
                            <li key={field.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                                <div className="min-w-0">
                                    <p className="break-words font-medium text-ink">{field.label}</p>
                                    <p className="text-sm text-ink-muted">{TYPES[field.type]} · {field.active ? 'Activo' : 'Archivado'}</p>
                                </div>
                                {canEdit && <Button type="button" size="sm" variant="secondary" disabled={editing}
                                    aria-label={`Editar ${field.label}`} onClick={() => edit(field)}>Editar</Button>}
                            </li>
                        ))}
                    </ul>
                ) : !editing && <p className="text-sm text-ink-muted">Este formulario todavía no tiene campos personalizados.</p>}
            </CardBody>
        </Card>
    );
}
