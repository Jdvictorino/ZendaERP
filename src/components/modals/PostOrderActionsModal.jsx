import React from 'react';
import Button from '../ui/Button.jsx';
import Modal from '../ui/Modal.jsx';

export default function PostOrderActionsModal({ onClose, onQuote, onBill, onBillAndPay, busy }) {
    return (
        <Modal isOpen onClose={onClose} title="Procesar pedido"
            showClose={!busy} closeOnBackdrop={!busy} closeOnEscape={!busy}>
            <div className="grid gap-3 sm:grid-cols-3">
                <Button variant="secondary" onClick={onQuote} disabled={busy}>Guardar cotización</Button>
                <Button variant="secondary" onClick={onBill} disabled={busy}>Solo facturar</Button>
                <Button onClick={onBillAndPay} disabled={busy}>Facturar y cobrar</Button>
            </div>
            <div className="mt-4 flex justify-end">
                <Button variant="ghost" onClick={onClose} disabled={busy}>Cancelar</Button>
            </div>
        </Modal>
    );
}
