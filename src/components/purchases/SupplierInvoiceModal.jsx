import React, { useState } from 'react';
import Modal from '../ui/Modal.jsx';
import Card from '../ui/Card.jsx';
import { Table, TableHeader, TableRow, TableCell } from '../ui/Table.jsx';
import Button from '../ui/Button.jsx';
import Select from '../ui/Select.jsx';
import { round2 } from '../../utils/tax.js';
import { roundQty } from '../../utils/units.js';
import { formatCurrency } from '../../utils/formatCurrency.js';

export const PAYMENT_TYPES = [
    ['01', 'Efectivo'], ['02', 'Cheque/transferencia/depósito'], ['03', 'Tarjeta'],
    ['04', 'Compra a crédito'], ['05', 'Permuta'], ['06', 'Nota de crédito'], ['07', 'Mixto']
];
const today = () => new Date().toLocaleDateString('en-CA');

const SupplierInvoiceModal = ({ isOpen, onClose, order, onSubmit }) => {
    const open = (i) => roundQty(i.receivedQuantity - i.invoicedQuantity);
    const [qty, setQty] = useState(() => Object.fromEntries(order.items.map((i) => [i.id, String(open(i))])));
    const [ncf, setNcf] = useState('');
    const [invoiceDate, setInvoiceDate] = useState(today());
    const [paymentType, setPaymentType] = useState('04');
    const [saving, setSaving] = useState(false);

    let goods = 0, itbis = 0;
    for (const i of order.items) {
        const amount = round2((Number(qty[i.id]) || 0) * Number(i.unitCost));
        goods += amount;
        itbis += round2((amount * Number(i.taxRate || 0)) / 100);
    }
    goods = round2(goods); itbis = round2(itbis);

    const submit = async () => {
        setSaving(true);
        try {
            await onSubmit({ lines: order.items.map((i) => ({ itemId: i.id, quantity: Number(qty[i.id]) || 0 })), ncf: ncf.trim(), invoiceDate, paymentType });
        } finally { setSaving(false); }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={`Factura del suplidor — ${order.number}`} size="lg">
            <div className="space-y-5">
                <Card className="overflow-hidden">
                    <Table scrollLabel="Productos por facturar">
                        <TableHeader>
                            <TableRow hover={false}>
                                <TableCell as="th" scope="col">Producto</TableCell>
                                <TableCell as="th" scope="col">Recibido sin facturar</TableCell>
                                <TableCell as="th" scope="col">Facturar</TableCell>
                            </TableRow>
                        </TableHeader>
                        <tbody>
                            {order.items.map((i, k) => (
                                <TableRow key={i.id}>
                                    <TableCell className="min-w-28">{i.product?.name}{i.packagingName ? ` — ${i.packagingName}` : ''}</TableCell>
                                    <TableCell>{open(i)}</TableCell>
                                    <TableCell><input aria-label={`Cantidad a facturar ${k + 1}`} type="number" min="0" step="any" className="input-base w-28" value={qty[i.id]} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} /></TableCell>
                                </TableRow>
                            ))}
                        </tbody>
                    </Table>
                </Card>
                <div className="form-columns gap-3">
                    <div>
                        <label htmlFor="inv-ncf" className="block text-sm font-medium text-ink-soft mb-1">NCF</label>
                        <input id="inv-ncf" className="input-base max-w-52" value={ncf} onChange={(e) => setNcf(e.target.value)} />
                    </div>
                    <div>
                        <label htmlFor="inv-date" className="block text-sm font-medium text-ink-soft mb-1">Fecha de la factura</label>
                        <input id="inv-date" type="date" className="input-base max-w-52" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
                    </div>
                    <Select id="inv-payment-type" label="Forma de pago" value={paymentType} onChange={(e) => setPaymentType(e.target.value)}>
                        {PAYMENT_TYPES.map(([v, l]) => <option key={v} value={v}>{v} {l}</option>)}
                    </Select>
                </div>
                <dl className="ml-auto max-w-xs space-y-2 rounded-xl border border-line bg-surface-muted p-4 text-sm" aria-label="Resumen de la factura">
                    <div className="flex justify-between"><dt className="text-ink-muted">Bienes</dt><dd>{formatCurrency(goods)}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-muted">ITBIS</dt><dd>{formatCurrency(itbis)}</dd></div>
                    <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{formatCurrency(round2(goods + itbis))}</dd></div>
                </dl>
                <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button onClick={submit} disabled={saving || !ncf.trim()}>{saving ? 'Registrando…' : 'Registrar factura'}</Button>
                </div>
            </div>
        </Modal>
    );
};

export default SupplierInvoiceModal;
