import BrandLogo from './ui/BrandLogo.jsx';
import React from 'react';
import { Building, LogOut, ShieldCheck, Sun, Moon, Search } from 'lucide-react';
import { toggleTheme } from '../utils/theme.js';
import { AlertCenter } from './AlertCenter.jsx';
import './Header.css';

// --- CAMBIO 1: Recibe 'onProfileUpdate' como prop ---
const Header = ({ user, isMasterUser, companyProfile, onLogout, onProfileUpdate, currentUserProfile, onEmployeeProfileUpdate, onNavigate, onOpenModules, onEditCurrentUser, onOpenSecurity }) => {

    return (
        <>
            <header data-tour="header" className="workspace-header relative z-40 flex h-[4.5rem] shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 sm:px-4 md:px-6 pt-safe">
                <div className="flex min-w-0 items-center gap-2 sm:gap-4">
                    <div className="flex shrink-0 items-center gap-2" aria-label="Zenda ERP">
                        <BrandLogo alt="" className="h-9 w-9 rounded-lg" />
                        <span className="workspace-brand hidden sm:inline" aria-hidden="true">Zenda ERP</span>
                    </div>
                    <span className="hidden h-6 w-px shrink-0 bg-line sm:block" aria-hidden="true" />
                    <button 
                        data-tour="header-logo" 
                        onClick={() => onNavigate?.('company-profile')}
                        className="flex min-w-0 items-center gap-2 sm:gap-3 text-left"
                        title={isMasterUser ? 'Configuración de empresa' : 'Ver información de empresa'}
                    >
                        {companyProfile.logo ? (
                            <div className="h-9 w-9 shrink-0 rounded-lg overflow-hidden flex items-center justify-center hover:ring-2 hover:ring-brand-500 transition-colors cursor-pointer ring-1 ring-line">
                                <img src={companyProfile.logo} alt="Logo" className="w-full h-full object-contain"/>
                            </div>
                        ) : (
                            <div className="hidden h-8 w-8 shrink-0 rounded-lg bg-brand-50 sm:flex dark:bg-brand-900/30 items-center justify-center hover:ring-2 hover:ring-brand-500 transition-all cursor-pointer shadow-sm">
                                <Building size={20} className="text-brand-600 dark:text-brand-400" />
                            </div>
                        )}
                        <span className="min-w-0 max-w-[14rem] truncate text-xs font-semibold text-ink sm:text-sm">
                            {companyProfile.name || 'Mi Empresa'}
                        </span>
                    </button>
                </div>
                <button type="button" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={onOpenModules}
                    className="hidden lg:flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface-muted px-3 text-sm font-semibold text-ink-soft hover:border-brand-500 hover:text-ink">
                    <Search size={17} aria-hidden="true" /> Buscar módulos
                </button>
                <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                    {/* Avatar + user info */}
                    <div className="flex items-center gap-3">
                        {/* Avatar */}
                        {(() => {
                            const photoUrl = currentUserProfile?.photoURL || null;
                            const displayName = currentUserProfile ? `${currentUserProfile.firstName || ''} ${currentUserProfile.lastName || ''}`.trim() : (user?.email || '');
                            const rawCargo = currentUserProfile?.cargo || (isMasterUser ? 'Administrador' : 'Usuario');
                            const roleLabel = rawCargo ? `${rawCargo.charAt(0).toUpperCase()}${rawCargo.slice(1)}` : (isMasterUser ? 'Administrador' : 'Usuario');
                            const initials = (currentUserProfile?.firstName ? currentUserProfile.firstName[0] : '') + (currentUserProfile?.lastName ? currentUserProfile.lastName[0] : '');
                            return (
                                <div className="relative flex items-center gap-2 md:gap-3">
                                    <button 
                                        onClick={() => {
                                            onEditCurrentUser?.();
                                        }} 
                                        className="w-9 h-9 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-800 flex items-center justify-center hover:ring-2 hover:ring-brand-500 transition-all cursor-pointer shadow-inner"
                                        title="Editar mi perfil"
                                    >
                                        {photoUrl ? (
                                            <img src={photoUrl} alt="Avatar" className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="text-xs font-bold text-ink-soft dark:text-gray-300">{initials || (user?.email ? (user.email[0] || 'U').toUpperCase() : 'U')}</span>
                                        )}
                                    </button>

                                    <div className="hidden sm:flex flex-col text-sm text-ink-soft dark:text-gray-300">
                                        <span className="font-bold text-ink dark:text-gray-100 leading-tight">{displayName || user?.email}</span>
                                        <span className="text-xs">
                                            <span className={`${isMasterUser ? 'inline-flex items-center gap-1 bg-success-100/80 text-success-800 dark:bg-success-900/30 dark:text-success-400 px-2 py-0.5 rounded-full text-xs font-semibold' : 'inline-flex items-center gap-1 bg-brand-100/80 text-brand-800 dark:bg-brand-900/30 dark:text-brand-400 px-2 py-0.5 rounded-full text-xs font-semibold'}`}>
                                                <ShieldCheck size={10} />
                                                {roleLabel}
                                            </span>
                                        </span>
                                    </div>
                                    {/* Mobile: show badge under avatar when screen is small */}
                                    <div className="sm:hidden flex items-center">
                                        <span className={`${isMasterUser ? 'bg-success-500 w-2 h-2 rounded-full ring-2 ring-surface absolute top-0 right-0' : 'bg-brand-500 w-2 h-2 rounded-full ring-2 ring-surface absolute top-0 right-0'}`}></span>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>

                    {/* Separador visual */}
                    <div className="hidden sm:block w-px h-6 bg-gray-200 dark:bg-gray-700 mx-2" />
                    
                    <div className="flex items-center gap-1">
                        {/* Botón de tema */}
                        <button 
                            onClick={() => toggleTheme()} 
                            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-surface-muted transition-colors text-ink-soft"
                            aria-label="Cambiar tema"
                        >
                            <Sun size={18} className="hidden dark:inline" />
                            <Moon size={18} className="inline dark:hidden" />
                        </button>
                        
                        {/* Alert Center */}
                        <AlertCenter 
                          userRole={currentUserProfile?.role || (isMasterUser ? 'admin' : 'cashier')} 
                          onNavigate={onNavigate}
                        />
                        
                        {onOpenSecurity && (
                            <button type="button" onClick={onOpenSecurity}
                                className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-surface-muted"
                                aria-label="Seguridad de la cuenta" title="Seguridad de la cuenta">
                                <ShieldCheck size={18} aria-hidden="true" />
                            </button>
                        )}
                        {/* Botón cerrar sesión */}
                        <button 
                            onClick={onLogout} 
                            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-danger-700 dark:text-danger-400 hover:bg-danger-50 dark:hover:bg-danger-900/30 transition-colors"
                            aria-label="Cerrar sesión"
                        >
                            <LogOut size={18} />
                        </button>
                    </div>
                </div>
            </header>
        </>
    );
};

export default Header;