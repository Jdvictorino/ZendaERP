import React, { useEffect, useState } from 'react';

export function useCustomRecordFields(fields = [], record) {
    const [draft, setDraft] = useState({});
    const recordId = record?.id;
    useEffect(() => { setDraft({}); }, [recordId]);
    const saved = record?.customFields || {};

    const setValue = (id, value) => setDraft(previous => ({ ...previous, [id]: value }));
    const payload = () => {
        const changes = {};
        for (const field of fields) {
            if (!field.active || !Object.hasOwn(draft, field.id)) continue;
            const raw = draft[field.id];
            const value = raw === '' || raw === null ? null : field.type === 'number' ? Number(raw) : raw;
            if (value === null ? Object.hasOwn(saved, field.id) : value !== saved[field.id]) changes[field.id] = value;
        }
        return Object.keys(changes).length ? { customFields: changes } : {};
    };
    return { fields, saved, draft, setValue, payload };
}

function FieldInput({ field, value, onChange }) {
    const props = { className: 'input-base mt-1', value: value ?? '' };
    if (field.type === 'boolean') {
        return (
            <select {...props} onChange={event => onChange(event.target.value === '' ? null : event.target.value === 'true')}>
                <option value="">Sin indicar</option>
                <option value="true">Sí</option>
                <option value="false">No</option>
            </select>
        );
    }
    if (field.type === 'select') {
        return (
            <select {...props} onChange={event => onChange(event.target.value)}>
                <option value="">Sin indicar</option>
                {!!value && !field.options.includes(value) && <option value={value}>{value} (opción anterior)</option>}
                {field.options.map(option => <option key={option} value={option}>{option}</option>)}
            </select>
        );
    }
    return <input {...props} type={field.type} step={field.type === 'number' ? 'any' : undefined}
        maxLength={field.type === 'text' ? 500 : undefined} onChange={event => onChange(event.target.value)} />;
}

export default function CustomRecordFields({ model }) {
    const { fields, saved, draft, setValue } = model;
    const active = fields.filter(field => field.active);
    const archived = fields.filter(field => !field.active && Object.hasOwn(saved, field.id));
    if (!active.length && !archived.length) return null;
    return (
        <fieldset className="space-y-4 rounded-xl border border-line p-4">
            <legend className="px-1 text-sm font-semibold text-ink">Campos personalizados</legend>
            {active.length > 0 && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {active.map(field => (
                    <label key={field.id} className="block text-sm font-medium text-ink-soft">
                        {field.label}
                        <FieldInput field={field} value={Object.hasOwn(draft, field.id) ? draft[field.id] : saved[field.id]}
                            onChange={value => setValue(field.id, value)} />
                    </label>
                ))}
            </div>}
            {archived.length > 0 && (
                <details className="text-sm text-ink-muted">
                    <summary className="cursor-pointer">Campos archivados</summary>
                    <dl className="mt-2 space-y-2">
                        {archived.map(field => (
                            <div key={field.id}>
                                <dt className="font-semibold">{field.label}</dt>
                                <dd>{typeof saved[field.id] === 'boolean' ? (saved[field.id] ? 'Sí' : 'No') : String(saved[field.id])}</dd>
                            </div>
                        ))}
                    </dl>
                </details>
            )}
        </fieldset>
    );
}
