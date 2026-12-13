import { useMemo } from 'react';
import {
    ArrowLeftRight,
    Package,
    Users,
    ShoppingCart,
    FileText,
    LayoutDashboard,
    Truck,
    BarChart,
    PiggyBank,
    Tag,
    Shield,
    Receipt,
    Wallet,
    Coins,
    Scale,
    CreditCard,
    Clock3,
    Settings,
    ShoppingBag,
    ClipboardList,
    CalendarClock
} from 'lucide-react';
import { filterNavItemsByRole } from '../utils/permissions.js';

export const useNavigationItems = (role, isMasterUser, isLimited = false, isRestaurant = false) => {
    const finalRole = isMasterUser ? 'admin' : (role || 'viewer');

    const navItems = useMemo(() => {
        const financeChildren = [
            { id: 'finance-gift-cards', label: 'Tarjetas de regalo', icon: Tag },
            { id: 'finance-commissions', label: 'Comisiones', icon: Coins },
            { id: 'finance-sales-reports', label: 'Reportes de Ventas', icon: BarChart },
            { id: 'finance-cash-shifts', label: 'Turnos de Caja', icon: Clock3 },
            { id: 'finance-expenses', label: 'Gestión de Gastos', icon: Receipt },
            { id: 'finance-accounts-receivable', label: 'Cuentas por Cobrar', icon: Coins },
            { id: 'finance-accounts-payable', label: 'Cuentas por Pagar', icon: Wallet },
            { id: 'finance-fiscal-management', label: 'Gestión Fiscal', icon: Scale },
            { id: 'finance-accounting', label: 'Contabilidad', icon: CreditCard },
        ];

        const items = [
            { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
            { id: 'orders', label: isRestaurant ? 'Mesas' : 'Nuevo Pedido', icon: ShoppingCart },
            ...(isRestaurant ? [{ id: 'restaurant-kitchen', label: 'Cocina', icon: ClipboardList }] : []),
            { id: 'quotes', label: 'Cotizaciones', icon: ClipboardList },
            { id: 'invoices', label: 'Pedidos/Facturas', icon: FileText },
            { id: 'finance', label: 'Finanzas', icon: PiggyBank, children: financeChildren },
            { id: 'warehouse', label: 'Gestión de Almacén', icon: Package, children: [
                { id: 'products', label: 'Inventario de Productos', icon: Package },
                { id: 'expiry', label: 'Vencimientos', icon: CalendarClock },
                { id: 'inventory-counts', label: 'Conteos de inventario', icon: ClipboardList },
                { id: 'stock-transfers', label: 'Transferencias', icon: ArrowLeftRight },
                { id: 'shipments', label: 'Envíos', icon: Truck },
                { id: 'purchases-view', label: 'Compras', icon: ShoppingBag }
            ] },
            { id: 'offers', label: 'Ofertas', icon: Tag },
            { id: 'customers', label: 'Clientes', icon: Users },
            { id: 'suppliers', label: 'Proveedores', icon: Truck },
        ];

        items.push({ id: 'users', label: 'Gestionar Usuarios', icon: Shield });
        items.push({ id: 'settings', label: 'Configuración', icon: Settings });

        return filterNavItemsByRole(finalRole, items, isLimited);
    }, [finalRole, isLimited, isRestaurant]);

    return navItems;
};
