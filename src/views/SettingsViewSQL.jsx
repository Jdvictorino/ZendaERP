import PageBanner from '../components/ui/PageBanner.jsx';
// Configuración: contenedor. Decide qué pestañas se ven; cada pestaña guarda solo sus campos.
import React, { useState } from 'react';
import {
    Sliders, DollarSign, Printer, Package, Users,
    Shield, Settings, Mail, Monitor, FileText, Bell, Palette, History
} from 'lucide-react';
import PreferencesTab from '../components/settings/PreferencesTab.jsx';
import ThemesTab from '../components/settings/ThemesTab.jsx';
import ChangeHistoryTab from '../components/settings/ChangeHistoryTab.jsx';
import CustomFieldsTab from '../components/settings/CustomFieldsTab.jsx';
import RegistersTab from '../components/settings/RegistersTab.jsx';
import PrinterTab from '../components/settings/PrinterTab.jsx';
import OrderModeTab from '../components/settings/OrderModeTab.jsx';
import NumberingTab from '../components/settings/NumberingTab.jsx';
import CustomerPricingTab from '../components/settings/CustomerPricingTab.jsx';
import NcfTab, { ncfAlerts } from '../components/settings/NcfTab.jsx';
import EmailTab from '../components/settings/EmailTab.jsx';
import EmailTemplatesTab from '../components/settings/EmailTemplatesTab.jsx';
import WithholdingsTab from '../components/settings/WithholdingsTab.jsx';
import PaymentTermsTab from '../components/settings/PaymentTermsTab.jsx';
import WarehousesTab from '../components/settings/WarehousesTab.jsx';
import RemindersTab from '../components/settings/RemindersTab.jsx';
import EcfConfigPanel from '../components/ecf/EcfConfigPanel.jsx';
import useUnsavedGuard from '../hooks/useUnsavedGuard.js';

// Pestañas con permisos propios (no dependen de ser administrador)
const OWN_PERMISSIONS = ['ecf', 'almacenes', 'temas', 'historial'];

const SettingsViewSQL = ({ companyProfile = {}, onProfileUpdate, isMasterUser, canImportPrices = false, canManageWarehouses = false, canViewHistory = isMasterUser }) => {
    const [activeTab, setActiveTab] = useState('preferencias');
    const profile = companyProfile || {};
    const canEdit = !!isMasterUser;
    const alertCount = ncfAlerts(profile.ncfSequences || []).length;

    const groups = [
        { title: 'General', tabs: [{ id: 'preferencias', label: 'Preferencias', icon: Sliders }, { id: 'temas', label: 'Temas del sistema', icon: Palette }, { id: 'campos-personalizados', label: 'Campos personalizados', icon: FileText }] },
        { title: 'Ventas y caja', tabs: [
            { id: 'caja', label: 'Cajas y terminales', icon: Monitor },
            { id: 'impresora', label: 'Impresora de tickets', icon: Printer },
            { id: 'pedidos', label: 'Modo de pedidos', icon: Package },
            { id: 'numeracion', label: 'Numeración interna', icon: FileText },
        ] },
        { title: 'Clientes y cobro', tabs: [
            { id: 'clientes', label: 'Categorías y precios', icon: Users },
            { id: 'plazos', label: 'Condiciones de pago', icon: DollarSign },
            { id: 'recordatorios', label: 'Recordatorios de cobro', icon: Bell },
        ] },
        { title: 'Fiscal', tabs: [
            { id: 'talonarios', label: 'Talonarios NCF', icon: Settings },
            { id: 'ecf', label: 'Configuración e-CF', icon: Shield },
            { id: 'retenciones', label: 'Retenciones', icon: FileText },
        ] },
        ...(canManageWarehouses ? [{ title: 'Inventario', tabs: [{ id: 'almacenes', label: 'Sucursales y almacenes', icon: Package }] }] : []),
        ...(canViewHistory ? [{ title: 'Seguridad', tabs: [{ id: 'historial', label: 'Historial de cambios', icon: History }] }] : []),
        { title: 'Integraciones', tabs: [{ id: 'correo', label: 'Correo (SMTP)', icon: Mail }, { id: 'plantillas-correo', label: 'Plantillas de correo', icon: FileText }] },
    ];
    const activeLabel = groups.flatMap((g) => g.tabs).find((t) => t.id === activeTab)?.label || '';
    const { setDirty, canLeave } = useUnsavedGuard(activeLabel);

    const goTo = async (id) => {
        if (id === activeTab || !(await canLeave())) return;
        setDirty(false);
        setActiveTab(id);
    };

    const tabProps = { profile, canEdit, onSaved: onProfileUpdate, setDirty };
    // Las pestañas que ya existían usan sus nombres de props de siempre
    const legacyProps = { companyProfile: profile, canEdit, onProfileUpdate, setDirty };

    return (
        <div className="space-y-6">
            <PageBanner title="Configuración" subtitle="Administra preferencias globales, terminales de caja, secuencias de comprobantes y conexión DGII."
            />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(12rem,14.5rem)_minmax(0,1fr)] xl:gap-7">
                {/* Móvil: selector en lugar de la barra lateral */}
                <select
                    aria-label="Sección de configuración"
                    className="input-base lg:hidden"
                    value={activeTab}
                    onChange={(e) => goTo(e.target.value)}
                >
                    {groups.map((g) => (
                        <optgroup key={g.title} label={g.title}>
                            {g.tabs.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                        </optgroup>
                    ))}
                </select>

                <nav aria-label="Secciones de configuración" className="card hidden flex-col gap-4 p-3 lg:flex">
                    {groups.map((g) => (
                        <div key={g.title} className="flex flex-col gap-1">
                            <h3 className="px-3 pt-2 text-xs font-semibold text-ink-muted">{g.title}</h3>
                            {g.tabs.map((tab) => {
                                const Icon = tab.icon;
                                const active = activeTab === tab.id;
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => goTo(tab.id)}
                                        aria-current={active ? 'page' : undefined}
                                        className={`flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${
                                            active
                                                ? 'bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-400 font-semibold'
                                                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-200'
                                        }`}
                                    >
                                        <Icon size={18} aria-hidden="true" />
                                        {tab.label}
                                        {tab.id === 'talonarios' && alertCount > 0 && (
                                            <span className="ml-auto flex h-2 w-2 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </nav>

                <div className="min-w-0 space-y-5">
                    {!canEdit && !OWN_PERMISSIONS.includes(activeTab) && (
                        <p role="note" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
                            {activeTab === 'impresora' ? 'Solo un administrador puede cambiar la impresora de la empresa' : 'Solo un administrador puede cambiar estas opciones'}
                        </p>
                    )}

                    {activeTab === 'preferencias' && <PreferencesTab {...tabProps} />}
                    {activeTab === 'temas' && <ThemesTab />}
                    {activeTab === 'campos-personalizados' && <CustomFieldsTab {...tabProps} />}
                    {activeTab === 'caja' && <RegistersTab {...tabProps} />}
                    {activeTab === 'impresora' && <PrinterTab {...tabProps} />}
                    {activeTab === 'pedidos' && <OrderModeTab {...tabProps} />}
                    {activeTab === 'numeracion' && <NumberingTab canEdit={canEdit} setDirty={setDirty} />}
                    {activeTab === 'clientes' && <CustomerPricingTab {...tabProps} canImportPrices={canImportPrices} />}
                    {activeTab === 'plazos' && <PaymentTermsTab {...legacyProps} />}
                    {activeTab === 'recordatorios' && <RemindersTab {...legacyProps} />}
                    {activeTab === 'talonarios' && <NcfTab {...tabProps} />}
                    {activeTab === 'ecf' && <div className="space-y-6"><EcfConfigPanel setDirty={setDirty} /></div>}
                    {activeTab === 'retenciones' && <WithholdingsTab {...legacyProps} />}
                    {activeTab === 'almacenes' && canManageWarehouses && <WarehousesTab />}
                    {activeTab === 'historial' && canViewHistory && <ChangeHistoryTab />}
                    {activeTab === 'correo' && <EmailTab {...tabProps} />}
                    {activeTab === 'plantillas-correo' && <EmailTemplatesTab {...tabProps} onOpenReminders={() => goTo('recordatorios')} />}
                </div>
            </div>
        </div>
    );
};

export default SettingsViewSQL;
