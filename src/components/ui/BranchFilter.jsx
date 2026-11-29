import React, { useState } from 'react';
import { useBranchScope } from '../../hooks/useBranchScope.js';

const keyOf = (screen) => `branchFilter:${screen}`;
const storedUser = () => { try { return JSON.parse(localStorage.getItem('user')); } catch { return null; } };

// Sucursal elegida en una pantalla ('' = Todas); se recuerda por pantalla. Sin localStorage vuelve a "Todas".
export function useBranchFilter(screen) {
  const [branchId, setBranchId] = useState(() => { try { return localStorage.getItem(keyOf(screen)) || ''; } catch { return ''; } });
  const change = (id) => {
    setBranchId(id);
    try { id ? localStorage.setItem(keyOf(screen), id) : localStorage.removeItem(keyOf(screen)); } catch { /* sin almacenamiento: no se recuerda */ }
  };
  return [branchId, change];
}

// No se muestra a usuarios de sucursal ni con una sola sucursal activa
export default function BranchFilter({ value, onChange, user }) {
  const { isLimited, activeBranches } = useBranchScope(user || storedUser());
  if (isLimited || activeBranches.length <= 1) return null;
  return (
    <label className="inline-flex items-center gap-2 text-sm text-ink-soft dark:text-gray-300">
      Sucursal:
      <select aria-label="Sucursal" value={value} onChange={(e) => onChange(e.target.value)} className="input-base">
        <option value="">Todas</option>
        {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </label>
  );
}
