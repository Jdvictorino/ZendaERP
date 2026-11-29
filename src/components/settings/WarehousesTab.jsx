// Pestaña "Sucursales y almacenes" de Configuración. El servidor decide si se puede desactivar; aquí solo se muestra su mensaje.
import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Pencil } from 'lucide-react';
import { warehouses as api } from '../../api/client.js';
import { confirmDialog } from '../../utils/confirmDialog.jsx';
import Button from '../ui/Button.jsx';
import Badge from '../ui/Badge.jsx';
import Card from '../ui/Card.jsx';
import Input from '../ui/Input.jsx';
import Select from '../ui/Select.jsx';
import Modal from '../ui/Modal.jsx';
import Spinner from '../ui/Spinner.jsx';

const errMsg = (e) => e?.message || e?.error || 'No se pudo completar la acción.';
const streetOf = (a) => (typeof a === 'string' ? a : a?.street || '');

const WarehouseForm = ({ item, branches, onClose, onSaved }) => {
    const [name, setName] = useState(item?.name || '');
    const [branchId, setBranchId] = useState(item?.branchId || branches[0]?.id || '');
    const [busy, setBusy] = useState(false);
    const submit = async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
            if (item) await api.update(item.id, { name: name.trim(), branchId }); else await api.create({ name: name.trim(), branchId });
            toast.success('Almacén guardado.');
            onSaved();
        } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
    };
    return (
        <Modal isOpen onClose={onClose} title={item ? 'Editar almacén' : 'Nuevo almacén'}>
            <form onSubmit={submit} className="space-y-3">
                <Input aria-label="Nombre del almacén" placeholder="Nombre" value={name} onChange={(e) => setName(e.target.value)} required />
                <Select aria-label="Sucursal" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" disabled={busy || !name.trim() || !branchId}>Guardar</Button>
                </div>
            </form>
        </Modal>
    );
};

const BranchForm = ({ item, onClose, onSaved }) => {
    const [name, setName] = useState(item?.name || '');
    const [street, setStreet] = useState(streetOf(item?.address));
    const [phone, setPhone] = useState(item?.phone || '');
    const [busy, setBusy] = useState(false);
    const submit = async (e) => {
        e.preventDefault();
        setBusy(true);
        const data = { name: name.trim(), address: { street: street.trim() }, phone: phone.trim() || null };
        try {
            if (item) await api.updateBranch(item.id, data); else await api.createBranch(data);
            toast.success('Sucursal guardada.');
            onSaved();
        } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
    };
    return (
        <Modal isOpen onClose={onClose} title={item ? 'Editar sucursal' : 'Nueva sucursal'}>
            <form onSubmit={submit} className="space-y-3">
                <Input aria-label="Nombre de la sucursal" placeholder="Nombre" value={name} onChange={(e) => setName(e.target.value)} required />
                <Input aria-label="Dirección" placeholder="Dirección" value={street} onChange={(e) => setStreet(e.target.value)} />
                <Input aria-label="Teléfono" placeholder="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button type="submit" disabled={busy || !name.trim()}>Guardar</Button>
                </div>
            </form>
        </Modal>
    );
};

const WarehousesTab = () => {
    const [data, setData] = useState(null);
    const [form, setForm] = useState(null); // { kind: 'warehouse' | 'branch', item }

    const load = useCallback(async () => {
        try { setData(await api.list()); } catch (e) { toast.error(errMsg(e)); setData((d) => d || { branches: [], warehouses: [] }); }
    }, []);
    useEffect(() => { load(); }, [load]);

    const toggle = async (kind, item) => {
        const off = item.isActive;
        if (off && !(await confirmDialog(`Se desactivará "${item.name}".`, { title: 'Desactivar', confirmText: 'Desactivar' }))) return;
        try {
            await (kind === 'branch' ? api.updateBranch : api.update)(item.id, { isActive: !off });
            toast.success(off ? 'Desactivado.' : 'Activado.');
            window.dispatchEvent(new Event('zenda:branches-changed'));
        } catch (e) { toast.error(errMsg(e)); }
        await load();
    };
    const saved = () => { setForm(null); load(); window.dispatchEvent(new Event('zenda:branches-changed')); };

    if (!data) return <Spinner />;
    const activeBranches = data.branches.filter((b) => b.isActive);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-ink">Sucursales y almacenes</h3>
                <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setForm({ kind: 'branch' })}><Plus size={16} className="mr-1" /> Nueva sucursal</Button>
                    <Button onClick={() => setForm({ kind: 'warehouse' })} disabled={!activeBranches.length}><Plus size={16} className="mr-1" /> Nuevo almacén</Button>
                </div>
            </div>
            {data.branches.map((b) => (
                <Card key={b.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="font-semibold text-ink flex items-center gap-2">{b.name}{b.isDefault && <Badge variant="brand">Principal</Badge>}{!b.isActive && <Badge>Inactiva</Badge>}</p>
                            <p className="text-sm text-ink-muted">{[streetOf(b.address), b.phone].filter(Boolean).join(' · ')}</p>
                        </div>
                        <div className="flex gap-2">
                            <Button size="sm" variant="secondary" aria-label={`Editar ${b.name}`} onClick={() => setForm({ kind: 'branch', item: b })}><Pencil size={14} /></Button>
                            {!b.isDefault && <Button size="sm" variant="secondary" onClick={() => toggle('branch', b)}>{b.isActive ? 'Desactivar sucursal' : 'Activar sucursal'}</Button>}
                        </div>
                    </div>
                    <ul className="divide-y divide-line">
                        {data.warehouses.filter((w) => w.branchId === b.id).map((w) => (
                            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <span className="text-ink flex items-center gap-2">{w.name}{w.isDefault && <Badge variant="brand">Principal</Badge>}{!w.isActive && <Badge>Inactivo</Badge>}</span>
                                <span className="flex gap-2">
                                    <Button size="sm" variant="secondary" aria-label={`Editar ${w.name}`} onClick={() => setForm({ kind: 'warehouse', item: w })}><Pencil size={14} /></Button>
                                    {!w.isDefault && <Button size="sm" variant="secondary" onClick={() => toggle('warehouse', w)}>{w.isActive ? 'Desactivar' : 'Activar'}</Button>}
                                </span>
                            </li>
                        ))}
                    </ul>
                </Card>
            ))}
            {form?.kind === 'warehouse' && <WarehouseForm item={form.item} branches={form.item ? data.branches : activeBranches} onClose={() => setForm(null)} onSaved={saved} />}
            {form?.kind === 'branch' && <BranchForm item={form.item} onClose={() => setForm(null)} onSaved={saved} />}
        </div>
    );
};

export default WarehousesTab;
