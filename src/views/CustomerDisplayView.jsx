import React, { useEffect, useState } from 'react';
import { API_URL } from '../api/client.js';
import { formatCurrency } from '../utils/formatCurrency.js';

export default function CustomerDisplayView({ token }) {
    const [cart, setCart] = useState(null);
    const [status, setStatus] = useState('Conectando…');

    useEffect(() => {
        let active = true;
        let timer;
        let controller;
        async function read() {
            controller = new AbortController();
            try {
                const response = await fetch(API_URL + '/customer-display/live', {
                    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
                    credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
                });
                if (!active) return;
                if (response.status === 404) {
                    setCart(null);
                    setStatus('Pantalla desconectada. Abre un enlace nuevo desde caja.');
                    return;
                }
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (active) { setCart(data.cart); setStatus('La compra aparecerá aquí.'); }
            } catch {
                if (!active) return;
                setCart(null);
                setStatus('Reconectando con caja…');
            }
            if (active) timer = setTimeout(read, 1500);
        }
        read();
        return () => { active = false; clearTimeout(timer); controller?.abort(); };
    }, [token]);

    const money = (value) => formatCurrency(value, cart?.currency || 'DOP');

    return (
        <main className="min-h-screen bg-surface-muted p-6 text-ink sm:p-12">
            <div className="mx-auto max-w-6xl">
                <h1 className="mb-6 text-4xl font-semibold sm:text-5xl">Tu compra</h1>
                {!cart?.lines.length ? <p className="text-2xl text-ink-muted" role="status">{status}</p> : (
                    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.55fr)]">
                        <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-5">
                            {cart.lines.map((line, index) => (
                                <li key={index} className="flex justify-between gap-4 py-4 text-lg sm:text-2xl">
                                    <span>{line.quantity} × {line.name}</span>
                                    <span className="shrink-0 tabular-nums">{money(line.total)}</span>
                                </li>
                            ))}
                        </ul>
                        <section aria-label="Totales" className="rounded-xl bg-brand-700 p-6 text-white">
                            <div className="mb-4 flex justify-between gap-2 text-xl"><span>ITBIS</span><span>{money(cart.tax)}</span></div>
                            <p className="text-xl">Total</p>
                            <strong className="block text-4xl tabular-nums sm:text-5xl">{money(cart.total)}</strong>
                        </section>
                    </div>
                )}
            </div>
        </main>
    );
}
