import { useState, useEffect } from 'react';
import api from '../api/client.js';

// Almacenes activos y el de trabajo del usuario. Si la carga falla queda vacío (el servidor usa el de trabajo).
export function useWarehouses() {
  const [state, setState] = useState({ warehouses: [], workWarehouseId: '' });
  useEffect(() => {
    let alive = true;
    Promise.resolve(api.warehouses?.list?.())
      .then((r) => alive && r && setState({ warehouses: (r.warehouses || []).filter((w) => w.isActive !== false), workWarehouseId: r.workWarehouseId || '' }))
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return state;
}

export const canPickWarehouse = (role) => ['admin', 'manager'].includes(String(role || '').toLowerCase());
