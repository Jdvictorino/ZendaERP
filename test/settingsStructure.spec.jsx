import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

const update = vi.fn();
vi.mock('../src/api/client.js', () => {
    const api = {
        warehouses: { list: vi.fn(async () => ({ branches: [], warehouses: [] })) },
        ecf: { getConfig: vi.fn(async () => ({})), getSequences: vi.fn(async () => []) },
        email: { send: vi.fn() },
    };
    return {
        default: api,
        warehouses: api.warehouses,
        settings: { update: (...a) => update(...a), updateNcf: vi.fn(), updateCollectionReminders: vi.fn() },
        categoryPrices: { summary: vi.fn(async () => ({})), importWholesale: vi.fn() },
    };
});
const confirmDialog = vi.fn(async () => false);
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: (...a) => confirmDialog(...a) }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), promise: vi.fn(async (p, m) => { try { const v = await p; m.success(v); return v; } catch (e) { m.error(e); throw e; } }) }) }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import SettingsViewSQL from '../src/views/SettingsViewSQL.jsx';
import { confirmLeave } from '../src/hooks/useUnsavedGuard.js';

const profile = {
    currency: 'DOP', allowCustomization: true,
    notifications: { sound: { enabled: true, volume: 0.7 } },
    cash: { tolerance: 0, requireSupervisorBeyondTolerance: true, registers: [] },
    customerCategories: ['General', 'VIP'], pricing: { categoryDiscounts: {}, maxDiscountPercent: 5 },
    smtp: { host: 'smtp.x.com', port: 587 }, ncfSequences: [],
};

const renderView = (props = {}) => render(
    <SettingsViewSQL companyProfile={profile} onProfileUpdate={vi.fn()} isMasterUser canManageWarehouses {...props} />
);

beforeEach(() => {
    update.mockReset().mockImplementation(async (p) => p);
    confirmDialog.mockReset().mockResolvedValue(false);
});

describe('Configuración: estructura', () => {
    it('muestra los grupos y las pestañas en el orden acordado', () => {
        renderView();
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        const items = [...nav.querySelectorAll('h3, button')].map((el) => el.textContent.trim());
        expect(items).toEqual([
            'General', 'Preferencias', 'Temas del sistema', 'Campos personalizados',
            'Ventas y caja', 'Cajas y terminales', 'Impresora de tickets', 'Modo de pedidos', 'Numeración interna',
            'Clientes y cobro', 'Categorías y precios', 'Condiciones de pago', 'Recordatorios de cobro',
            'Fiscal', 'Talonarios NCF', 'Configuración e-CF', 'Retenciones',
            'Inventario', 'Sucursales y almacenes',
            'Seguridad', 'Historial de cambios',
            'Integraciones', 'Correo (SMTP)', 'Plantillas de correo',
        ]);
        expect(within(nav).getByRole('button', { name: 'Preferencias' })).toHaveAttribute('aria-current', 'page');
        // En móvil, un selector con las mismas pestañas
        expect(screen.getByLabelText('Sección de configuración')).toHaveValue('preferencias');
    });

    it('sin permiso de almacenes no aparece el grupo Inventario', () => {
        renderView({ canManageWarehouses: false });
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        expect(within(nav).queryByText('Inventario')).toBeNull();
    });

    it('con cambios sin guardar, cambiar de pestaña pide confirmación', async () => {
        renderView();
        fireEvent.change(screen.getByLabelText('Divisa principal'), { target: { value: 'USD' } });
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        fireEvent.click(within(nav).getByRole('button', { name: 'Correo (SMTP)' }));
        await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
        expect(confirmDialog.mock.calls[0][0]).toBe('Tienes cambios sin guardar en Preferencias. ¿Salir sin guardar?');
        // Canceló: sigue en Preferencias con su cambio
        expect(screen.getByLabelText('Divisa principal')).toHaveValue('USD');

        confirmDialog.mockResolvedValue(true);
        fireEvent.click(within(nav).getByRole('button', { name: 'Correo (SMTP)' }));
        expect(await screen.findByLabelText('Servidor SMTP (host)')).toBeInTheDocument();
    });

    it('salir de Configuración con cambios pregunta (confirmLeave para App)', async () => {
        renderView();
        expect(confirmLeave()).toBeNull();
        fireEvent.change(screen.getByLabelText('Divisa principal'), { target: { value: 'USD' } });
        await waitFor(() => expect(confirmLeave()).not.toBeNull());
        confirmDialog.mockResolvedValue(true);
        let ok;
        await act(async () => { ok = await confirmLeave(); });
        expect(ok).toBe(true);
        expect(confirmLeave()).toBeNull();
    });

    it('sin cambios, cambiar de pestaña no pregunta', async () => {
        renderView();
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        fireEvent.click(within(nav).getByRole('button', { name: 'Correo (SMTP)' }));
        expect(await screen.findByLabelText('Servidor SMTP (host)')).toBeInTheDocument();
        expect(confirmDialog).not.toHaveBeenCalled();
    });

    it('guardar Preferencias manda solo sus campos', async () => {
        renderView();
        fireEvent.change(screen.getByLabelText('Divisa principal'), { target: { value: 'USD' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar preferencias/ }));
        await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
        const arg = update.mock.calls[0][0];
        expect(Object.keys(arg).sort()).toEqual(['allowCustomization', 'currency', 'inventory', 'notifications']);
        expect(arg.currency).toBe('USD');
    });

    it('Preferencias valida los días de aviso de vencimiento entre 1 y 365', async () => {
        renderView();
        const days = document.getElementById('expiry-days');
        for (const bad of ['0', '366', '1.5']) {
            fireEvent.change(days, { target: { value: bad } });
            fireEvent.click(screen.getByRole('button', { name: /Guardar preferencias/ }));
        }
        expect(update).not.toHaveBeenCalled();
        fireEvent.change(days, { target: { value: '365' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar preferencias/ }));
        await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    });

    it('guardar Preferencias sin categorías guardadas no las borra del perfil', async () => {
        // El servidor responde el perfil entero; una empresa nueva no tiene categorías ni precios guardados
        update.mockImplementation(async (p) => ({ ...p, customerCategories: [], pricing: {}, cash: {} }));
        const onProfileUpdate = vi.fn();
        const { customerCategories, pricing, ...fresh } = profile;
        renderView({ companyProfile: fresh, onProfileUpdate });
        fireEvent.change(screen.getByLabelText('Divisa principal'), { target: { value: 'USD' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar preferencias/ }));
        await waitFor(() => expect(onProfileUpdate).toHaveBeenCalledTimes(1));
        expect(Object.keys(onProfileUpdate.mock.calls[0][0]).sort()).toEqual(['allowCustomization', 'currency', 'inventory', 'notifications']);
    });

    it('guardar Cajas manda solo cash, sin la impresora (el servidor la conserva)', async () => {
        renderView({ companyProfile: { ...profile, cash: { ...profile.cash, printing: { mode: 'escpos', printerName: 'EPSON' } } } });
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        fireEvent.click(within(nav).getByRole('button', { name: 'Cajas y terminales' }));
        fireEvent.change(await screen.findByLabelText('Tolerancia de cierre'), { target: { value: '5' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar cajas/ }));
        await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
        const arg = update.mock.calls[0][0];
        expect(Object.keys(arg)).toEqual(['cash']);
        expect(arg.cash.tolerance).toBe(5);
        expect(arg.cash).not.toHaveProperty('printing');
    });

    it('un gerente ve la nota de solo lectura y los campos deshabilitados', () => {
        renderView({ isMasterUser: false });
        expect(screen.getByText('Solo un administrador puede cambiar estas opciones')).toBeInTheDocument();
        expect(screen.getByLabelText('Divisa principal')).toBeDisabled();
        expect(screen.queryByRole('button', { name: /Guardar preferencias/ })).toBeNull();
    });

    it('en Impresora, la nota del gerente dice que solo la de la empresa está bloqueada', async () => {
        renderView({ isMasterUser: false });
        const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
        fireEvent.click(within(nav).getByRole('button', { name: 'Impresora de tickets' }));
        expect(await screen.findByText('Solo un administrador puede cambiar la impresora de la empresa')).toBeInTheDocument();
        expect(screen.getByLabelText('Impresora de este equipo')).not.toBeDisabled();
    });
});
