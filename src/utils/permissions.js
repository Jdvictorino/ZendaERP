export const ROLE_OPTIONS = [
  { value: 'admin', label: 'Administrador' },
  { value: 'manager', label: 'Gerente' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'cashier', label: 'Cajero' },
  { value: 'driver', label: 'Repartidor' },
  { value: 'accountant', label: 'Contador' },
  { value: 'viewer', label: 'Solo Lectura' },
];

// Cargo: el puesto del empleado (solo informativo, sale en el perfil y en documentos).
// Los permisos de acceso los da el rol (ROLE_OPTIONS); un cargo no da acceso a nada.
export const CARGO_OPTIONS = [
  'Propietario', 'Administrador', 'Gerente general', 'Gerente de tienda', 'Supervisor',
  'Cajero', 'Vendedor', 'Repartidor', 'Encargado de almacén', 'Contador', 'Asistente administrativo'
];

// Qué pantallas ve cada rol. El backend usa la misma tabla (backend/src/permissions.js) para autorizar.
export const VIEW_PERMISSIONS = {
  dashboard: ['admin', 'manager', 'supervisor', 'cashier', 'accountant', 'viewer'],
  orders: ['admin', 'manager', 'supervisor', 'cashier'],
  'restaurant-tables': ['admin', 'manager', 'supervisor', 'cashier'],
  'restaurant-kitchen': ['admin', 'manager', 'supervisor', 'cashier', 'viewer'],
  quotes: ['admin', 'manager', 'supervisor', 'cashier'],
  invoices: ['admin', 'manager', 'supervisor', 'cashier', 'accountant'],
  products: ['admin', 'manager', 'supervisor'],
  expiry: ['admin', 'manager', 'supervisor'],
  purchases: ['admin', 'manager', 'supervisor'],
  'purchases-view': ['admin', 'manager', 'supervisor', 'accountant'],
  'inventory-counts': ['admin', 'manager', 'supervisor'],
  'stock-transfers': ['admin', 'manager', 'supervisor'],
  customers: ['admin', 'manager', 'supervisor', 'cashier', 'accountant'],
  suppliers: ['admin', 'manager', 'accountant'],
  'finance-commissions': ['admin'],
  'finance-gift-cards': ['admin'],
  'finance-sales-reports': ['admin', 'manager', 'accountant'],
  'finance-cash-shifts': ['admin', 'manager', 'supervisor'],
  'finance-expenses': ['admin', 'manager', 'accountant'],
  'finance-accounts-receivable': ['admin', 'manager', 'accountant'],
  'finance-accounts-payable': ['admin', 'manager', 'accountant'],
  'finance-fiscal-management': ['admin', 'manager', 'accountant'],
  'finance-accounting': ['admin', 'accountant'],
  'import-products': ['admin', 'manager', 'supervisor'],
  shipments: ['admin', 'manager', 'supervisor', 'cashier', 'driver'],
  'delivery-confirm': ['driver', 'admin'],
  users: ['admin'],
  offers: ['admin', 'manager'],
  'company-profile': ['admin', 'manager', 'supervisor', 'cashier', 'driver', 'accountant', 'viewer'],
  settings: ['admin', 'manager'],
};

export const canAccessView = (role, view) => {
  if (!view) return false;
  if (role === 'admin') return true;
  const allowed = VIEW_PERMISSIONS[view];
  if (!allowed) return false;
  return allowed.includes(role);
};

// Pantallas financieras y la configuración de la empresa: un usuario de sucursal no las ve (el servidor también las corta con 403)
export const BRANCH_HIDDEN_VIEWS = ['finance-accounts-receivable', 'finance-accounts-payable', 'finance-expenses', 'finance-fiscal-management', 'finance-accounting', 'settings'];

export const filterNavItemsByRole = (role, navItems = [], isLimited = false) => {
  return navItems
    .map((item) => {
      if (isLimited && BRANCH_HIDDEN_VIEWS.includes(item.id)) return null;
      if (item.children) {
        const filteredChildren = filterNavItemsByRole(role, item.children, isLimited);
        if (filteredChildren.length === 0 && !canAccessView(role, item.id)) {
          return null;
        }
        return { ...item, children: filteredChildren };
      }
      return canAccessView(role, item.id) ? item : null;
    })
    .filter(Boolean);
};

export const getRoleLabel = (role) => ROLE_OPTIONS.find((opt) => opt.value === role)?.label || 'Sin permisos asignados';
