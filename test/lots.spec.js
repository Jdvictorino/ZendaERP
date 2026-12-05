// @vitest-environment node
// Lotes: hoy en RD, vencido, reparto por vencimiento (FEFO) y salidas de un producto con lotes con un tx simulado.
import { vi } from 'vitest';

vi.mock('../backend/src/db.js', () => ({ default: {} }));

const { hoyRD, isExpired, planLotTake, findOrCreateLot } = await import('../backend/src/services/lots.js');
const { takeStock, moveStock, stockIn } = await import('../backend/src/services/warehouseStock.js');

const HOY = '2026-12-04';
// Review Focus 1: A vence en 5 días (3), B vencido (10), "Sin lote" (2). Desordenados a propósito.
const FOCO = [
  { id: 'r2', lotId: 'B', code: 'B-01', expiresAt: '2026-12-01', quantity: 10 },
  { id: 'r1', lotId: 'A', code: 'A-01', expiresAt: '2026-12-09', quantity: 3 },
  { id: 'r3', lotId: null, code: null, expiresAt: null, quantity: 2 },
];

describe('hoyRD', () => {
  it('es la fecha de RD (UTC-4), no la UTC', () => {
    expect(hoyRD(new Date('2026-12-05T03:59:00Z'))).toBe('2026-12-04');
    expect(hoyRD(new Date('2026-12-05T04:00:00Z'))).toBe('2026-12-05');
    expect(hoyRD(new Date('2026-12-05T23:59:00Z'))).toBe('2026-12-05');
  });
});

describe('isExpired', () => {
  it('vencido solo si vence antes de hoy: el mismo día se puede vender', () => {
    expect(isExpired({ expiresAt: '2026-12-03' }, HOY)).toBe(true);
    expect(isExpired({ expiresAt: '2026-12-04' }, HOY)).toBe(false);
    expect(isExpired({ expiresAt: new Date('2026-12-03T00:00:00Z') }, HOY)).toBe(true);
    expect(isExpired({ expiresAt: null }, HOY)).toBe(false);
  });
});

describe('planLotTake', () => {
  it('vender 4: 2 de "Sin lote" y 2 de A, nunca del vencido', () => {
    expect(planLotTake(FOCO, 4, HOY)).toEqual({ takes: [{ lotId: null, quantity: 2 }, { lotId: 'A', quantity: 2 }], expiredQty: 10 });
  });
  it('vender 6: no alcanza y dice cuánto hay vencido', () => {
    let err;
    try { planLotTake(FOCO, 6, HOY); } catch (e) { err = e; }
    expect(err).toMatchObject({ expiredQty: 10, available: 5 });
  });
  it('mismo vencimiento: por código', () => {
    const rows = [
      { lotId: 'L2', code: 'L2', expiresAt: '2027-01-10', quantity: 5 },
      { lotId: 'L1', code: 'L1', expiresAt: '2027-01-10', quantity: 5 },
      { lotId: 'L0', code: 'L0', expiresAt: '2027-02-01', quantity: 5 },
    ];
    expect(planLotTake(rows, 7, HOY).takes).toEqual([{ lotId: 'L1', quantity: 5 }, { lotId: 'L2', quantity: 2 }]);
  });
  it('cantidades decimales como texto (Decimal de la base) y filas en 0', () => {
    const rows = [
      { lotId: 'A', code: 'A', expiresAt: '2027-01-01', quantity: '0' },
      { lotId: 'B', code: 'B', expiresAt: '2027-02-01', quantity: '1.2' },
      { lotId: 'C', code: 'C', expiresAt: '2027-03-01', quantity: '0.9' },
    ];
    expect(planLotTake(rows, 1.5, HOY)).toEqual({ takes: [{ lotId: 'B', quantity: 1.2 }, { lotId: 'C', quantity: 0.3 }], expiredQty: 0 });
  });
});

// tx simulado de un producto con lotes
function lotTx({ tracksLots = true, rows = FOCO } = {}) {
  const sqls = [];
  return {
    sqls,
    warehouse: { findFirst: vi.fn(async () => ({ id: 'pri', companyId: 'c1', name: 'Principal' })) },
    product: { findFirst: vi.fn(async ({ select }) => (select.tracksLots && !select.name ? { tracksLots } : { name: 'Leche', unit: 'unidad' })) },
    productVariant: { findFirst: vi.fn(async () => ({ name: 'Litro' })) },
    warehouseStock: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
      findFirst: vi.fn(async () => null),
    },
    $queryRaw: vi.fn(async (sql, ...vals) => { sqls.push({ sql: sql.join('?'), vals }); return rows; }),
    $executeRaw: vi.fn(async () => 1),
  };
}

describe('takeStock con lotes', () => {
  it('bloquea las filas por id, reparte y descuenta cada fila; devuelve el reparto', async () => {
    const tx = lotTx();
    const out = await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 4, today: HOY });
    expect(out).toEqual([{ lotId: null, quantity: 2 }, { lotId: 'A', quantity: 2 }]);
    expect(tx.sqls[0].sql).toMatch(/FROM "warehouse_stock" s LEFT JOIN "lots" l .*ORDER BY s\.id FOR UPDATE OF s/s);
    expect(tx.sqls[0].vals).toEqual(['pri', 'p1', null]);
    expect(tx.warehouseStock.update.mock.calls.map(([a]) => a)).toEqual([
      { where: { id: 'r3' }, data: { quantity: { decrement: 2 } } },
      { where: { id: 'r1' }, data: { quantity: { decrement: 2 } } },
    ]);
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });
  it('no alcanza por lo vencido -> 409 con las vencidas, sin tocar filas', async () => {
    const tx = lotTx();
    await expect(takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 6, today: HOY })).rejects.toMatchObject({
      status: 409, message: 'Stock insuficiente para "Leche" en Principal: hay 10 vencidas que no se pueden vender',
    });
    expect(tx.warehouseStock.update).not.toHaveBeenCalled();
  });
  it('no alcanza sin vencidas -> el mensaje de siempre con lo disponible', async () => {
    const tx = lotTx({ rows: FOCO.filter((r) => r.lotId !== 'B') });
    await expect(takeStock(tx, { warehouseId: 'pri', productId: 'p1', variantId: 'v1', quantity: 6, today: HOY })).rejects.toMatchObject({
      status: 409, message: 'Stock insuficiente para "Leche (Litro)" en Principal. Disponible: 5 ud., pedido: 6 ud. (en la unidad base del producto).',
    });
    expect(tx.sqls[0].vals).toEqual(['pri', 'p1', 'v1']);
  });
  it('con un lote elegido descuenta solo esa fila (aunque esté vencido) y no busca si controla lotes', async () => {
    const tx = lotTx();
    expect(await takeStock(tx, { warehouseId: 'pri', productId: 'p1', lotId: 'B', quantity: 3, today: HOY })).toEqual([{ lotId: 'B', quantity: 3 }]);
    expect(tx.warehouseStock.updateMany).toHaveBeenCalledWith({
      where: { warehouseId: 'pri', productId: 'p1', variantId: null, lotId: 'B', quantity: { gte: 3 } },
      data: { quantity: { decrement: 3 } },
    });
    expect(tx.product.findFirst).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('usa el today que se le pasa (uno por documento): antes del 01/12 el lote B todavía se vende', async () => {
    const tx = lotTx();
    expect(await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 6, today: '2026-11-30' }))
      .toEqual([{ lotId: null, quantity: 2 }, { lotId: 'B', quantity: 4 }]);
  });
  it('producto sin lotes: una sola fila "Sin lote", como siempre', async () => {
    const tx = lotTx({ tracksLots: false });
    expect(await takeStock(tx, { warehouseId: 'pri', productId: 'p1', quantity: 2 })).toEqual([{ lotId: null, quantity: 2 }]);
    expect(tx.warehouseStock.updateMany.mock.calls[0][0].where).toEqual({ warehouseId: 'pri', productId: 'p1', variantId: null, lotId: null, quantity: { gte: 2 } });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('moveStock con lotes', () => {
  it('suma al destino cada lote del reparto y lo devuelve', async () => {
    const tx = lotTx();
    const out = await moveStock(tx, { fromId: 'pri', toId: 'sur', productId: 'p1', quantity: 4, today: HOY });
    expect(out).toEqual([{ lotId: null, quantity: 2 }, { lotId: 'A', quantity: 2 }]);
    expect(tx.$executeRaw.mock.calls.map((c) => c.slice(1))).toEqual([['sur', 'p1', null, null, 2], ['sur', 'p1', null, 'A', 2]]);
  });
});

describe('stockIn', () => {
  it('suma las filas de todos los lotes de una clave', async () => {
    const tx = { warehouseStock: { findMany: vi.fn(async () => [
      { productId: 'p1', variantId: null, quantity: 2 }, { productId: 'p1', variantId: null, quantity: '1.5' },
    ]) } };
    expect([...await stockIn(tx, 'pri', [{ productId: 'p1' }])]).toEqual([['p1:', 3.5]]);
  });
  it('saleable: deja fuera los lotes vencidos (vence antes de hoy)', async () => {
    const tx = { warehouseStock: { findMany: vi.fn(async () => []) } };
    await stockIn(tx, 'pri', [{ productId: 'p1' }], { saleable: true, today: HOY });
    expect(tx.warehouseStock.findMany.mock.calls[0][0].where).toEqual({
      warehouseId: 'pri', productId: { in: ['p1'] },
      OR: [{ lotId: null }, { lot: { expiresAt: { gte: new Date('2026-12-04') } } }],
    });
  });
});

describe('findOrCreateLot', () => {
  const lotTxFor = (existing) => ({
    $executeRaw: vi.fn(async () => 1),
    lot: { findFirst: vi.fn(async () => existing) },
  });
  it('inserta con ON CONFLICT DO NOTHING y devuelve el lote', async () => {
    const lot = { id: 'L', code: 'A-01', expiresAt: new Date('2026-12-09T00:00:00Z') };
    const tx = lotTxFor(lot);
    expect(await findOrCreateLot(tx, { companyId: 'c1', productId: 'p1', code: ' A-01 ', expiresAt: '2026-12-09' })).toBe(lot);
    const [sql, ...vals] = tx.$executeRaw.mock.calls[0];
    expect(sql.join('?')).toContain('ON CONFLICT ("productId", "variantId", "code") DO NOTHING');
    expect(vals).toEqual(['c1', 'p1', null, 'A-01', '2026-12-09']);
    expect(tx.lot.findFirst.mock.calls[0][0].where).toEqual({ productId: 'p1', variantId: null, code: 'A-01' });
  });
  it('el código ya existe con otro vencimiento -> error', async () => {
    const tx = lotTxFor({ id: 'L', code: 'A-01', expiresAt: new Date('2026-12-09T00:00:00Z') });
    await expect(findOrCreateLot(tx, { companyId: 'c1', productId: 'p1', code: 'A-01', expiresAt: '2027-01-15' }))
      .rejects.toMatchObject({ status: 409, message: 'El lote A-01 ya existe con vencimiento 09/12/2026' });
  });
  it.each([
    [{ code: '', expiresAt: '2026-12-09' }], [{ code: 'A', expiresAt: '2026-02-30' }], [{ code: 'A', expiresAt: 'mañana' }], [{ code: 'A' }],
    // fechas que darían RangeError en toISOString (500) y años antes de 1900
    [{ code: 'A', expiresAt: '2026-13-01' }], [{ code: 'A', expiresAt: '2026-12-32' }], [{ code: 'A', expiresAt: '2026-00-10' }],
    [{ code: 'A', expiresAt: '1899-12-31' }], [{ code: 'A', expiresAt: '0026-12-09' }],
  ])('rechaza %j', async (input) => {
    const tx = lotTxFor(null);
    await expect(findOrCreateLot(tx, { companyId: 'c1', productId: 'p1', ...input })).rejects.toMatchObject({ status: 400 });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
