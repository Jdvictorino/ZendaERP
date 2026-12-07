import React, { useState, useEffect } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useNavigationItems } from '../hooks/useNavigationItems.js';

const Sidebar = ({ setView, currentView, isMasterUser, currentRole: providedRole, isLimited = false }) => {
    const [openGroups, setOpenGroups] = useState({});
    const navItems = useNavigationItems(providedRole, isMasterUser, isLimited);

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
        <aside className="hidden lg:flex w-56 xl:w-60 shrink-0 bg-night-950 text-white flex-col border-r border-white/10">
            <div className="h-16 shrink-0 flex items-center px-5 border-b border-white/10">
                <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="Zenda ERP" className="h-9 w-9 shrink-0 rounded-lg" />
                <span className="ml-3 text-lg font-bold tracking-tight">Zenda ERP</span>
            </div>
            <nav aria-label="Módulos de Zenda ERP" className="flex-1 py-4 px-3 space-y-1 overflow-y-auto custom-scrollbar">
                {navItems.map(item => {
                    const hasChildren = Array.isArray(item.children) && item.children.length > 0;
                    const active = currentView === item.id || (hasChildren && isChildActive(item.children));

                    if (!hasChildren) {
                        return (
                            <a
                                key={item.id}
                                href="#"
                                aria-current={active ? 'page' : undefined}
                                onClick={(e) => { e.preventDefault(); setView(item.id); }}
                                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150 ${active ? 'bg-brand-400/20 text-brand-200' : 'text-gray-300 hover:text-white hover:bg-white/5'}`}
                            >
                                {active && <span className="absolute left-0 w-1 h-5 bg-brand-300 rounded-r-full" />}
                                <item.icon className={`h-5 w-5 shrink-0 transition-colors ${active ? 'text-brand-300' : 'text-gray-400 group-hover:text-gray-200'}`} />
                                <span className="hidden md:inline font-semibold text-sm">{item.label}</span>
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
                                className={`group relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ${active ? 'text-white' : 'text-gray-300 hover:text-white hover:bg-white/5'}`}
                            >
                                {active && !expanded && <span className="absolute left-0 w-1 h-5 bg-brand-300 rounded-r-full" />}
                                <item.icon className={`h-5 w-5 shrink-0 transition-colors ${active ? 'text-brand-300' : 'text-gray-400 group-hover:text-gray-200'}`} />
                                <span className="hidden md:inline font-semibold text-sm flex-1">{item.label}</span>
                                <span className="ml-auto md:inline-flex hidden">
                                    {expanded ? <ChevronDown className="h-4 w-4 opacity-50" /> : <ChevronRight className="h-4 w-4 opacity-50" />}
                                </span>
                            </button>
                            {expanded && (
                                <div className="ml-5 mt-1 space-y-1 border-l border-white/15 pl-3">
                                    {item.children.map(child => {
                                        const childActive = currentView === child.id;
                                        return (
                                            <a
                                                key={child.id}
                                                href="#"
                                                aria-current={childActive ? 'page' : undefined}
                                                onClick={(e) => { e.preventDefault(); setView(child.id); }}
                                                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${childActive ? 'bg-brand-400/15 text-brand-200 font-semibold' : 'text-gray-400 hover:text-white'}`}
                                            >
                                                {childActive && <span className="absolute -left-4 w-1.5 h-1.5 bg-brand-300 rounded-full" />}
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