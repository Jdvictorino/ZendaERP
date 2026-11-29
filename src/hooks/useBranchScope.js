import { useState, useEffect, useMemo } from 'react';
import api from '../api/client.js';

// Usuario de sucursal: tiene sucursal y no es administrador. Ve y opera solo lo de su sucursal.
export const isLimitedUser = (user) => !!user && user.branchId != null && user.role !== 'admin' && !user.isAdmin;

// Para pantallas que deciden antes de montar (p. ej. no pedir /expenses): lee el usuario guardado al iniciar sesión
export const storedUserIsLimited = () => {
  try { return isLimitedUser(JSON.parse(localStorage.getItem('user'))); } catch { return false; }
};

export function useBranchScope(user) {
  const [branches, setBranches] = useState([]);
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    api.warehouses.list().then((r) => alive && setBranches(r?.branches || [])).catch(() => {});
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const activeBranches = useMemo(() => branches.filter((b) => b.isActive !== false), [branches]);
  return {
    isLimited: isLimitedUser(user),
    branchId: user?.branchId ?? null,
    branches,
    activeBranches,
  };
}
