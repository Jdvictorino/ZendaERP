import { vi } from 'vitest';
import { validateTransfer, warehouseBlockers, branchBlockers } from '../backend/src/services/stockTransfers.js';

const W = { a: { id: 'a', type: 'normal', isActive: true }, b: { id: 'b', type: 'normal', isActive: true }, t: { id: 't', type: 'transito', isActive: true }, off: { id: 'off', type: 'normal', isActive: false } };
const P = {
  p1: { id: 'p1', isKit: false, allowFractions: false, variants: [] },
  kit: { id: 'kit', isKit: true, allowFractions: false, variants: [] },
  v: { id: 'v', isKit: false, allowFractions: false, variants: [{ id: 'v1' }] },
  kg: { id: 'kg', isKit: false, allowFractions: true, variants: [] },
};
const run = (o = {}) => validateTransfer({ fromId: 'a', toId: 'b', lines: [{ productId: 'p1', quantity: 2 }], productsById: P, warehousesById: W, ...o });

describe('validateTransfer', () => {
  it('válida -> null', () => expect(run()).toBeNull());
  it('mismo almacén', () => expect(run({ toId: 'a' })).toMatch(/distintos/));
  it('tránsito', () => { expect(run({ toId: 't' })).toMatch(/tránsito/); expect(run({ fromId: 't' })).toMatch(/tránsito/); });
  it('almacén de otra empresa o inactivo', () => { expect(run({ toId: 'zz' })).toMatch(/no válido/); expect(run({ toId: 'off' })).toMatch(/inactivo/); });
  it('sin líneas', () => expect(run({ lines: [] })).toMatch(/al menos un producto/));
  it('producto ajeno', () => expect(run({ lines: [{ productId: 'x', quantity: 1 }] })).toMatch(/no existe/));
  it('kit', () => expect(run({ lines: [{ productId: 'kit', quantity: 1 }] })).toMatch(/kit/));
  it('falta la variante', () => expect(run({ lines: [{ productId: 'v', quantity: 1 }] })).toMatch(/variante/));
  it('variante que no es del producto', () => expect(run({ lines: [{ productId: 'p1', variantId: 'v1', quantity: 1 }] })).toMatch(/variante/));
  it('variante válida', () => expect(run({ lines: [{ productId: 'v', variantId: 'v1', quantity: 1 }] })).toBeNull());
  it('cantidad 0', () => expect(run({ lines: [{ productId: 'p1', quantity: 0 }] })).toMatch(/mayor que cero/));
  it('fracción no permitida', () => expect(run({ lines: [{ productId: 'p1', quantity: 1.5 }] })).toMatch(/enteras/));
  it('fracción permitida', () => expect(run({ lines: [{ productId: 'kg', quantity: 1.5 }] })).toBeNull());
  it('producto repetido', () => expect(run({ lines: [{ productId: 'p1', quantity: 1 }, { productId: 'p1', quantity: 1 }] })).toMatch(/repetido/));
});

describe('warehouseBlockers', () => {
  const ok = { isDefault: false, type: 'normal', stockRows: 0, sentTransfers: 0, openCounts: 0, openOrders: 0 };
  it('sin bloqueos', () => expect(warehouseBlockers(ok)).toEqual([]));
  it('principal y tránsito', () => {
    expect(warehouseBlockers({ ...ok, isDefault: true })[0]).toMatch(/Principal/);
    expect(warehouseBlockers({ ...ok, type: 'transito' })[0]).toMatch(/tránsito/);
  });
  it('existencia, transferencias, conteos y órdenes', () => {
    expect(warehouseBlockers({ ...ok, stockRows: 2, sentTransfers: 1, openCounts: 1, openOrders: 1 })).toHaveLength(4);
  });
  it('último almacén activo de una sucursal con usuarios', () => {
    expect(warehouseBlockers({ ...ok, lastForUsers: true })).toEqual(['La sucursal tiene usuarios asignados y este es su último almacén activo.']);
  });
});

describe('branchBlockers', () => {
  it('predeterminada y con almacenes activos', () => {
    expect(branchBlockers({ isDefault: true, activeWarehouses: 0 })).toHaveLength(1);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 2 })[0]).toMatch(/almacenes activos/);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0 })).toEqual([]);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0, users: 2 })[0]).toMatch(/2 usuarios asignados/);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0, users: 1 })[0]).toMatch(/1 usuario asignado;/);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0, registers: 1 })[0]).toMatch(/Hay cajas asignadas a esta sucursal/);
    expect(branchBlockers({ isDefault: false, activeWarehouses: 0, openShifts: 1 })[0]).toMatch(/turnos de caja abiertos/);
  });
});

// POST /:id/send vuelve a validar con lo guardado: pudo cambiar desde el borrador
const { tx, moveSvc } = vi.hoisted(() => ({ tx: {}, moveSvc: vi.fn() }));
vi.mock('../backend/src/db.js', () => ({ default: { $transaction: async (fn) => fn(tx) } }));
vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (q, s, n) => n(), authorize: () => (q, s, n) => n() }));
vi.mock('../backend/src/services/warehouseStock.js', () => ({ moveStock: moveSvc, transitWarehouse: async () => ({ id: 't' }) }));

describe('enviar transferencia', async () => {
  const { default: router } = await import('../backend/src/routes/stockTransfers.js');
  const send = router.stack.find((l) => l.route?.path === '/:id/send' && l.route.methods.post).route.stack.at(-1).handle;
  const saved = { id: 'tr1', number: 1, status: 'borrador', fromWarehouseId: 'a', toWarehouseId: 'b', lines: [{ id: 'l1', productId: 'p1', variantId: null, quantity: '2', product: { name: 'Pan' } }] };
  const setup = ({ warehouses = [W.a, W.b], products = [P.p1] } = {}) => Object.assign(tx, {
    $queryRaw: vi.fn(async () => [{ id: 'tr1' }]),
    stockTransfer: { findFirst: vi.fn(async () => saved), update: vi.fn(async () => ({ ...saved, status: 'enviada' })) },
    warehouse: { findMany: vi.fn(async () => warehouses) },
    product: { findMany: vi.fn(async () => products) },
    inventoryLog: { create: vi.fn() },
  });
  const run = async () => { const next = vi.fn(); const res = { json: vi.fn() }; await send({ params: { id: 'tr1' }, companyId: 'c1', user: { id: 'u1' } }, res, next); return { next, res }; };

  it.each([
    ['destino desactivado', { warehouses: [W.a, { ...W.b, isActive: false }] }, 'No se puede transferir con un almacén inactivo.'],
    ['producto vuelto kit', { products: [{ ...P.p1, isKit: true }] }, 'los kits no tienen existencia propia'],
    ['producto que ahora tiene variantes', { products: [{ ...P.p1, variants: [{ id: 'v1' }] }] }, 'Elige la variante de cada producto que las tenga.'],
  ])('%s -> 400 sin mover existencia', async (_n, o, msg) => {
    moveSvc.mockClear();
    setup(o);
    const { next } = await run();
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400, message: expect.stringContaining(msg) });
    expect(moveSvc).not.toHaveBeenCalled();
  });

  it('todo vigente -> mueve al tránsito', async () => {
    moveSvc.mockClear();
    setup();
    const { next, res } = await run();
    expect(next).not.toHaveBeenCalled();
    expect(moveSvc).toHaveBeenCalledWith(tx, expect.objectContaining({ fromId: 'a', toId: 't', productId: 'p1', quantity: 2 }));
    expect(res.json).toHaveBeenCalled();
  });

  it('con lotes guarda el reparto en la línea', async () => {
    moveSvc.mockReset();
    moveSvc.mockResolvedValueOnce([{ lotId: 'L1', quantity: 1 }, { lotId: 'L2', quantity: 1 }]);
    setup();
    tx.stockTransferLine = { update: vi.fn() };
    await run();
    expect(tx.stockTransferLine.update).toHaveBeenCalledWith({
      where: { id: 'l1' },
      data: { lots: [{ productId: 'p1', variantId: null, lotId: 'L1', quantity: 1 }, { productId: 'p1', variantId: null, lotId: 'L2', quantity: 1 }] },
    });
  });

  it('sin lotes no toca la línea', async () => {
    moveSvc.mockReset();
    moveSvc.mockResolvedValueOnce([{ lotId: null, quantity: 2 }]);
    setup();
    tx.stockTransferLine = { update: vi.fn() };
    await run();
    expect(tx.stockTransferLine.update).not.toHaveBeenCalled();
  });
});

describe('recibir transferencia', async () => {
  const { default: router } = await import('../backend/src/routes/stockTransfers.js');
  const receive = router.stack.find((l) => l.route?.path === '/:id/receive' && l.route.methods.post).route.stack.at(-1).handle;
  const line = (o) => ({ id: 'l1', productId: 'p1', variantId: null, quantity: '3', product: { name: 'Leche' }, ...o });
  const run = async (lines) => {
    const saved = { id: 'tr1', number: 1, status: 'enviada', fromWarehouseId: 'a', toWarehouseId: 'b', lines };
    Object.assign(tx, {
      $queryRaw: vi.fn(async () => [{ id: 'tr1' }]),
      stockTransfer: { findFirst: vi.fn(async () => saved), update: vi.fn(async () => ({ ...saved, status: 'recibida' })) },
      warehouse: { count: vi.fn(async () => 1) },
      product: { findMany: vi.fn(async () => [{ id: 'p1' }]) },
      inventoryLog: { create: vi.fn() },
    });
    moveSvc.mockReset();
    const next = vi.fn();
    await receive({ params: { id: 'tr1' }, companyId: 'c1', user: { id: 'u1' } }, { json: vi.fn() }, next);
    expect(next).not.toHaveBeenCalled();
  };

  it('mueve cada entrada de lots al mismo lote, aunque venza en el tránsito', async () => {
    await run([line({ lots: [{ productId: 'p1', variantId: null, lotId: 'LVENCIDO', quantity: 2 }, { productId: 'p1', variantId: null, lotId: null, quantity: 1 }] })]);
    expect(moveSvc).toHaveBeenCalledTimes(2);
    expect(moveSvc).toHaveBeenNthCalledWith(1, tx, expect.objectContaining({ fromId: 't', toId: 'b', productId: 'p1', lotId: 'LVENCIDO', quantity: 2 }));
    expect(moveSvc).toHaveBeenNthCalledWith(2, tx, expect.objectContaining({ lotId: null, quantity: 1 }));
  });

  it('línea sin lots (enviada antes) se mueve como siempre', async () => {
    await run([line()]);
    expect(moveSvc).toHaveBeenCalledTimes(1);
    expect(moveSvc.mock.calls[0][1].lotId).toBeUndefined();
    expect(moveSvc.mock.calls[0][1].quantity).toBe(3);
  });
});
