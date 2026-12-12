import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CustomFieldsTab from '../src/components/settings/CustomFieldsTab.jsx';
import CustomRecordFields, { useCustomRecordFields } from '../src/components/common/CustomRecordFields.jsx';

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock('../src/api/client.js', () => ({ put }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }));

it('crea una lista de opciones y actualiza el perfil de empresa', async () => {
    const onSaved = vi.fn();
    put.mockResolvedValue({ customFieldDefinitions: { customers: [] } });
    render(<CustomFieldsTab profile={{}} canEdit onSaved={onSaved} setDirty={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Formulario'), { target: { value: 'customers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Añadir campo' }));
    fireEvent.change(screen.getByLabelText('Nombre del campo'), { target: { value: 'Zona' } });
    fireEvent.change(screen.getByLabelText('Tipo de dato'), { target: { value: 'select' } });
    fireEvent.change(screen.getByLabelText('Opciones, una por línea'), { target: { value: 'Centro\n\n Este' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar campo' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings/custom-fields/customers', {
        label: 'Zona', type: 'select', active: true, options: ['Centro', 'Este'],
    }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ customFieldDefinitions: { customers: [] } }));
});

const fields = [
    { id: 'amount', label: 'Tamaño', type: 'number', active: true },
    { id: 'express', label: 'Prioritario', type: 'boolean', active: true },
    { id: 'zone', label: 'Zona', type: 'select', active: true, options: ['Centro'] },
    { id: 'archived', label: 'Referencia anterior', type: 'text', active: false },
];
const record = { id: 'record', customFields: { zone: 'Norte', archived: 'Conservar' } };
function RecordForm({ onSave }) {
    const model = useCustomRecordFields(fields, record);
    return <form onSubmit={event => { event.preventDefault(); onSave(model.payload()); }}>
        <CustomRecordFields model={model} />
        <button type="submit">Guardar registro</button>
    </form>;
}

it('envía cambios tipados y conserva valores anteriores sin volver a escribirlos', () => {
    const onSave = vi.fn();
    render(<RecordForm onSave={onSave} />);
    expect(screen.getByLabelText('Zona')).toHaveValue('Norte');
    expect(screen.getByText('Norte (opción anterior)')).toBeInTheDocument();
    expect(screen.getByText('Conservar')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tamaño'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Prioritario'), { target: { value: 'false' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar registro' }));
    expect(onSave).toHaveBeenCalledWith({ customFields: { amount: 0, express: false } });
});
