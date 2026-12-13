import React, { useState, useEffect } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useNavigationItems } from '../hooks/useNavigationItems.js';

const Sidebar = ({ setView, currentView, isMasterUser, currentRole: providedRole, isLimited = false, isRestaurant = false }) => {
    const [openGroups, setOpenGroups] = useState({});
    const navItems = useNavigationItems(providedRole, isMasterUser, isLimited, isRestaurant);

    useEffect(() => {
        navItems.forEach(item => {
            if (item.children?.some(child => child.id === currentView)) {
                setOpenGroups(prev => ({ ...prev, [item.id]: true }));
            }
        });
    }, [currentView, navItems]);

    const handleToggleGroup = (id) => {
        setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }));
    };

    const isChildActive = (children) => children?.some(child => child.id === currentView);

    return (
        <aside className="workspace-rail hidden lg:flex w-52 xl:w-56 shrink-0 flex-col">
            <nav aria-label="Módulos de Zenda ERP" className="flex-1 space-y-1 overflow-y-auto px-3 pb-6 pt-7 custom-scrollbar">
                <p className="px-3 pb-3 text-xs font-semibold text-ink-muted">Módulos</p>
                {navItems.map(item => {
                    const hasChildren = Array.isArray(item.children) && item.children.length > 0;
                    const active = currentView === item.id || (hasChildren && isChildActive(item.children));

                    if (!hasChildren) {
                        return (
                            <a
                                key={item.id}
                                href="#"
                                aria-current={active ? 'page' : undefined}
                                data-module={item.id}
                                onClick={(e) => { e.preventDefault(); setView(item.id); }}
                                className={`rail-item group relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 transition-colors duration-150 ${active ? 'bg-brand-50 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200' : 'text-ink-soft hover:text-ink hover:bg-surface-muted'}`}
                            >
                                {active && <span className="absolute right-2.5 h-1.5 w-1.5 rounded-full bg-brand-600 dark:bg-brand-300" aria-hidden="true" />}
                                <item.icon className={`h-5 w-5 shrink-0 transition-colors ${active ? 'text-brand-700 dark:text-brand-300' : 'text-ink-muted group-hover:text-ink'}`} />
                                <span className="hidden md:inline pr-2 text-[0.8125rem] font-semibold">{item.label}</span>
                            </a>
                        );
                    }

                    const expanded = openGroups[item.id] || false;

                    return (
                        <div key={item.id} className="space-y-1">
                            <button
                                type="button"
                                aria-expanded={expanded}
                                onClick={() => handleToggleGroup(item.id)}
                                className={`rail-item group relative flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-150 ${active ? 'text-brand-800 dark:text-brand-200' : 'text-ink-soft hover:text-ink hover:bg-surface-muted'}`}
                            >
                                {active && !expanded && <span className="absolute right-2.5 h-1.5 w-1.5 rounded-full bg-brand-600 dark:bg-brand-300" aria-hidden="true" />}
                                <item.icon className={`h-5 w-5 shrink-0 transition-colors ${active ? 'text-brand-700 dark:text-brand-300' : 'text-ink-muted group-hover:text-ink'}`} />
                                <span className="hidden md:inline flex-1 text-[0.8125rem] font-semibold">{item.label}</span>
                                <span className="ml-auto md:inline-flex hidden">
                                    {expanded ? <ChevronDown className="h-4 w-4 opacity-50" /> : <ChevronRight className="h-4 w-4 opacity-50" />}
                                </span>
                            </button>
                            {expanded && (
                                <div className="ml-5 mt-1 space-y-1 border-l border-line pl-3">
                                    {item.children.map(child => {
                                        const childActive = currentView === child.id;
                                        return (
                                            <a
                                                key={child.id}
                                                href="#"
                                                aria-current={childActive ? 'page' : undefined}
                                                onClick={(e) => { e.preventDefault(); setView(child.id); }}
                                                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${childActive ? 'bg-brand-50 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200 font-semibold' : 'text-ink-soft hover:text-ink hover:bg-surface-muted'}`}
                                            >
                                                {childActive && <span className="absolute -left-4 w-1.5 h-1.5 bg-brand-600 dark:bg-brand-300 rounded-full" />}
                                                <span className="hidden md:inline tracking-tight">{child.label}</span>
                                            </a>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </nav>
        </aside>
    );
};

export default Sidebar;