import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { salon } from '../../api/client.js';
import Button from '../../components/ui/Button.jsx';
import Modal from '../../components/ui/Modal.jsx';
import { useApi } from '../../hooks/useApi.js';

const field = 'input-base w-full';
export const appointmentIso = (date, time) => new Date(date + 'T' + time + ':00-04:00').toISOString();

export default function NewSalonTicketModal({ date, initialTime, initialBarber = '', barbers, onClose, onDone }) {
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [search, setSearch] = useState('');
    const [customer, setCustomer] = useState(null);
    const [time, setTime] = useState(initialTime || '');
    const [barberId, setBarberId] = useState(initialBarber);
    const [picked, setPicked] = useState([]);
    const [catalog, setCatalog] = useState([]);
    const [busy, setBusy] = useState(false);
    const saving = useRef(false);
    const searchTerm = search.trim();
    const searching = searchTerm.length >= 2 && !customer;
    const { data, loading, error } = useApi('/customers', {
        autoFetch: searching,
        params: { search: searchTerm, status: 'active', limit: 8 },
    });
    const matches = Array.isArray(data) ? data : [];

    useEffect(() => {
        salon.catalog()
            .then((result) => setCatalog((result.data || []).filter((product) => product.isService)))
            .catch(() => toast.error('No se pudieron cargar los servicios.'));
    }, []);

    function selectCustomer(selected) {
        setCustomer(selected);
        setSearch('');
        setName(selected?.name || '');
        setPhone(selected?.phone || '');
    }

    async function save(event) {
        event.preventDefault();
        if (saving.current) return;
        if (!name.trim()) { toast.error('Escribe el nombre del cliente.'); return; }
        if (!picked.length) { toast.error('Elige al menos un servicio.'); return; }
        saving.current = true;
        setBusy(true);
        try {
            await salon.createTicket({
                ...(customer && { customerId: customer.id }),
                customerName: name.trim(),
                ...(phone.trim() && { customerPhone: phone.trim() }),
                barberId: barberId || null,
                ...(date && { scheduledAt: appointmentIso(date, time) }),
                services: picked.map((productId) => ({ productId, quantity: 1 })),
            });
            onDone();
        } catch (err) {
            toast.error(err?.message || (date ? 'No se pudo crear la cita.' : 'No se pudo anotar al cliente.'));
        } finally {
            saving.current = false;
            setBusy(false);
        }
    }

    return (
        <Modal isOpen onClose={onClose} title={date ? 'Nueva cita' : 'Anotar cliente'}>
            <form onSubmit={save} className="space-y-3 text-sm text-ink">
                {customer ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
                        <span>Cliente registrado: {customer.name}</span>
                        <Button type="button" size="sm" variant="ghost" onClick={() => selectCustomer(null)}>Quitar cliente</Button>
                    </div>
                ) : (
                    <label className="block">Buscar cliente registrado
                        <input className={field} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
                    </label>
                )}
                {searching && (
                    <div className="space-y-1" aria-live="polite">
                        {error && <p>No se pudo buscar clientes.</p>}
                        {loading && <p>Buscando clientes…</p>}
                        {!error && !loading && !matches.length && <p>Sin coincidencias.</p>}
                        {!error && !loading && matches.map((match) => (
                            <Button key={match.id} type="button" size="sm" variant="secondary"
                                className="mr-2" onClick={() => selectCustomer(match)}>
                                {match.name}{match.phone ? ' · ' + match.phone : ''}
                            </Button>
                        ))}
                    </div>
                )}
                <label className="block">Nombre
                    <input className={field} value={name} readOnly={Boolean(customer)} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className="block">Teléfono (opcional)
                    <input className={field} type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
                </label>
                {date && <label className="block">Hora<input type="time" step={900} required className={field} value={time} onChange={(event) => setTime(event.target.value)} /></label>}
                <label className="block">Barbero
                    <select className={field} value={barberId} onChange={(event) => setBarberId(event.target.value)}>
                        <option value="">{date ? 'Cualquiera' : 'Primero libre'}</option>
                        {barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.name}</option>)}
                    </select>
                </label>
                <fieldset>
                    <legend className="mb-1">Servicios</legend>
                    {!catalog.length && <p className="text-xs text-ink-muted">No hay servicios creados.</p>}
                    {catalog.map((product) => (
                        <label key={product.id} className="flex items-center gap-2 py-1">
                            <input type="checkbox" checked={picked.includes(product.id)}
                                onChange={() => setPicked((current) => current.includes(product.id)
                                    ? current.filter((id) => id !== product.id) : [...current, product.id])} />
                            {product.name}
                        </label>
                    ))}
                </fieldset>
                <div className="flex justify-end"><Button type="submit" disabled={busy}>{date ? 'Crear cita' : 'Anotar'}</Button></div>
            </form>
        </Modal>
    );
}
