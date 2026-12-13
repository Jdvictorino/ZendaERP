import React, { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client.js';
import Button from '../components/ui/Button.jsx';
import PageBanner from '../components/ui/PageBanner.jsx';
import { useApi } from '../hooks/useApi.js';
import { formatCurrency } from '../utils/formatCurrency.js';

export default function GiftCardsView() {
    const { data, error, refetch } = useApi('/gift-cards');
    const [amount, setAmount] = useState('');
    const [notes, setNotes] = useState('');
    const [issued, setIssued] = useState(null);
    const [busy, setBusy] = useState(false);

    async function issue(event) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
            const card = await api.post('/gift-cards', { amount: Number(amount), notes });
            setIssued(card);
            setAmount('');
            setNotes('');
            refetch();
        } catch (err) {
            toast.error(err.message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <PageBanner className="mb-4" title="Tarjetas de regalo" subtitle="Emisión administrativa con saldo asignado." />
            {error && <p role="alert">{error}</p>}
            <form onSubmit={issue} className="mb-4 flex flex-wrap items-end gap-3">
                <label>Saldo inicial<input required type="number" min="0.01" max="9999999999.99" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className="input-base block" /></label>
                <label>Nota interna<input maxLength={250} value={notes} onChange={(event) => setNotes(event.target.value)} className="input-base block" /></label>
                <Button type="submit" disabled={busy || !!issued}>Emitir tarjeta</Button>
            </form>
            {issued && (
                <section className="card mb-4 p-4" aria-label="Tarjeta emitida">
                    <p>Comparte este código con el cliente. Se muestra una sola vez.</p>
                    <p className="my-2 break-all font-mono text-lg font-semibold">{issued.code}</p>
                    <p>{formatCurrency(issued.balance, issued.currency)} · Válida hasta {issued.validThrough.slice(0, 10)}</p>
                    <div className="mt-3 flex gap-2">
                        <Button variant="secondary" onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(issued.code);
                                toast.success('Código copiado');
                            } catch { toast.error('Selecciona el código para copiarlo.'); }
                        }}>Copiar código</Button>
                        <Button variant="ghost" onClick={() => setIssued(null)}>Cerrar</Button>
                    </div>
                </section>
            )}
            <ul className="divide-y divide-line">
                {(data || []).map((card) => (
                    <li key={card.id} className="flex flex-wrap justify-between gap-2 py-3">
                        <span className="font-mono">•••• {card.lastFour}</span>
                        <span>Saldo {formatCurrency(card.balance, card.currency)} de {formatCurrency(card.faceValue, card.currency)}</span>
                        <span>Vence {card.validThrough.slice(0, 10)}</span>
                    </li>
                ))}
            </ul>
        </>
    );
}
