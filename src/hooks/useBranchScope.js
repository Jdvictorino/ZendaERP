import { useState, useEffect, useMemo } from 'react';
import api from '../api/client.js';

// Usuario de sucursal: tiene sucursal y no es administrador. Ve y opera solo lo de su sucursal.
export const isLimitedUser = (user) => !!user && user.branchId != null && user.role !== 'admin' && !user.isAdmin;

// Para pantallas que deciden antes de montar (p. ej. no pedir /expenses): lee el usuario guardado al iniciar sesión
export const storedUserIsLimited = () => {
  try { return isLimitedUser(JSON.parse(localStorage.getItem('user'))); } catch { return false; }
};

// Al validar la sesión se reescribe el usuario guardado: si el admin le cambió la sucursal, storedUserIsLimited lo ve
export const rememberUser = (user) => {
  try { localStorage.setItem('user', JSON.stringify(user)); } catch { /* sin almacenamiento: se queda el anterior */ }
};

export function useBranchScope(user) {
  const [branches, setBranches] = useState([]);
  const [activeBranchCount, setCount] = useState(0);
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    const load = () => api.warehouses.list().then((r) => {
      if (!alive) return;
      setBranches(r?.branches || []);
      setCount(r?.activeBranchCount ?? (r?.branches || []).filter((b) => b.isActive !== false).length);
    }).catch(() => {});
    load();
    window.addEventListener('zenda:branches-changed', load); // el admin creó o desactivó una sucursal
    return () => { alive = false; window.removeEventListener('zenda:branches-changed', load); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeBranches = useMemo(() => branches.filter((b) => b.isActive !== false), [branches]);
  return {
    isLimited: isLimitedUser(user),
    branchId: user?.branchId ?? null,
    branches,
    activeBranches,
    activeBranchCount,
  };
}
