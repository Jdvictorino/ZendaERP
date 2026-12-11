import React from 'react';
import { LayoutDashboard, ShoppingCart, FileText, Users, Menu } from 'lucide-react';

const MobileNavBar = ({ currentView, navItems, onNavigate, onOpenMenu, menuOpen }) => {
  const items = [
    { id: 'dashboard', label: 'Inicio', icon: LayoutDashboard },
    { id: 'orders', label: 'Ventas', icon: ShoppingCart },
    { id: 'invoices', label: 'Facturas', icon: FileText },
    { id: 'customers', label: 'Clientes', icon: Users },
  ].filter((item) => navItems.some((entry) => entry.id === item.id));
  const inMore = !items.some((item) => item.id === currentView);

  return (
    <nav aria-label="Accesos directos" className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-surface border-t border-line px-1 pb-safe shadow-[0_-4px_16px_#30272014]">
      <div className="flex items-center justify-around h-16">
        {items.map((item) => {
          const isActive = currentView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center w-full h-full gap-1 transition-colors ${
                isActive 
                  ? 'text-brand-600 dark:text-brand-400' 
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <div className={`relative px-3 py-1 rounded-lg transition-colors ${isActive ? 'bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-200' : ''}`}>
                <item.icon size={22} strokeWidth={isActive ? 2.5 : 2} />
              </div>
              <span className={`text-[11px] font-semibold ${isActive ? 'text-ink' : ''}`}>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          aria-current={inMore ? true : undefined}
          onClick={onOpenMenu}
          className={`flex flex-col items-center justify-center w-full h-full gap-1 ${inMore ? 'text-ink' : 'text-ink-muted hover:text-ink'}`}
        >
          <div className={`p-1.5 rounded-xl ${inMore ? 'bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-200' : ''}`}>
            <Menu size={22} />
          </div>
          <span className="text-[11px] font-semibold">Más</span>
        </button>
      </div>
    </nav>
  );
};

export default MobileNavBar;
