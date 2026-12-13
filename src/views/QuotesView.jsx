import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client.js';
import Button from '../components/ui/Button.jsx';
import PageBanner from '../components/ui/PageBanner.jsx';
import useApproval from '../hooks/useApproval.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { generatePDF } from '../utils/pdfGenerator.js';

export default function QuotesView({ companyProfile, setView }) {
    const [page, setPage] = useState(1);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [converting, setConverting] = useState(null);
    const { withApproval, approvalModal } = useApproval();

    useEffect(() => {
        let active = true;
        setError('');
        setResult(null);
        api.invoices.listQuotes({ page }).then((data) => {
            if (active) setResult(data);
        }).catch((err) => {
            if (active) setError(err.message);
        });
        return () => { active = false; };
    }, [page]);

    function openPdf(quote) {
        const { order, items, subtotal, taxAmount, total } = quote.details;
        generatePDF({
            ...order, items, subtotal, taxAmount, total,
            orderNumber: quote.number, date: quote.createdAt, pricesIncludeTax: !order.pricesExcludeTax,
        }, 'quote', companyProfile, null, null, 'view').catch((err) => toast.error(err.message));
    }

    async function convert(quote) {
        setConverting(quote.id);
        try {
            const order = await withApproval('price_override', (token) => api.invoices.convertQuote(quote.id, token));
            if (!order) return;
            setResult((current) => ({
                ...current,
                data: current.data.map((item) => item.id === quote.id
                    ? { ...item, convertedOrderNumber: order.orderNumber }
                    : item),
            }));
            toast.success('Pedido ' + order.orderNumber + ' creado.');
        } catch (err) {
            toast.error(err.message);
        } finally {
            setConverting(null);
        }
    }

    return (
        <>
            <PageBanner className="mb-4" title="Cotizaciones">
                <Button onClick={() => setView('orders')}>Nueva cotización</Button>
            </PageBanner>
            {error && <p role="alert" className="text-danger-700">{error}</p>}
            {!result && !error && <p role="status">Cargando cotizaciones…</p>}
            {result?.data.length === 0 && <p className="text-ink-muted">Todavía no hay cotizaciones.</p>}
            {!!result?.data.length && (
                <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-surface-muted">
                            <tr>
                                {['Cotización', 'Fecha', 'Cliente', 'Total', 'Pedido', 'Acciones'].map((label) => (
                                    <th key={label} scope="col" className="p-3">{label}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {result.data.map((quote) => (
                                <tr key={quote.id} className="border-t border-line">
                                    <th scope="row" className="p-3">{quote.number}</th>
                                    <td className="p-3">{new Date(quote.createdAt).toLocaleDateString('es-DO', { timeZone: 'America/Santo_Domingo' })}</td>
                                    <td className="p-3">{quote.details.order.customerName || 'Consumidor final'}</td>
                                    <td className="p-3">{formatCurrency(quote.details.total, companyProfile?.currency)}</td>
                                    <td className="p-3">{quote.convertedOrderNumber || 'Pendiente'}</td>
                                    <td className="p-3">
                                        <div className="flex flex-wrap gap-2">
                                            <Button size="sm" variant="secondary" onClick={() => openPdf(quote)}>Ver PDF</Button>
                                            {!quote.convertedOrderNumber && (
                                                <Button size="sm" disabled={!!converting} onClick={() => convert(quote)}>
                                                    {converting === quote.id ? 'Convirtiendo…' : 'Convertir en pedido'}
                                                </Button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {(page > 1 || result?.hasMore) && (
                <div className="mt-4 flex gap-2">
                    <Button variant="secondary" disabled={page === 1 || !!converting} onClick={() => setPage(page - 1)}>Anterior</Button>
                    <Button variant="secondary" disabled={!result?.hasMore || !!converting} onClick={() => setPage(page + 1)}>Siguiente</Button>
                </div>
            )}
            {approvalModal}
        </>
    );
}
