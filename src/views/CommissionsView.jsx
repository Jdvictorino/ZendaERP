import React, { useState } from 'react';
import PageBanner from '../components/ui/PageBanner.jsx';
import Select from '../components/ui/Select.jsx';
import { useApi } from '../hooks/useApi.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { round2, todayRD } from '../utils/tax.js';

export default function CommissionsView({ companyProfile }) {
    const today = todayRD();
    const [from, setFrom] = useState(today.slice(0, 7) + '-01');
    const [to, setTo] = useState(today);
    const [seller, setSeller] = useState('');
    const valid = !!from && !!to && from <= to;
    const { data, loading, error } = useApi('/invoices/commissions', { params: { from, to }, autoFetch: valid });
    const sellers = new Map((data || []).map((row) => [row.sellerId, row.sellerName]));
    const rows = (data || []).filter((row) => !seller || row.sellerId === seller);
    const money = (value) => formatCurrency(value, companyProfile?.currency || 'DOP');
    const total = round2(rows.reduce((sum, row) => sum + row.amount, 0));

    return (
        <>
            <PageBanner className="mb-4" title="Comisiones" subtitle="Facturas saldadas con vendedor asignado. Importe neto sin ITBIS." />
            <div className="mb-4 flex flex-wrap items-end gap-3">
                <label className="text-sm font-medium">Fecha de factura desde
                    <input className="input-base block" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setSeller(''); }} />
                </label>
                <label className="text-sm font-medium">Fecha de factura hasta
                    <input className="input-base block" type="date" value={to} onChange={(event) => { setTo(event.target.value); setSeller(''); }} />
                </label>
                <Select id="commission-seller-filter" label="Vendedor" value={seller} onChange={(event) => setSeller(event.target.value)}>
                    <option value="">Todos</option>
                    {[...sellers].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </Select>
            </div>
            {!valid && <p role="alert">Selecciona un rango de fechas válido.</p>}
            {valid && error && <p role="alert">{error}</p>}
            {valid && loading && <p role="status">Cargando comisiones…</p>}
            {valid && !loading && !error && (rows.length ? (
                <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-surface-muted">
                            <tr>
                                {['Factura', 'Fecha', 'Vendedor', 'Venta neta', 'Tasa', 'Comisión'].map((label) => (
                                    <th key={label} scope="col" className="p-3">{label}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr key={row.invoiceId} className="border-t border-line">
                                    <th scope="row" className="p-3">{row.number}</th>
                                    <td className="p-3">{todayRD(new Date(row.date))}</td>
                                    <td className="p-3">{row.sellerName}</td>
                                    <td className="p-3">{money(row.base)}</td>
                                    <td className="p-3">{row.rate.toLocaleString('es-DO')} %</td>
                                    <td className="p-3">{money(row.amount)}</td>
                                </tr>
                            ))}
                        </tbody>
                        <tfoot className="border-t border-line">
                            <tr><th colSpan={5} scope="row" className="p-3">Total de comisiones</th><td className="p-3 font-semibold">{money(total)}</td></tr>
                        </tfoot>
                    </table>
                </div>
            ) : <p className="text-ink-muted">No hay comisiones en este período.</p>)}
        </>
    );
}
