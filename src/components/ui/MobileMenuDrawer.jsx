import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Search } from 'lucide-react';
import Modal from './Modal.jsx';
import Input from './Input.jsx';

const searchable = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const MobileMenuDrawer = ({ isOpen, onClose, navItems, currentView, onNavigate }) => {
  const [openGroups, setOpenGroups] = useState({});
  const [query, setQuery] = useState('');
  const fieldId = useId();
  const fieldRef = useRef(null);

  useEffect(() => {
    if (isOpen) setOpenGroups(Object.fromEntries(navItems.filter((item) => item.children?.some((child) => child.id === currentView)).map((item) => [item.id, true])));
    else setQuery('');
  }, [isOpen, currentView, navItems]);

  const words = searchable(query).trim().split(/\s+/).filter(Boolean);
  const matches = (label) => words.every((word) => searchable(label).includes(word));
  const filtered = navItems.flatMap((item) => {
    if (!item.children?.length) return matches(item.label) ? [item] : [];
    const children = item.children.filter((child) => matches(item.label + ' ' + child.label));
    return children.length ? [{ ...item, children }] : [];
  });

  const openView = (id) => {
    onClose();
    onNavigate(id);
  };

  const link = (item) => (
    <button type="button" key={item.id} aria-current={currentView === item.id ? 'page' : undefined}
      className="module-menu-link" onClick={() => openView(item.id)}>
      <item.icon size={18} aria-hidden="true" />
      <span>{item.label}</span>
      <ArrowUpRight size={15} aria-hidden="true" className="ml-auto opacity-50" />
    </button>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Ir a un módulo" size="md" className="!max-h-[min(85dvh,42rem)]" initialFocusRef={fieldRef}>
      <div className="pb-safe">
        <label htmlFor={fieldId} className="sr-only">Buscar módulos</label>
        <Input id={fieldId} ref={fieldRef} type="search" value={query} placeholder="Buscar módulos"
          leftIcon={<Search size={18} aria-hidden="true" />} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const destinations = filtered.flatMap((item) => item.children || [item]);
            if (!event.nativeEvent.isComposing && event.key === 'Enter' && words.length && destinations.length === 1) {
              event.preventDefault();
              openView(destinations[0].id);
            }
          }} />
        <nav aria-label="Destinos disponibles" className="mt-3 space-y-0.5">
          {filtered.map((item) => {
            if (!item.children?.length) return link(item);
            const expanded = words.length > 0 || Boolean(openGroups[item.id]);
            return (
              <div key={item.id}>
                {words.length > 0 ? (
                  <p className="px-3 pb-1 pt-3 text-xs font-semibold text-ink-muted">{item.label}</p>
                ) : (
                  <button type="button" aria-expanded={expanded} aria-controls={fieldId + '-' + item.id} className="module-menu-link"
                    onClick={() => setOpenGroups((groups) => ({ ...groups, [item.id]: !groups[item.id] }))}>
                    <item.icon size={18} aria-hidden="true" />
                    <span>{item.label}</span>
                    <ChevronDown size={16} aria-hidden="true" className={'ml-auto opacity-60 ' + (expanded ? 'rotate-180' : '')} />
                  </button>
                )}
                <div id={fieldId + '-' + item.id} hidden={!expanded} className="ml-5 border-l border-line pl-2">
                  {item.children.map(link)}
                </div>
              </div>
            );
          })}
        </nav>
        <p role="status" className={filtered.length ? 'sr-only' : 'px-3 py-5 text-sm text-ink-muted'}>
          {filtered.length ? '' : 'No hay módulos que coincidan con la búsqueda.'}
        </p>
      </div>
    </Modal>
  );
};

export default MobileMenuDrawer;

