// Cobro de un turno terminado desde el celular del barbero: el mismo flujo del POS (crear, facturar y cobrar),
// solo con efectivo, tarjeta o transferencia. El servidor valida líneas, precios y la caja a la que va el dinero.
import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { invoices, salon, settings } from '../../api/client.js';
import useApproval from '../../hooks/useApproval.js';
import { invoiceTotals, lineAmounts, round2, suggestedVoucher } from '../../utils/tax.js';
import { resolveUnitPrice } from '../../utils/categoryPricing.js';
import { buildVoucherOptions } from '../../utils/voucherOptions.js';
import { rncValid, cedulaValid } from '../../utils/supplierId.js';
import { formatCurrency } from '../../utils/formatCurrency.js';

const BTN = 'w-full min-h-[44px] rounded-lg px-4 py-2 font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60';
const BTN2 = 'min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 px-4';
const INPUT = 'w-full min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 px-3';
const Alert = ({ children }) => children ? <p role="alert" className="text-red-600 dark:text-red-400">{children}</p> : null;

// Los del POS menos el crédito; cada uno a su campo del desglose de cobros
const METHODS = ['Efectivo', 'Tarjeta', 'Transferencia', 'Mixto'];
const PART = { Efectivo: 'efectivo', Tarjeta: 'tarjeta', Transferencia: 'chequeTransferencia' };
const NO_PARTS = { efectivo: 0, tarjeta: 0, chequeTransferencia: 0 };

function chargeLine(product, quantity, billing) {
    const rule = resolveUnitPrice({
        basePrice: product.price,
        category: billing?.category,
        quantity,
        categoryPrices: product.categoryPrices,
        categoryDiscountPercent: billing?.discountPercent,
    });
    return {
        productId: product.id, productName: product.name, quantity,
        unitPrice: rule.price, discountPercent: rule.discountPercent,
        taxRate: billing?.exempt ? 0 : Number(product.taxRate) || 0,
    };
}
const docOk = (d) => (d.length === 9 ? rncValid(d) : d.length === 11 && cedulaValid(d));

export default function BarberCharge({ ticket, onDone, onBack }) {
    const [catalog, setCatalog] = useState(null);
    const [company, setCompany] = useState(null);
    const [billing, setBilling] = useState(null);
    const [ecf, setEcf] = useState(null);
    const [extras, setExtras] = useState([]); // [{ productId, quantity }]
    const [pick, setPick] = useState('');
    const [withRnc, setWithRnc] = useState(false);
    const [doc, setDoc] = useState('');
    const [method, setMethod] = useState('Efectivo');
    const [mixed, setMixed] = useState({ efectivo: '', tarjeta: '', chequeTransferencia: '' });
    const [error, setError] = useState('');
    const [pending, setPending] = useState(''); // la factura se creó pero no se cobró: no se vuelve a crear
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);
    const { withApproval, approvalModal } = useApproval();

    const { id: ticketId, customerId } = ticket;
    useEffect(() => {
        let active = true;
        const catalogRequest = customerId ? salon.catalog({ ticketId }) : salon.catalog();
        Promise.all([catalogRequest, settings.get()])
            .then(([c, s]) => {
                if (!active) return;
                if (customerId && !c.billing) throw new Error('Revisa los datos del cliente registrado en caja');
                setCatalog(c.data || []);
                setEcf(c.ecf || { enabled: false, sequences: [] });
                setBilling(c.billing || null);
                setCompany(s || {});
            })
            .catch((e) => { if (active) setError(e.message || 'No se pudo cargar el catálogo'); });
        return () => { active = false; };
    }, [ticketId, customerId]);

    if (!catalog) return <div className="flex flex-col gap-3"><Alert>{error}</Alert>{!error && <p>Cargando…</p>}<button type="button" className={BTN2} onClick={onBack}>Volver</button></div>;

    const byId = new Map(catalog.map((p) => [p.id, p]));
    const services = (ticket.services || []).map((s) => byId.get(s.productId) && chargeLine(byId.get(s.productId), s.quantity ?? 1, billing));
    if (!services.length || services.some((s) => !s)) {
        return <div className="flex flex-col gap-3"><Alert>No se encontraron los servicios de este turno; cóbralo en caja</Alert><button type="button" className={BTN2} onClick={onBack}>Volver</button></div>;
    }
    const items = [...services, ...extras.map((x) => chargeLine(byId.get(x.productId), x.quantity, billing))];
    const { total } = invoiceTotals(items);
    const money = (n) => formatCurrency(n, company.currency || 'DOP');
    const products = catalog.filter((p) => !p.isService && !p.needsChoice); // con variantes se vende en caja, donde se elige
    const options = buildVoucherOptions(company, ecf);
    const code = suggestedVoucher(billing || (withRnc ? { taxpayerType: 'empresa' } : null), { ecf: ecf.enabled, exempt: Boolean(billing?.exempt) });
    const allowsNonFiscal = !withRnc && (!billing || billing.taxpayerType === 'consumidor_final');
    const voucher = options.find((option) => option.value === code)
        || (allowsNonFiscal ? options.find((option) => option.value === 'NoFiscal') : null);

    const add = () => {
        if (!pick) return;
        setExtras((l) => (l.some((x) => x.productId === pick) ? l.map((x) => (x.productId === pick ? { ...x, quantity: x.quantity + 1 } : x)) : [...l, { productId: pick, quantity: 1 }]));
        setPick('');
    };

    const charge = async () => {
        if (inFlight.current) return; // un doble toque no crea dos facturas
        setError('');
        const buyer = withRnc ? doc.replace(/[\s-]/g, '') : undefined;
        if (withRnc && !docOk(buyer)) return setError('Escribe un RNC (9 dígitos) o una cédula (11) válidos');
        if (!voucher) return setError(billing ? 'El comprobante del cliente no está disponible; cobra en caja' : 'No hay comprobantes de crédito fiscal; cobra en caja');
        const parts = method === 'Mixto'
            ? Object.fromEntries(Object.keys(NO_PARTS).map((k) => [k, round2(Number(mixed[k]) || 0)]))
            : { ...NO_PARTS, [PART[method]]: total };
        if (Object.values(parts).some((v) => v < 0)) return setError('Los montos no pueden ser negativos');
        if (method === 'Mixto' && Math.abs(round2(parts.efectivo + parts.tarjeta + parts.chequeTransferencia) - total) > 0.005) return setError('Las formas de pago deben sumar el total');

        const paymentId = uuidv4(); // antes de crear: el mismo id si el cobro se reenvía
        inFlight.current = true;
        setBusy(true);
        const body = {
            customerName: ticket.customerName || 'Consumidor Final',
            ...(buyer && { customerRnc: buyer }),
            items,
            pricesExcludeTax: true,
            paymentMethod: method,
            serviceTicketId: ticket.id,
            ...(billing && { salonVoucher: voucher.value, salonExpectedTotal: total }),
        };
        let invoice;
        try {
            invoice = await withApproval('price_override', (token) => invoices.create(body, token));
        } catch (e) {
            setError(e.message); // p. ej. la caja cerrada (409): el mensaje del servidor tal cual
            inFlight.current = false;
            setBusy(false);
            return;
        }
        try {
            // Lo cobrado es el total que calculó el servidor. Con Mixto, una diferencia de redondeo se ajusta en el
            // efectivo; otra mayor no se cobra (se revisa antes de facturar)
            const amount = Number(invoice.total);
            let paid = { ...NO_PARTS, [PART[method]]: amount };
            if (method === 'Mixto') {
                const gap = round2(amount - (parts.efectivo + parts.tarjeta + parts.chequeTransferencia));
                if (Math.abs(gap) > 0.05 || parts.efectivo + gap < 0) throw new Error(`Las formas de pago deben sumar ${money(amount)}`);
                paid = { ...parts, efectivo: round2(parts.efectivo + gap) };
            }
            await invoices.bill(invoice.id, voucher.value, buyer);
            const paymentBreakdown = { id: paymentId, date: new Date().toISOString(), ...paid };
            await invoices.update(invoice.id, { paidAmount: amount, paymentStatus: 'Pagado', paymentMethod: method, paymentBreakdown, payments: [paymentBreakdown] });
            onDone(ticket);
        } catch (e) {
            setPending(e.message || 'Error desconocido');
            setBusy(false);
        }
    };

    return (
        <section aria-label={`Cobrar ${ticket.label}`} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Cobrar {ticket.label} · {ticket.customerName}</h2>
            <ul className="flex flex-col gap-2">
                {services.map((s, i) => <li key={i} className="flex justify-between gap-2"><span>{s.productName}{s.quantity !== 1 && ` × ${s.quantity}`}</span><span>{money(lineAmounts(s).base)}</span></li>)}
                {extras.map((x) => {
                    const p = byId.get(x.productId);
                    return (
                        <li key={x.productId} className="flex items-center justify-between gap-2">
                            <span>{p.name}{x.quantity !== 1 && ` × ${x.quantity}`} · {money(lineAmounts(chargeLine(p, x.quantity, billing)).base)}</span>
                            <button type="button" className={BTN2} aria-label={`Quitar ${p.name}`} onClick={() => setExtras((l) => l.filter((y) => y.productId !== x.productId))}>Quitar</button>
                        </li>
                    );
                })}
            </ul>
            {products.length > 0 && (
                <div className="flex gap-2">
                    <select aria-label="Agregar producto" className={INPUT} value={pick} onChange={(e) => setPick(e.target.value)}>
                        <option value="">Agregar producto</option>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(lineAmounts(chargeLine(p, 1, billing)).base)}</option>)}
                    </select>
                    <button type="button" className={BTN2} disabled={!pick} onClick={add}>Agregar</button>
                </div>
            )}
            <p className="text-lg font-semibold">{billing?.exempt ? 'Total exento de ITBIS:' : 'Total con ITBIS:'} {money(total)}</p>

            {billing ? (
                <p className="text-sm">{voucher?.label || 'El comprobante del cliente no está disponible; cobra en caja'}</p>
            ) : (
                <label className="flex min-h-[44px] items-center gap-2">
                    <input type="checkbox" className="h-5 w-5" checked={withRnc} onChange={(e) => setWithRnc(e.target.checked)} />Con RNC
                </label>
            )}
            {!billing && withRnc && (
                <label className="flex flex-col gap-1">RNC o cédula
                    <input className={INPUT} inputMode="numeric" value={doc} onChange={(e) => setDoc(e.target.value)} />
                </label>
            )}

            <div role="radiogroup" aria-label="Forma de pago" className="grid grid-cols-2 gap-2">
                {METHODS.map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
                        className={`min-h-[44px] rounded-lg border font-medium ${method === m ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300' : 'border-gray-300 dark:border-gray-600'}`}>
                        {m}
                    </button>
                ))}
            </div>
            {method === 'Mixto' && Object.entries(PART).map(([label, key]) => (
                <label key={key} className="flex flex-col gap-1">{label}
                    <input type="number" inputMode="decimal" min="0" step="0.01" className={INPUT} value={mixed[key]} onChange={(e) => setMixed((m) => ({ ...m, [key]: e.target.value }))} />
                </label>
            ))}

            {pending ? (
                <>
                    <Alert>La factura quedó pendiente; pide que la cobren en caja</Alert>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{pending}</p>
                    <button type="button" className={BTN2} onClick={onBack}>Volver</button>
                </>
            ) : (
                <>
                    <Alert>{error}</Alert>
                    <button type="button" className={BTN} disabled={busy || Boolean(billing && !voucher)} onClick={charge}>Confirmar cobro</button>
                    <button type="button" className={BTN2} disabled={busy} onClick={onBack}>Volver</button>
                </>
            )}
            {/* Fuera de cualquier form: los botones del PIN no tienen type y lo enviarían */}
            {approvalModal}
        </section>
    );
}
