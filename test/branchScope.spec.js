// @vitest-environment node
// Alcance por sucursal: quién es limitado, qué sucursal ve y el almacén de trabajo de un limitado.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));

const { isLimited, branchScope, scopeWhere, assertInScope, denyLimited, branchOfWarehouse, workWarehouseForBranch, branchWarehouseDecision } = await import('../backend/src/services/branchScope.js');
const { resolveWarehouse } = await import('../backend/src/services/warehouseStock.js');

const W = {
  pri: { id: 'pri', companyId: 'c1', branchId: 'b1', name: 'Principal', type: 'normal', isDefault: true, isActive: true },
  sur: { id: 'sur', companyId: 'c1', branchId: 'b2', name: 'Sur', type: 'normal', isDefault: false, isActive: true },
  sur2: { id: 'sur2', companyId: 'c1', branchId: 'b2', name: 'Almacén A', type: 'normal', isDefault: false, isActive: true },
  surOff: { id: 'surOff', companyId: 'c1', branchId: 'b2', name: 'Aaa', type: 'normal', isDefault: false, isActive: false },
  surTra: { id: 'surTra', companyId: 'c1', branchId: 'b2', name: '0 tránsito', type: 'transito', isDefault: false, isActive: true },
  vacia: { id: 'vacia', companyId: 'c1', branchId: 'b3', name: 'Apagado', type: 'normal', isDefault: false, isActive: false },
};
const matches = (w, where) => Object.entries(where).every(([k, v]) => w[k] === v);
const tx = {
  warehouse: {
    findFirst: vi.fn(async ({ where, orderBy }) => {
      const list = Object.values(W).filter((w) => matches(w, where));
      if (orderBy?.name) list.sort((a, b) => a.name.localeCompare(b.name));
      return list[0] || null;
    }),
  },
  branch: { findFirst: vi.fn(async ({ where }) => (['b1', 'b2', 'b3'].includes(where.id) && where.companyId === 'c1' ? { id: where.id } : null)) },
};

const mgr = { role: 'manager', isAdmin: false, branchId: 'b2', companyId: 'c1' };

describe('isLimited', () => {
  it.each([
    ['manager con sucursal', mgr, true],
    ['admin con sucursal', { ...mgr, role: 'admin' }, false],
    ['isAdmin con sucursal', { ...mgr, isAdmin: true }, false],
    ['sin sucursal', { ...mgr, branchId: null }, false],
    ['sin usuario', undefined, false],
  ])('%s', (_n, u, out) => expect(isLimited(u)).toBe(out));
});

describe('branchScope', () => {
  it('limitado ignora la query', async () => {
    expect(await branchScope({ user: mgr, companyId: 'c1', query: { branchId: 'b1' } }, tx)).toBe('b2');
  });
  it('quien ve todo usa un branchId válido', async () => {
    expect(await branchScope({ user: { ...mgr, role: 'admin' }, companyId: 'c1', query: { branchId: 'b1' } }, tx)).toBe('b1');
  });
  it('con uno ajeno o sin query -> null', async () => {
    const req = { user: { ...mgr, role: 'admin' }, companyId: 'c1', query: { branchId: 'zzz' } };
    expect(await branchScope(req, tx)).toBeNull();
    expect(await branchScope({ ...req, query: {} }, tx)).toBeNull();
    expect(await branchScope({ ...req, query: { branchId: ['b1'] } }, tx)).toBeNull();
  });
});

describe('scopeWhere / assertInScope', () => {
  it('scopeWhere', () => {
    expect(scopeWhere(null)).toEqual({});
    expect(scopeWhere('b1')).toEqual({ branchId: 'b1' });
    expect(scopeWhere('b1', 'otro')).toEqual({ otro: 'b1' });
  });
  it('404 de otra sucursal, ok sin alcance', () => {
    expect(() => assertInScope({ branchId: 'b1' }, 'b2')).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => assertInScope({ branchId: 'b1' }, null)).not.toThrow();
    expect(() => assertInScope({ branchId: 'b2' }, 'b2')).not.toThrow();
  });
});

describe('denyLimited', () => {
  const run = (user) => {
    const res = { status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    denyLimited({ user }, res, next);
    return { res, next };
  };
  it('403 a un limitado', () => {
    const { res, next } = run(mgr);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Esta sección no está disponible para usuarios de sucursal' });
    expect(next).not.toHaveBeenCalled();
  });
  it('deja pasar a quien ve todo', () => {
    expect(run({ ...mgr, branchId: null }).next).toHaveBeenCalled();
  });
});

describe('almacenes por sucursal', () => {
  it('branchOfWarehouse', async () => {
    expect(await branchOfWarehouse(tx, 'sur')).toBe('b2');
    expect(await branchOfWarehouse(tx, 'nada')).toBeNull();
    expect(await branchOfWarehouse(tx, null)).toBeNull();
  });
  it('workWarehouseForBranch: primer normal activo por nombre', async () => {
    expect((await workWarehouseForBranch(tx, 'c1', 'b2')).id).toBe('sur2');
    expect(await workWarehouseForBranch(tx, 'c1', 'b3')).toBeNull();
  });
});

describe('branchWarehouseDecision', () => {
  const base = { branchId: 'b2', warehouseId: 'w', warehouseBranchId: 'b2', warehouseRequested: false };
  it('mantiene si el almacén es de la sucursal, o si falta sucursal o almacén', () => {
    expect(branchWarehouseDecision(base)).toBe('keep');
    expect(branchWarehouseDecision({ ...base, branchId: null, warehouseBranchId: 'b1' })).toBe('keep');
    expect(branchWarehouseDecision({ ...base, warehouseId: null })).toBe('keep');
  });
  it('error si el cliente pidió un almacén de otra sucursal', () => {
    expect(branchWarehouseDecision({ ...base, warehouseBranchId: 'b1', warehouseRequested: true })).toBe('error');
  });
  it('quita el almacén si solo cambió la sucursal', () => {
    expect(branchWarehouseDecision({ ...base, warehouseBranchId: 'b1' })).toBe('clear');
  });
});

describe('resolveWarehouse de un limitado', () => {
  const args = { companyId: 'c1', user: mgr };
  it('rechaza un almacén de otra sucursal', async () => {
    await expect(resolveWarehouse(tx, { ...args, requestedId: 'pri' })).rejects.toMatchObject({ status: 400, message: 'Almacén no válido' });
  });
  it('acepta uno de su sucursal, aunque esté inactivo', async () => {
    expect((await resolveWarehouse(tx, { ...args, requestedId: 'surOff' })).id).toBe('surOff');
  });
  it('usa su almacén de trabajo si es de su sucursal', async () => {
    expect((await resolveWarehouse(tx, { ...args, user: { ...mgr, warehouseId: 'sur' } })).id).toBe('sur');
  });
  it('si el suyo es de otra sucursal o está inactivo, cae al primero activo de su sucursal', async () => {
    expect((await resolveWarehouse(tx, { ...args, user: { ...mgr, warehouseId: 'pri' } })).id).toBe('sur2');
    expect((await resolveWarehouse(tx, args)).id).toBe('sur2');
  });
  it('400 si su sucursal no tiene almacén activo', async () => {
    await expect(resolveWarehouse(tx, { ...args, user: { ...mgr, branchId: 'b3' } })).rejects.toMatchObject({ status: 400, message: 'Tu sucursal no tiene un almacén activo' });
  });
});
