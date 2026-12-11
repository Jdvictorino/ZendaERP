import React from 'react';
import { ArrowLeft, X } from 'lucide-react';

export default function PageBanner({ title, subtitle, heading, children, className = '' }) {
  return (
    <header className={'page-banner ' + className}>
      <div className="page-banner-heading">
        {heading || <><h2 className="page-title">{title}</h2>{subtitle && <p className="page-subtitle">{subtitle}</p>}</>}
      </div>
      {children && <div className="page-banner-actions">{children}</div>}
    </header>
  );
}

export function PageBackButton({ onClick, ariaLabel }) {
  return (
    <button type="button" onClick={onClick} aria-label={ariaLabel} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-muted">
      <ArrowLeft size={17} aria-hidden="true" /> Volver
    </button>
  );
}

export function FormPageHeader({ fullPage, title, onClose, onBack = onClose }) {
  if (fullPage) {
    return (
      <PageBanner className="mb-4" heading={<h3 className="page-title">{title}</h3>}>
        <PageBackButton onClick={onBack} ariaLabel="Salir" />
      </PageBanner>
    );
  }
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h3 className="text-lg font-semibold text-ink">{title}</h3>
      <button type="button" onClick={onClose} aria-label="Cerrar" className="modal-close"><X size={18} aria-hidden="true" /></button>
    </div>
  );
}
