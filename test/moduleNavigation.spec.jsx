import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LayoutDashboard, Package, ShoppingBag, ArrowLeftRight } from 'lucide-react';
import MobileMenuDrawer from '../src/components/ui/MobileMenuDrawer.jsx';
import MobileNavBar from '../src/components/ui/MobileNavBar.jsx';

const navItems = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'warehouse', label: 'Gestión de Almacén', icon: Package, children: [
    { id: 'purchases-view', label: 'Compras', icon: ShoppingBag },
    { id: 'stock-transfers', label: 'Transferencias', icon: ArrowLeftRight },
  ] },
];

it('busca por etiqueta y grupo sin exigir tildes y abre el único resultado con Enter', () => {
  const onNavigate = vi.fn();
  const onClose = vi.fn();
  render(<MobileMenuDrawer isOpen navItems={navItems} currentView="dashboard" onNavigate={onNavigate} onClose={onClose} />);
  const search = screen.getByRole('searchbox', { name: 'Buscar módulos' });
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: 'almacen compras' } });
  expect(screen.getByRole('button', { name: 'Compras' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Transferencias' })).toBeNull();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onNavigate).toHaveBeenCalledWith('purchases-view');
  expect(onClose).toHaveBeenCalledOnce();
});

it('conserva solo los accesos permitidos y señala los módulos que viven en Más', () => {
  render(<MobileNavBar navItems={navItems} currentView="purchases-view" menuOpen={false} onNavigate={() => {}} onOpenMenu={() => {}} />);
  const nav = within(screen.getByRole('navigation', { name: 'Accesos directos' }));
  expect(nav.getByRole('button', { name: 'Inicio' })).toBeInTheDocument();
  expect(nav.queryByRole('button', { name: 'Ventas' })).toBeNull();
  expect(nav.getByRole('button', { name: 'Más' })).toHaveAttribute('aria-current', 'true');
});
