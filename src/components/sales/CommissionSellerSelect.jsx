import React, { useId } from 'react';
import Select from '../ui/Select.jsx';
import { useApiCrud } from '../../hooks/useApi.js';

export default function CommissionSellerSelect({ warehouseId, value, onChange }) {
    const id = useId();
    const { data, loading, error } = useApiCrud('/invoices/commission-sellers', {
        params: warehouseId ? { warehouseId } : undefined,
    });
    const sellers = Array.isArray(data) ? data : [];
    if (error) return <p className="text-sm text-ink-muted" role="status">No se pudieron cargar los vendedores con comisión.</p>;
    if (sellers.length === 0) return null;

    return (
        <Select id={id} label="Vendedor para comisión" value={value} disabled={loading} onChange={(event) => onChange(event.target.value)}>
            <option value="">Sin comisión</option>
            {sellers.map((seller) => <option key={seller.id} value={seller.id}>{seller.name}</option>)}
        </Select>
    );
}
