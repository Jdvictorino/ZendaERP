import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

globalThis.React = React; // la vista usa el JSX automático de Vite; vitest lo compila clásico

const data = vi.hoisted(() => ({ invoices: [], customers: [] }));
const api = vi.hoisted(() => ({
  cancel: vi.fn().mockResolvedValue({}),
  remove: vi.fn().mockResolvedValue({}),
  update: vi.fn().mockResolvedValue({}),
}));
vi.mock('../src/hooks/useApi.js', () => ({
  useApiCrud: (url) => ({ data: url === '/invoices' ? data.invoices : data.customers, loading: false, refetch: vi.fn() }),
  useApi: () => ({ data: null, loading: false }),
}));
vi.mock('../src/api/client.js', () => ({
  default: {
    warehouses: { list: vi.fn().mockResolvedValue({ branches: [] }) },
    invoices: { cancel: api.cancel, delete: api.remove, bill: vi.fn(), update: api.update },
    patch: vi.fn(),
  },
}));
vi.mock('../src/utils/pdfGenerator.js', () => ({ generatePDF: vi.fn() }));
vi.mock('../src/components/modals/BillingTypeModal.jsx', () => ({ default: () => <div role="dialog" aria-label="Tipo de comprobante" /> }));
vi.mock('../src/utils/openWhatsapp.js', () => ({ openWhatsapp: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn(), promise: vi.fn(p => p) }) }));

import InvoicesViewSQL from '../src/views/InvoicesViewSQL.jsx';
import { generatePDF } from '../src/utils/pdfGenerator.js';
import InvoiceDetailModal from '../src/components/modals/InvoiceDetailModal.jsx';

const company = { name: 'Mi Empresa', currency: 'DOP' };
const admin = { id: 'u', role: 'admin' };
const customers = [{ id: 'c1', name: 'Ana', phone: '809-555-1234', email: 'ana@x.do' }];
const unbilled = { id: 'p1', orderNumber: 'PED-1', customerId: 'c1', customerName: 'Ana', status: 'Pendiente', isBilled: false, total: 500, subtotal: 500, paidAmount: 0, paymentStatus: 'No Pagado', date: '2026-11-02', items: [{ id: 'i1', productName: 'Taza', quantity: 2, price: 250 }] };
const billed = { id: 'p2', orderNumber: 'PED-2', invoiceNumber: 'B0100000002', ncfNumber: 'B0100000002', customerId: 'c1', customerName: 'Ana', status: 'En Proceso', isBilled: true, total: 1000, subtotal: 1000, paidAmount: 0, paymentStatus: 'No Pagado', date: '2026-11-03', items: [] };

const btn = (name) => screen.getByRole('button', { name });
const once = (name) => expect(screen.getAllByRole('button', { name })).toHaveLength(1);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('user', JSON.stringify(admin));
  data.invoices = [unbilled, billed];
  data.customers = customers;
});

describe('Listado de pedidos y facturas', () => {
  const show = () => render(<InvoicesViewSQL companyProfile={company} currentUserProfile={admin} isMasterUser />);

  it('cada fila conserva Facturar (solo sin facturar), Enviar y Abrir', () => {
    show();
    // la tabla (escritorio) y las tarjetas (móvil) están en el DOM: dos de cada
    expect(screen.getAllByRole('button', { name: /^Facturar$/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Enviar cotización por correo' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Enviar factura por correo' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /Abrir pedido #?PED-1/ })).toHaveLength(2);
  });

  it('los filtros están en un solo lugar: sin ventanas de columna ni fechas repetidas', () => {
    show();
    expect(screen.getAllByLabelText('Desde')).toHaveLength(1);
    expect(screen.getAllByLabelText('Hasta')).toHaveLength(1);
    expect(screen.queryByLabelText('Filtrar por pedido')).toBeNull();
    expect(screen.getAllByRole('group', { name: 'Estado del pedido' })).toHaveLength(1);
    expect(screen.queryByLabelText('Cliente')).toBeNull();
    fireEvent.click(btn(/Más filtros/));
    expect(btn(/Más filtros/).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Cliente')).toBeTruthy();
    expect(screen.getByLabelText('Monto mínimo')).toBeTruthy();
    expect(screen.getByLabelText('Monto máximo')).toBeTruthy();
  });

  it('estado (uno o varios), facturación y monto filtran la lista', () => {
    show();
    const group = screen.getByRole('group', { name: 'Estado del pedido' });
    fireEvent.click(within(group).getByRole('button', { name: 'Pendiente' }));
    expect(screen.getByText('1 de 2 pedidos')).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: 'En Proceso' }));
    expect(screen.getByText('2 pedidos')).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: 'Todos' }));
    fireEvent.change(screen.getByLabelText('Facturación'), { target: { value: 'facturado' } });
    expect(screen.getByText('1 de 2 pedidos')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Facturación'), { target: { value: '' } });
    fireEvent.click(btn(/Más filtros/));
    fireEvent.change(screen.getByLabelText('Monto mínimo'), { target: { value: '600' } });
    expect(screen.getByText('1 de 2 pedidos')).toBeTruthy();
  });

  it('Facturar desde la fila abre la elección de comprobante', () => {
    show();
    expect(screen.queryByRole('dialog', { name: 'Tipo de comprobante' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /^Facturar$/ })[0]);
    expect(screen.getByRole('dialog', { name: 'Tipo de comprobante' })).toBeTruthy();
  });

  it('el estado no distingue mayúsculas: "pendiente" y "Pendiente" son una opción', () => {
    data.invoices = [unbilled, { ...unbilled, id: 'p9', orderNumber: 'PED-9', status: 'pendiente' }, billed];
    show();
    const group = screen.getByRole('group', { name: 'Estado del pedido' });
    expect(within(group).getAllByRole('button', { name: /pendiente/i })).toHaveLength(1);
    fireEvent.click(within(group).getByRole('button', { name: 'Pendiente' }));
    expect(screen.getByText('2 de 3 pedidos')).toBeTruthy();
  });

  it('un clic en el encabezado ordena y lo anuncia con aria-sort', () => {
    show();
    const th = btn(/^Total/).closest('th');
    expect(th.getAttribute('aria-sort')).toBe('none');
    fireEvent.click(btn(/^Total/));
    expect(th.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(btn(/^Total/));
    expect(th.getAttribute('aria-sort')).toBe('descending');
  });

  it('al abrir un pedido se ocultan título y filtros del listado y se puede volver', () => {
    show();
    fireEvent.click(screen.getAllByRole('button', { name: /Abrir pedido #?PED-2/ })[0]);
    expect(screen.queryByLabelText('Buscar')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Pedido PED-2' })).toBeTruthy();
    fireEvent.click(btn('Volver a pedidos y facturas'));
    expect(screen.getByLabelText('Buscar')).toBeTruthy();
  });
});

describe('Detalle del pedido', () => {
  const creditNotes = [{ id: 'nc1', creditNoteNumber: 'B0400000001', originalInvoiceId: 'p2', total: 100 }];
  const debitNotes = [{ id: 'nd1', debitNoteNumber: 'B0300000001', originalInvoiceId: 'p2', total: 50 }];
  const show = (invoice, props = {}) => render(
    <InvoiceDetailModal invoice={{ ...invoice }} companyProfile={company} customers={customers} creditNotes={creditNotes} debitNotes={debitNotes}
      onClose={() => {}} currentUserProfile={admin} isMasterUser fullPage {...props} />
  );
  const openMenu = () => { fireEvent.click(btn(/Más acciones/)); return screen.getByRole('menu'); };

  it('facturado: cada documento tiene sus acciones y cada envío por correo aparece una vez', () => {
    show(billed);
    [
      'Ver cotización', 'Enviar cotización por correo',
      'Ver factura (carta)', 'Descargar factura (carta)', 'Enviar factura por correo', 'Enviar por WhatsApp', 'Imprimir ticket térmico',
      'Ver nota de crédito', 'Enviar nota de crédito por correo',
      'Ver nota de débito', 'Enviar nota de débito por correo',
      'Registrar pago',
    ].forEach(once);
    expect(screen.queryByRole('button', { name: /Facturar pedido/ })).toBeNull();
    expect(screen.getByLabelText('Estado del pedido').disabled).toBe(false);
  });

  it('facturado: notas fiscales y eliminar viven en Más acciones', () => {
    show(billed);
    const menu = openMenu();
    const items = within(menu).getAllByRole('menuitem').map(i => i.textContent.trim());
    expect(items).toEqual(['Emitir nota de crédito', 'Emitir nota de débito', 'Eliminar pedido']);
    expect(within(menu).getByRole('separator')).toBeTruthy();
  });

  it('sin facturar: la acción principal es Facturar pedido; cancelar y eliminar confirman', async () => {
    show(unbilled);
    once('Facturar pedido');
    expect(screen.queryByRole('button', { name: 'Registrar pago' })).toBeNull();
    expect(screen.getByLabelText('Estado del pedido').disabled).toBe(true);
    let menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(i => i.textContent.trim())).toEqual(['Cancelar pedido', 'Eliminar pedido']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Cancelar pedido' }));
    expect(screen.getByText('Confirmar cancelación')).toBeTruthy();
    fireEvent.click(btn('Confirmar'));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('p1', 'Cancelado por usuario'));
    menu = openMenu();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Eliminar pedido' }));
    expect(screen.getByText('Eliminación permanente')).toBeTruthy();
  });

  it('Esc cierra el menú y devuelve el foco al botón', () => {
    show(unbilled);
    const menu = openMenu();
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement.textContent.trim()).toBe('Eliminar pedido');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(btn(/Más acciones/));
  });

  it('cajero: sin notas fiscales ni cancelar (mismo permiso que antes)', () => {
    show(billed, { isMasterUser: false, currentUserProfile: { id: 'c', role: 'cashier' } });
    expect(screen.queryByRole('button', { name: /Más acciones/ })).toBeNull();
    once('Registrar pago');
    once('Enviar factura por correo');
  });

  it('las acciones de documento llaman a sus manejadores', () => {
    show(billed);
    fireEvent.click(btn('Ver cotización'));
    expect(generatePDF).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p2' }), 'quote', company, customers[0], expect.anything(), 'view');
    fireEvent.click(btn('Descargar factura (carta)'));
    expect(generatePDF).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p2' }), 'invoice', company, customers[0], expect.anything(), 'download');
  });

  it('Quitar cupón llama a su manejador', async () => {
    show({ ...unbilled, appliedCoupon: { id: 'cp1', code: 'NAVIDAD' } });
    fireEvent.click(btn('Quitar cupón'));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('p1', { discountAmount: 0, total: 500, appliedCoupon: null }));
  });

  it('artículos, notas y cupón siguen disponibles', () => {
    show(unbilled);
    fireEvent.click(btn('Editar notas de Taza'));
    expect(screen.getByLabelText('Notas de Taza')).toBeTruthy();
    once('Guardar');
    expect(screen.getByLabelText('Código del cupón')).toBeTruthy();
    once('Aplicar');
    expect(screen.getByLabelText('Registrar el uso del cupón').value).toBe('both');
    expect(screen.getByText('Total del pedido')).toBeTruthy();
  });
});
