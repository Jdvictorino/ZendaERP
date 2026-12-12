import React, { useEffect, useState } from 'react';
import { get } from '../../api/client.js';
import Button from '../ui/Button.jsx';
import Select from '../ui/Select.jsx';

const ENTITIES = {
    settings: 'Configuración de empresa', user: 'Usuarios', product: 'Productos',
    customer: 'Clientes', supplier: 'Proveedores', purchase: 'Órdenes de compra', invoice: 'Facturas y pedidos'
};
const ACTIONS = { create: 'Creación', update: 'Modificación', delete: 'Eliminación' };
const LABELS = {
    emailTemplateChanged: 'Plantilla de correo actualizada',
    customFieldChanged: 'Definición del campo actualizada',
    numberingPrefix: 'Prefijo', numberingDigits: 'Dígitos mínimos', numberingNext: 'Próximo consecutivo',
    name: 'Nombre', currency: 'Moneda', ecfEnabled: 'Facturación electrónica', ecfEnvironment: 'Ambiente e-CF',
    certificateChanged: 'Certificado e-CF actualizado',
    firstName: 'Nombre', lastName: 'Apellidos', employeeId: 'Código de empleado', cargo: 'Cargo',
    role: 'Rol', status: 'Estado', isAdmin: 'Acceso de administrador', branchId: 'Sucursal', warehouseId: 'Almacén',
    code: 'Código', sku: 'SKU', barcode: 'Código de barras', categoryId: 'Categoría', supplierId: 'Proveedor',
    salePrice: 'Precio de venta', wholesalePrice: 'Precio mayorista', costPrice: 'Costo', minStock: 'Existencia mínima',
    maxStock: 'Existencia máxima', unit: 'Unidad', allowFractions: 'Cantidades fraccionarias', taxRate: 'Tasa de ITBIS',
    isTaxable: 'Sujeto a impuesto', iscIncluded: 'ISC incluido', isKit: 'Kit', isService: 'Servicio', tracksLots: 'Control por lotes',
    customerCode: 'Código de cliente', category: 'Categoría', creditLimit: 'Límite de crédito', taxpayerType: 'Tipo de contribuyente',
    paymentTermId: 'Condición de pago', remindersOff: 'Recordatorios desactivados', supplierType: 'Tipo de proveedor',
    number: 'Número', expectedDate: 'Fecha esperada', total: 'Total', orderNumber: 'Número de pedido', invoiceNumber: 'Número de factura',
    isBilled: 'Facturado', ncfNumber: 'NCF', ncfType: 'Tipo de NCF', amountPaid: 'Monto pagado', creditedAmount: 'Monto acreditado',
    itbisRetenido: 'ITBIS retenido', retencionRenta: 'ISR retenido', paymentMethod: 'Método de pago',
    paymentTermDays: 'Días de crédito', dueDate: 'Vencimiento',
    settingSections: 'Secciones modificadas', notificationsChanged: 'Notificaciones actualizadas',
    companyContactChanged: 'Datos de contacto o identidad fiscal actualizados', credentialsChanged: 'Credenciales actualizadas',
    contactChanged: 'Correo de la cuenta actualizado', privateFieldsChanged: 'Datos protegidos actualizados',
    pricing: 'Precios', customerCategories: 'Categorías de clientes', paymentTerms: 'Condiciones de pago',
    cash: 'Cajas e impresoras', collectionReminders: 'Recordatorios de cobro', inventory: 'Inventario',
    allowCustomization: 'Personalización de pedidos', ncfSequences: 'Talonarios NCF', ncf: 'NCF',
    orderMode: 'Modo de pedidos', withholdings: 'Retenciones', smtp: 'Correo (SMTP)',
    rnc: 'RNC', identificationNumber: 'Documento de identidad', exemptionNumber: 'Carnet de exención',
    contactName: 'Persona de contacto', email: 'Correo', phone: 'Teléfono', address: 'Dirección', bankDetails: 'Datos bancarios',
};
const dateFormat = new Intl.DateTimeFormat('es-DO', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santo_Domingo',
});
const labels = (key) => LABELS[key] || key;
const valueOf = (value) => {
    if (value == null) return '—';
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    return String(value);
};

function ChangeDetails({ changes }) {
    return (
        <ul className="space-y-2 py-2">
            {Object.entries(changes).map(([key, change]) => (
                <li key={key} className="break-words text-sm text-ink-soft">
                    <strong className="text-ink">{labels(key)}</strong>
                    {Array.isArray(change) ? <span> · {change.map(labels).join(', ')}</span>
                        : change && typeof change === 'object' && (
                            <span className="block">Antes: {valueOf(change.before)} · Después: {valueOf(change.after)}</span>
                        )}
                </li>
            ))}
        </ul>
    );
}

export default function ChangeHistoryTab() {
    const [entity, setEntity] = useState('');
    const [pages, setPages] = useState([undefined]);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const cursor = pages.at(-1);

    useEffect(() => {
        let active = true;
        setResult(null);
        setError('');
        get('/change-history', { entity: entity || undefined, before: cursor })
            .then(data => { if (active) setResult(data); })
            .catch(err => { if (active) setError(err.message); });
        return () => { active = false; };
    }, [entity, cursor, revision]);

    return (
        <section className="space-y-4" aria-label="Historial de cambios">
            <div className="flex flex-wrap items-end gap-2">
                <label className="block text-sm font-medium">
                    Tipo de registro
                    <Select className="mt-1" value={entity} onChange={event => { setEntity(event.target.value); setPages([undefined]); }}>
                        <option value="">Todos los tipos</option>
                        {Object.entries(ENTITIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </Select>
                </label>
                <Button type="button" variant="secondary" onClick={() => { setPages([undefined]); setRevision(value => value + 1); }}>
                    Actualizar historial
                </Button>
            </div>
            {error ? <p role="alert" className="text-danger-700 dark:text-danger-400">{error}</p>
                : !result ? <p role="status">Cargando historial…</p>
                : result.data.length === 0 ? <p className="text-ink-muted">Todavía no hay cambios registrados para este filtro.</p>
                : (
                    <>
                        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
                            {result.data.map(event => (
                                <li key={event.id} className="space-y-2 px-4 py-3">
                                    <div className="flex flex-wrap justify-between gap-2">
                                        <p className="font-semibold text-ink">{event.recordName || event.recordId}</p>
                                        <time dateTime={event.createdAt} className="text-sm text-ink-muted">{dateFormat.format(new Date(event.createdAt))}</time>
                                    </div>
                                    <p className="text-sm text-ink-soft">
                                        {ENTITIES[event.entity]} · {ACTIONS[event.action]} · {event.actorName || (event.actorId ? 'Usuario sin nombre' : 'Sin usuario asociado')}
                                    </p>
                                    <details>
                                        <summary className="cursor-pointer text-sm font-medium text-brand-700 dark:text-brand-300">Ver cambios</summary>
                                        <ChangeDetails changes={event.changes} />
                                    </details>
                                </li>
                            ))}
                        </ul>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button type="button" size="sm" variant="secondary" disabled={pages.length === 1} onClick={() => setPages(value => value.slice(0, -1))}>Anterior</Button>
                            <span className="text-sm text-ink-muted">Página {pages.length}</span>
                            <Button type="button" size="sm" variant="secondary" disabled={!result.next} onClick={() => setPages(value => [...value, result.next])}>Siguiente</Button>
                        </div>
                    </>
                )}
        </section>
    );
}
