/**
 * Vista del Dashboard - Versión SQL
 * Migrada de Firebase a PostgreSQL API
 */
import React, { useMemo, useEffect, useState } from 'react';
import api from '../api/client.js';
import { canAccessView } from '../utils/permissions.js';
import { formatCurrency } from '../utils/formatCurrency.js';
import { DollarSign, CreditCard, BarChart as BarChartIcon, ShoppingCart, AlertTriangle, Sun, CalendarDays, UserPlus, Ticket, TrendingUp, Award, Target, Loader2 } from 'lucide-react';
import { getInventoryAlerts } from '../utils/inventory.js';
import { useApiCrud } from '../hooks/useApi.js';
import { storedUserIsLimited } from '../hooks/useBranchScope.js';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';
import KpiCard from '../components/ui/KpiCard.jsx';
import PageSkeleton from '../components/ui/Skeleton.jsx';
import { baseQuantity, roundQty } from '../utils/units.js';
import { isVoidInvoice } from '../utils/invoiceStatus.js';

// Las tarjetas de indicadores usan el componente único KpiCard
const StatCard = ({ title, ...rest }) => <KpiCard label={title} {...rest} />;

const parseTimestamp = (value) => {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (value?.seconds) return new Date(value.seconds * 1000);
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getCustomerCreatedDate = (customer) => {
    if (!customer) return null;
    const source = customer.createdAt
        ?? customer.createdDate
        ?? customer.created_at
        ?? customer.registrationDate
        ?? customer.registeredAt
        ?? customer.createdOn
        ?? customer.created
        ?? customer.date;
    return parseTimestamp(source);
};

const normalizeAmount = (value) => {
    if (value == null) return 0;
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : 0;
    }
    if (typeof value === 'string') {
        const parsed = parseFloat(value.replace(/[^0-9.-]/g, ''));
        return Number.isNaN(parsed) ? 0 : parsed;
    }
    const parsed = Number(value);
    return Number.isNaN(parsed) ? 0 : parsed;
};

const DashboardViewSQL = ({ setView, companyProfile, currentUserProfile }) => {
    // Cargar datos desde API
    const limited = storedUserIsLimited();
    const [branchId, setBranchId] = useBranchFilter('dashboard');
    // Aviso de vencimientos: solo para quien ve Vencimientos; si falla, no se muestra
    const [expiry, setExpiry] = useState(null);
    useEffect(() => {
        if (!canAccessView(currentUserProfile?.role, 'expiry') && !currentUserProfile?.isAdmin) return;
        Promise.resolve(api.lots?.summary(branchId ? { branchId } : undefined)).then((s) => setExpiry(s || null)).catch(() => setExpiry(null));
    }, [currentUserProfile?.role, currentUserProfile?.isAdmin, branchId]);
    const { data: invoicesData, loading: loadingInvoices } = useApiCrud('/invoices', { params: branchId ? { branchId } : undefined });
    const { data: productsData, loading: loadingProducts } = useApiCrud('/products');
    const { data: customersData, loading: loadingCustomers } = useApiCrud('/customers');
    const { data: expensesData, loading: loadingExpenses } = useApiCrud('/expenses', { autoFetch: !limited });
    
    // La API devuelve arrays directamente (el hook ya extrae .data de la respuesta)
    const invoices = Array.isArray(invoicesData) ? invoicesData : (invoicesData?.data || []);
    const products = Array.isArray(productsData) ? productsData : (productsData?.data || []);
    const customers = Array.isArray(customersData) ? customersData : (customersData?.data || []);
    const expenses = Array.isArray(expensesData) ? expensesData : (expensesData?.data || []);
    const creditNotes = []; // TODO: Añadir endpoint de creditNotes

    const loading = loadingInvoices || loadingProducts || loadingCustomers || loadingExpenses;

    const safeInvoices = invoices || [];
    const safeExpenses = expenses || [];
    const safeCreditNotes = creditNotes || [];
    const safeProducts = products || [];
    const inventoryAlerts = useMemo(() => getInventoryAlerts(safeProducts, companyProfile), [safeProducts, companyProfile]);
    const safeCustomers = customers || [];
    const currency = companyProfile?.currency || 'USD';

    const totalRevenue = useMemo(() => safeInvoices.reduce((sum, inv) => sum + normalizeAmount(inv.total ?? inv.paidAmount ?? inv.amount), 0), [safeInvoices]);
    const totalExpenses = useMemo(() => safeExpenses.reduce((sum, exp) => sum + normalizeAmount(exp.totalMontoFacturado ?? exp.montoFacturado ?? exp.total ?? exp.amount), 0), [safeExpenses]);
    const totalRefunds = useMemo(() => safeCreditNotes.reduce((sum, cn) => sum + normalizeAmount(cn.amount ?? cn.total ?? cn.value), 0), [safeCreditNotes]);
    const netProfit = useMemo(() => totalRevenue - totalExpenses - totalRefunds, [totalRevenue, totalExpenses, totalRefunds]);
    const pendingOrders = useMemo(() => safeInvoices.filter(inv => inv.status !== 'Completado' && !isVoidInvoice(inv)).length, [safeInvoices]);
    const lowStockCount = inventoryAlerts?.lowStock?.length || 0;
    
    const todayRevenue = useMemo(() => {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        return safeInvoices.reduce((sum, inv) => {
            if (isVoidInvoice(inv)) return sum;
            const invDate = parseTimestamp(inv.date);
            if (invDate && invDate >= todayStart) {
                return sum + normalizeAmount(inv.total ?? inv.paidAmount ?? inv.amount);
            }
            return sum;
        }, 0);
    }, [safeInvoices]);

    const weeklyRevenue = useMemo(() => {
        const start = new Date();
        start.setDate(start.getDate() - 6);
        start.setHours(0, 0, 0, 0);
        return safeInvoices.reduce((sum, inv) => {
            if (isVoidInvoice(inv)) return sum;
            const invDate = parseTimestamp(inv.date);
            if (invDate && invDate >= start) {
                return sum + normalizeAmount(inv.total ?? inv.paidAmount ?? inv.amount);
            }
            return sum;
        }, 0);
    }, [safeInvoices]);

    const averageTicket = useMemo(() => {
        const validInvoices = safeInvoices.filter(inv => !isVoidInvoice(inv));
        const total = validInvoices.reduce((sum, inv) => sum + normalizeAmount(inv.total ?? inv.paidAmount ?? inv.amount), 0);
        return validInvoices.length ? total / validInvoices.length : 0;
    }, [safeInvoices]);

    const newCustomers30 = useMemo(() => {
        const threshold = new Date();
        threshold.setDate(threshold.getDate() - 30);
        threshold.setHours(0, 0, 0, 0);
        return safeCustomers.filter(customer => {
            const created = getCustomerCreatedDate(customer);
            return created ? created >= threshold : false;
        }).length;
    }, [safeCustomers]);

    const topProducts = useMemo(() => {
        const threshold = new Date();
        threshold.setDate(threshold.getDate() - 30);
        threshold.setHours(0, 0, 0, 0);
        const map = new Map();
        safeInvoices.forEach(inv => {
            if (isVoidInvoice(inv)) return;
            const invDate = parseTimestamp(inv.date);
            if (!invDate || invDate < threshold) return;
            (inv.items || []).forEach(item => {
                const key = item.productId || item.name;
                const current = map.get(key) || { name: item.name || item.productName || 'Producto', revenue: 0, quantity: 0 };
                const quantity = Number(item.quantity) || 0;
                // Ingreso = base guardada sin ITBIS (en carritos sin base: precio * cantidad)
                const revenue = item.subtotal != null ? normalizeAmount(item.subtotal) : normalizeAmount(item.unitPrice || item.price) * quantity;
                current.quantity = roundQty(current.quantity + baseQuantity({ quantity, factor: item.packagingFactor ?? 1 }));
                current.revenue += revenue;
                map.set(key, current);
            });
        });
        return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    }, [safeInvoices]);

    const recentMovements = useMemo(() => {
        const combined = [
            ...safeInvoices.map(inv => ({
                id: inv.id,
                type: 'income',
                label: inv.customerName ? `Venta a ${inv.customerName}` : `Pedido #${inv.orderNumber || inv.id}`,
                amount: normalizeAmount(inv.total ?? inv.paidAmount),
                date: parseTimestamp(inv.date),
            })),
            ...safeExpenses.map(exp => ({
                id: exp.id,
                type: 'expense',
                label: exp.supplierName ? `Compra a ${exp.supplierName}` : 'Gasto registrado',
                amount: normalizeAmount(exp.totalMontoFacturado ?? exp.montoFacturado ?? exp.total ?? exp.amount),
                date: parseTimestamp(exp.invoiceDate || exp.date),
            })),
        ].filter(entry => entry.date);

        return combined.sort((a, b) => b.date - a.date).slice(0, 6);
    }, [safeInvoices, safeExpenses]);

    if (loading) {
        return (
            <PageSkeleton label="Cargando dashboard..." />
        );
    }

    return (
        <div className="dashboard-workspace">
            <section className="dashboard-welcome" aria-labelledby="dashboard-title">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h2 id="dashboard-title">Tu negocio, al día.</h2>
                    <p>Consulta tus ventas, existencias y movimientos.</p>
                </div>
                <BranchFilter value={branchId} onChange={setBranchId} />
            </div>
                <div className="dashboard-actions">
                    <div className="flex flex-wrap gap-2" aria-label="Acciones rápidas">
                        <button
                            onClick={() => setView('orders')}
                            className="dashboard-action dashboard-action-primary"
                        >
                            <ShoppingCart size={17} />
                            <span className="text-xs font-bold">Nueva venta</span>
                        </button>
                        {!limited && <button
                            onClick={() => setView('finance-expenses')}
                            className="dashboard-action"
                        >
                            <CreditCard size={17} />
                            <span className="text-xs font-bold">Gasto</span>
                        </button>}
                        <button
                            onClick={() => setView('finance-sales-reports')}
                            className="dashboard-action"
                        >
                            <BarChartIcon size={17} />
                            <span className="text-xs font-bold">Reporte</span>
                        </button>
                    </div>
                </div>
            </section>
            {expiry && (expiry.expired > 0 || expiry.expiringSoon > 0) && (
                <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800 dark:border-warning-900 dark:bg-warning-950/40 dark:text-warning-300">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{expiry.expired} {expiry.expired === 1 ? 'producto con lotes vencidos' : 'productos con lotes vencidos'} · {expiry.expiringSoon} por vencer</span>
                    <button type="button" onClick={() => setView('expiry')} className="ml-auto min-h-[44px] font-semibold underline">Ver vencimientos</button>
                </div>
            )}
            <div className="dashboard-key-metrics kpi-grid" aria-label="Indicadores principales">
                <StatCard
                    title="Ventas Hoy"
                    value={formatCurrency(todayRevenue, currency)}
                    icon={Sun}
                    tone="warning"
                />
                <StatCard 
                    title="Ingresos Brutos" 
                    value={formatCurrency(totalRevenue, currency)} 
                    icon={DollarSign}
                    tone="brand"
                />
                {!limited && <StatCard 
                    title="Gastos y Reembolsos" 
                    value={formatCurrency(totalExpenses + totalRefunds, currency)} 
                    icon={CreditCard}
                    tone="danger"
                />}
                {!limited && <StatCard 
                    title="Ganancia Neta" 
                    value={formatCurrency(netProfit, currency)} 
                    icon={TrendingUp}
                    tone={netProfit >= 0 ? "success" : "danger"}
                />}
                <StatCard 
                    title="Ticket Promedio" 
                    value={formatCurrency(averageTicket, currency)} 
                    icon={Target}
                    tone="brand"
                />
            </div>

            <div className="dashboard-details">
                <div className="card dashboard-panel">
                    <div className="flex items-center gap-3 mb-6">
                        <div className="p-2.5 rounded-xl bg-brand-50 dark:bg-brand-900/30">
                            <ShoppingCart className="text-brand-600 dark:text-brand-400" size={20} />
                        </div>
                        <h3 className="dashboard-panel-title">Productos más vendidos</h3>
                    </div>
                    <ul className="divide-y divide-line">
                        {topProducts.length === 0 && <p className="text-sm text-ink-muted dark:text-gray-400 text-center py-4 italic">Sin ventas recientes.</p>}
                        {topProducts.map((product, idx) => (
                            <li key={product.name} className="flex items-center justify-between min-w-0 gap-3 py-3 hover:bg-brand-50 dark:hover:bg-brand-400/10 transition-colors">
                                <div className="flex min-w-0 items-center gap-3 flex-1">
                                    <span className="shrink-0 font-semibold text-xs w-8 h-8 rounded-lg bg-brand-100 text-brand-800 flex items-center justify-center">{idx + 1}</span>
                                    <div>
                                        <p className="font-bold text-sm text-ink dark:text-gray-200">{product.name}</p>
                                        <p className="text-xs font-medium text-ink-muted dark:text-gray-400">{product.quantity} unidades vendidas</p>
                                    </div>
                                </div>
                                <span className="font-bold text-brand-600 dark:text-brand-400 text-sm tracking-tight">{formatCurrency(product.revenue, currency)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
                <div className="card dashboard-panel">
                    <div className="flex items-center gap-3 mb-6">
                        <div className="p-2.5 rounded-xl bg-success-50 dark:bg-success-900/30">
                            <TrendingUp className="text-success-600 dark:text-success-400" size={20} />
                        </div>
                        <h3 className="dashboard-panel-title">Últimos movimientos</h3>
                    </div>
                    <ul className="divide-y divide-line">
                        {recentMovements.length === 0 && <p className="text-sm text-ink-muted dark:text-gray-400 text-center py-4 italic">Sin movimientos recientes.</p>}
                        {recentMovements.map(mov => (
                            <li key={`${mov.type}-${mov.id || mov.label}`}
                                className="flex justify-between items-center min-w-0 gap-3 py-3 hover:bg-brand-50 dark:hover:bg-brand-400/10 transition-colors">
                                <div className="flex-1">
                                    <p className="font-bold text-sm text-ink dark:text-gray-200">{mov.label}</p>
                                    <p className="text-xs font-medium text-ink-muted">{mov.date.toLocaleDateString()} • {mov.date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className={`font-bold text-xs px-3 py-1 rounded-full ${mov.type === 'income' ? 'bg-success-100 text-success-700 dark:bg-success-900/30 dark:text-success-400' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'}`}>
                                        {mov.type === 'income' ? '+' : '-'}{formatCurrency(Math.abs(mov.amount), currency)}
                                    </span>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
            <section aria-label="Actividad del negocio">
                <h3 className="dashboard-panel-title mb-3">Actividad del negocio</h3>
            <div className="kpi-grid dashboard-secondary">
                <StatCard
                    title="Ventas 7 días"
                    value={formatCurrency(weeklyRevenue, currency)}
                    icon={CalendarDays}
                    tone="info"
                />
                <StatCard
                    title="Pedidos Activos"
                    value={pendingOrders}
                    icon={ShoppingCart}
                    tone="info"
                    onClick={() => setView('invoices')}
                />
                <StatCard
                    title="Productos con Bajo Stock"
                    value={lowStockCount}
                    icon={AlertTriangle}
                    tone="warning"
                    onClick={() => setView('products')}
                />
                <StatCard
                    title="Clientes Nuevos (30 días)"
                    value={newCustomers30}
                    icon={UserPlus}
                    tone="success"
                    onClick={() => setView('customers')}
                />

            </div>

            </section>
        </div>
    );
};

export default DashboardViewSQL;
