import React, { useEffect, useId, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { get, put } from '../../api/client.js';
import { DOCUMENT_EMAIL_TEMPLATES, DOCUMENT_EMAIL_SUBJECT_MAX, DOCUMENT_EMAIL_BODY_MAX,
    documentTemplateError, renderDocumentEmail } from '../../../backend/src/services/documentEmailTemplates.js';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';

const definitions = Object.entries(DOCUMENT_EMAIL_TEMPLATES);
const example = {
    cliente: 'Ana Pérez', archivo: 'documento-00125.pdf', numero: '00125', fecha: '11 dic 2026', total: 'RD$2,500.00',
    vencimiento: '20 dic 2026', saldo: 'RD$1,500.00', pagado: 'RD$1,000.00', cantidad_documentos: 3,
    documento_original: '00124', motivo: 'Ajuste de importe',
};
const contentOf = ({ subject, body }) => ({ subject, body });
const sameContent = (a, b) => a.subject === b.subject && a.body === b.body;
const draftsOf = overrides => Object.fromEntries(definitions.map(([key, template]) => [key, contentOf(overrides[key] || template)]));

export default function EmailTemplatesTab({ profile, canEdit, onSaved, setDirty, onOpenReminders }) {
    const [type, setType] = useState('invoice');
    const [original, setOriginal] = useState(null);
    const [drafts, setDrafts] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [revision, setRevision] = useState(0);
    const fieldId = useId();
    const bodyRef = useRef(null);
    const template = DOCUMENT_EMAIL_TEMPLATES[type];
    const draft = drafts?.[type];
    const dirty = !!drafts && definitions.some(([key]) => !sameContent(drafts[key], original[key]));

    useEffect(() => {
        let active = true;
        setError('');
        get('/settings/email-templates')
            .then(({ emailTemplates }) => {
                if (!active) return;
                const loaded = draftsOf(emailTemplates);
                setOriginal(loaded);
                setDrafts(loaded);
            })
            .catch(err => { if (active) setError(err.message); });
        return () => { active = false; };
    }, [revision]);

    useEffect(() => { setDirty(dirty); }, [dirty, setDirty]);

    const setDraft = content => {
        setDrafts(all => ({ ...all, [type]: content }));
        setError('');
    };

    const insertVariable = key => {
        const input = bodyRef.current;
        const start = input.selectionStart ?? draft.body.length;
        const end = input.selectionEnd ?? start;
        const token = `{{${key}}}`;
        const body = draft.body.slice(0, start) + token + draft.body.slice(end);
        if (body.length > DOCUMENT_EMAIL_BODY_MAX) return;
        setDraft({ ...draft, body });
        requestAnimationFrame(() => {
            input.focus();
            input.setSelectionRange(start + token.length, start + token.length);
        });
    };

    const save = async event => {
        event.preventDefault();
        if (!canEdit || busy || sameContent(draft, original[type])) return;
        const content = { subject: draft.subject.trim(), body: draft.body.trim() };
        const problem = documentTemplateError(type, content);
        if (problem) { setError(problem); return; }
        setBusy(true);
        setError('');
        try {
            const { emailTemplates } = await put(`/settings/email-templates/${type}`, {
                template: sameContent(content, template) ? null : content,
            });
            const saved = contentOf(emailTemplates[type] || template);
            setOriginal(all => ({ ...all, [type]: saved }));
            setDrafts(all => ({ ...all, [type]: saved }));
            onSaved?.({ emailTemplates });
            toast.success('Plantilla guardada.');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const preview = draft && renderDocumentEmail(draft, { ...example, empresa: profile?.name || 'Empresa de ejemplo' });
    return (
        <Card>
            <CardBody className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-semibold text-ink">Plantillas de correo</h3>
                    <Button type="button" size="sm" variant="secondary" onClick={onOpenReminders}>Recordatorios de cobro</Button>
                </div>
                {error && <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>}
                {!draft ? (error ? <Button type="button" variant="secondary" onClick={() => setRevision(n => n + 1)}>Reintentar</Button>
                    : <p role="status">Cargando plantillas…</p>) : (
                    <form onSubmit={save} className="space-y-4">
                        <label htmlFor={`${fieldId}-type`} className="block text-sm font-medium">Tipo de documento</label>
                        <select id={`${fieldId}-type`} className="input-base max-w-xs" value={type} disabled={busy}
                            onChange={event => { setType(event.target.value); setError(''); }}>
                            {definitions.map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
                        </select>
                        <fieldset className="space-y-3" disabled={!canEdit || busy}>
                            <label className="block text-sm font-medium">Asunto
                                <input className="input-base mt-1" value={draft.subject} required maxLength={DOCUMENT_EMAIL_SUBJECT_MAX}
                                    onChange={event => setDraft({ ...draft, subject: event.target.value })} />
                            </label>
                            <label className="block text-sm font-medium">Mensaje
                                <textarea ref={bodyRef} className="input-base mt-1" rows={8} value={draft.body} required maxLength={DOCUMENT_EMAIL_BODY_MAX}
                                    onChange={event => setDraft({ ...draft, body: event.target.value })} />
                            </label>
                            {canEdit && <div className="space-y-2">
                                <p className="text-sm text-ink-soft">Insertar variable en el mensaje</p>
                                <div className="flex flex-wrap gap-2">
                                    {template.variables.map(key => (
                                        <Button key={key} variant="secondary" size="sm" type="button" onClick={() => insertVariable(key)}>{`{{${key}}}`}</Button>
                                    ))}
                                </div>
                            </div>}
                        </fieldset>
                        <div className="rounded-xl border border-line bg-surface-muted p-3" aria-label="Vista previa">
                            <p className="text-xs text-ink-muted">Vista previa con datos de ejemplo</p>
                            <p className="mt-2 break-words font-semibold">{preview.subject}</p>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink-soft">{preview.body}</p>
                        </div>
                        {canEdit && <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="secondary" disabled={busy || sameContent(draft, template)}
                                onClick={() => setDraft(contentOf(template))}>Restaurar predeterminada</Button>
                            <Button type="submit" disabled={busy || sameContent(draft, original[type])}>Guardar plantilla</Button>
                        </div>}
                    </form>
                )}
            </CardBody>
        </Card>
    );
}
