import React, { useState, useEffect } from 'react';
import { useBranchScope } from '../../hooks/useBranchScope.js';

const keyOf = (screen) => `branchFilter:${screen}`;
const storedUser = () => { try { return JSON.parse(localStorage.getItem('user')); } catch { return null; } };

// Sucursal elegida en una pantalla ('' = Todas); se recuerda por pantalla. Sin localStorage vuelve a "Todas".
// Solo vale si el selector se ve y la sucursal sigue activa; si no, se descarta (y se borra de lo guardado).
export function useBranchFilter(screen, user) {
  const [stored, setStored] = useState(() => { try { return localStorage.getItem(keyOf(screen)) || ''; } catch { return ''; } });
  const { isLimited, branches, activeBranches } = useBranchScope(user || storedUser());
  const change = (id) => {
    setStored(id);
    try { id ? localStorage.setItem(keyOf(screen), id) : localStorage.removeItem(keyOf(screen)); } catch { /* sin almacenamiento: no se recuerda */ }
  };
  const valid = !isLimited && activeBranches.length > 1 && activeBranches.some((b) => b.id === stored);
  useEffect(() => {
    if (stored && (isLimited || (branches.length > 0 && !valid))) change('');
  }, [stored, isLimited, branches, valid]); // eslint-disable-line react-hooks/exhaustive-deps
  return [valid ? stored : '', change];
}

// No se muestra a usuarios de sucursal ni con una sola sucursal activa
export default function BranchFilter({ value, onChange, user, stacked = false }) {
  const { isLimited, activeBranches } = useBranchScope(user || storedUser());
  if (isLimited || activeBranches.length <= 1) return null;
  return (
    <label className={stacked ? "filter-field filter-choice text-ink-soft" : "inline-flex items-center gap-2 text-sm text-ink-soft dark:text-gray-300"}>
      {stacked ? <span className="block text-xs font-semibold mb-1.5">Sucursal</span> : "Sucursal:"}
      <select aria-label="Sucursal" value={value} onChange={(e) => onChange(e.target.value)} className="input-base">
        <option value="">Todas</option>
        {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </label>
  );
}
