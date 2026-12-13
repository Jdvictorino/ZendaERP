import React, { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Modal from '../ui/Modal.jsx';
import { invoiceBalance } from '../../utils/withholdings.js';
import { formatCurrency } from '../../utils/formatCurrency.js';
import { round2 } from '../../utils/tax.js';

const methods = [['efectivo', 'Efectivo'], ['tarjeta', 'Tarjeta bancaria'], ['chequeTransferencia', 'Cheque o transferencia']];

export default function GiftCardPaymentModal({ invoice, createInvoice, billingType, customerRnc, currency, onClose, onSuccess }) {
    const [code, setCode] = useState('');
    const [card, setCard] = useState(null);
    const [others, setOthers] = useState({});
    const [busy, setBusy] = useState(false);
    const requestId = useRef(null);
    const saved = useRef(null);
    const due = invoiceBalance(invoice);
    const otherTotal = round2(Object.values(others).reduce((sum, value) => sum + (Number(value) || 0), 0));
    const giftAmount = round2(due - otherTotal);
    const money = (value) => formatCurrency(value, currency || 'DOP');

    async function checkCard() {
        setBusy(true);
        try {
            const value = await api.post('/gift-cards/balance', { code });
            setCard(value);
            setOthers({ efectivo: Math.max(0, round2(due - Number(value.balance))) });
        } catch (error) {
            toast.error(error.message);
        } finally {
            setBusy(false);
        }
    }

    async function pay(event) {
        event.preventDefault();
        if (busy || !card || giftAmount <= 0 || giftAmount > Number(card.balance)) return;
        setBusy(true);
        try {
            requestId.current ??= crypto.randomUUID();
            saved.current ??= await createInvoice();
            const paid = await api.post('/invoices/' + saved.current.id + '/gift-card-payment', {
                code, requestId: requestId.current,
                ...Object.fromEntries(methods.map(([key]) => [key, Number(others[key]) || 0])),
            });
            try {
                const billed = await api.invoices.bill(saved.current.id, billingType, customerRnc);
                toast.success('Pago registrado y factura emitida.');
                onSuccess({ ...saved.current, ...paid, ...billed });
            } catch {
                toast.error('El pago se registró. La factura se puede emitir desde Pedidos/Facturas.');
                onSuccess(null);
            }
        } catch (error) {
            toast.error(error.message);
        } finally {
            setBusy(false);
        }
    }

    function close() {
        if (!saved.current) { onClose(); return; }
        toast('El pedido se guardó. Revisa su estado en Pedidos/Facturas.');
        onSuccess(null);
    }

    return (
        <Modal isOpen onClose={close} title="Cobrar con tarjeta de regalo" showClose={!busy} closeOnBackdrop={!busy} closeOnEscape={!busy}>
            <form onSubmit={pay} className="space-y-4">
                <p>Pendiente {money(due)}</p>
                <label className="block">Código de la tarjeta
                    <input className="input-base" value={code} maxLength={48} autoComplete="off" disabled={busy}
                        onChange={(event) => { setCode(event.target.value); setCard(null); }} />
                </label>
                <Button type="button" variant="secondary" disabled={!code.trim() || busy} onClick={checkCard}>Consultar saldo</Button>
                {card && <>
                    <p>Saldo de la tarjeta •••• {card.lastFour} · {formatCurrency(card.balance, card.currency)}</p>
                    <div className="grid gap-3 sm:grid-cols-3">
                        {methods.map(([key, label]) => (
                            <label key={key}>{label}
                                <input type="number" min="0" step="0.01" disabled={busy} className="input-base" value={others[key] ?? ''}
                                    onChange={(event) => setOthers((current) => ({ ...current, [key]: event.target.value }))} />
                            </label>
                        ))}
                    </div>
                    <p>Aplicar a la tarjeta de regalo {money(Math.max(0, giftAmount))}</p>
                </>}
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancelar</Button>
                    <Button type="submit" disabled={busy || !card || giftAmount <= 0 || giftAmount > Number(card.balance)}>Cobrar y facturar</Button>
                </div>
            </form>
        </Modal>
    );
}
