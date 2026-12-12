import React, { useEffect, useId, useState } from 'react';
import { Download, Bookmark } from 'lucide-react';
import toast from 'react-hot-toast';
import { del, get, post } from '../../api/client.js';
import { exportListExcel } from '../../utils/listExcel.js';
import Button from './Button.jsx';
import Modal from './Modal.jsx';

export default function ListTools({ view, filters, onApply, spreadsheet, exportDisabled = false }) {
    const [exporting, setExporting] = useState(false);
    const [open, setOpen] = useState(false);
    const [items, setItems] = useState(null);
    const [name, setName] = useState('');
    const [selectedId, setSelectedId] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const fieldId = useId();
    const endpoint = `/saved-filters/${view}`;

    useEffect(() => {
        if (!open) return;
        let current = true;
        setItems(null);
        setError('');
        get(endpoint)
            .then(({ data }) => { if (current) setItems(data); })
            .catch(err => { if (current) setError(err.message); });
        return () => { current = false; };
    }, [endpoint, open, attempt]);

    const close = () => {
        setOpen(false);
        setName('');
        setSelectedId('');
    };
    const selected = items?.find(item => item.id === selectedId);

    const save = async (event) => {
        event.preventDefault();
        if (busy || !name.trim()) return;
        setBusy(true);
        setError('');
        try {
            const saved = await post(endpoint, { name: name.trim(), filters });
            setItems(previous => [...(previous || []), saved].sort((a, b) => a.name.localeCompare(b.name, 'es')));
            setSelectedId(saved.id);
            setName('');
            toast.success('Filtro guardado.');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        if (busy || !selected) return;
        setBusy(true);
        setError('');
        try {
            await del(`${endpoint}/${selected.id}`);
            setItems(previous => previous.filter(item => item.id !== selected.id));
            setSelectedId('');
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const saveExcel = async () => {
        if (exportDisabled || exporting || !spreadsheet?.rows.length) return;
        setExporting(true);
        try {
            const { mapRow, rows, ...options } = spreadsheet;
            await exportListExcel({ ...options, rows: rows.map(mapRow) });
        } catch {
            toast.error('No se pudo exportar el archivo de Excel.');
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="flex flex-wrap gap-2">
            {spreadsheet && (
                <Button type="button" variant="secondary" size="sm" onClick={saveExcel}
                    disabled={exportDisabled || exporting || !spreadsheet.rows.length}>
                    <Download size={16} aria-hidden="true" /> {exporting ? 'Exportando…' : 'Exportar Excel'}
                </Button>
            )}
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>
                <Bookmark size={16} aria-hidden="true" /> Filtros guardados
            </Button>
            {open && (
                <Modal isOpen onClose={close} title="Filtros guardados" size="sm"
                    showClose={!busy} closeOnBackdrop={!busy} closeOnEscape={!busy}>
                    <div className="space-y-4">
                        {error && <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>}
                        {!items && (error
                            ? <Button type="button" variant="secondary" onClick={() => setAttempt(value => value + 1)}>Reintentar</Button>
                            : <p role="status">Cargando filtros…</p>)}
                        {items?.length === 0 && <p className="text-sm text-ink-muted">Aún no has guardado filtros para este listado.</p>}
                        {items?.length > 0 && (
                            <>
                                <label htmlFor={`${fieldId}-saved`} className="block text-sm font-medium">Filtro guardado</label>
                                <select id={`${fieldId}-saved`} value={selectedId}
                                    onChange={event => setSelectedId(event.target.value)} className="input-base" disabled={busy}>
                                    <option value="">Selecciona un filtro</option>
                                    {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" disabled={!selected || busy} onClick={() => { onApply(selected.filters); close(); }}>Aplicar filtro</Button>
                                    <Button type="button" variant="secondary" disabled={!selected || busy} onClick={remove}>Eliminar filtro</Button>
                                </div>
                            </>
                        )}
                        {items && (
                            <form onSubmit={save} className="space-y-2 border-t border-line pt-4">
                                <label htmlFor={`${fieldId}-name`} className="block text-sm font-medium">Nombre para guardar los filtros actuales</label>
                                <input id={`${fieldId}-name`} className="input-base" value={name}
                                    onChange={event => setName(event.target.value)} maxLength={80} required disabled={busy} />
                                <Button type="submit" variant="secondary" disabled={busy || !name.trim()}>Guardar filtro</Button>
                            </form>
                        )}
                    </div>
                </Modal>
            )}
        </div>
    );
}
