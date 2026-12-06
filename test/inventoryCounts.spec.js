import { countLinesFor, overlapError, maskCount, reviewLines, planApply, splitCounted } from '../backend/src/services/inventoryCounts.js';

const p = (id, o = {}) => ({ id, isKit: false, status: 'active', categoryId: 'c1', variants: [], ...o });

describe('countLinesFor', () => {
  it('omite kits e inactivos', () => {
    const r = countLinesFor([p('a'), p('k', { isKit: true }), p('i', { status: 'inactive' })], { type: 'todos' });
    expect(r).toEqual([{ productId: 'a', variantId: null }]);
  });
  it('una línea por variante', () => {
    const r = countLinesFor([p('a', { variants: [{ id: 'v1' }, { id: 'v2' }] })], { type: 'todos' });
    expect(r).toEqual([{ productId: 'a', variantId: 'v1' }, { productId: 'a', variantId: 'v2' }]);
  });
  it('filtra por categoría', () => {
    const r = countLinesFor([p('a'), p('b', { categoryId: 'c2' })], { type: 'categoria', categoryId: 'c2' });
    expect(r).toEqual([{ productId: 'b', variantId: null }]);
  });
  it('filtra por productos', () => {
    const r = countLinesFor([p('a'), p('b')], { type: 'productos', productIds: ['a'] });
    expect(r).toEqual([{ productId: 'a', variantId: null }]);
  });
  it('vacío -> error', () => {
    expect(() => countLinesFor([p('k', { isKit: true })], { type: 'todos' })).toThrow('El conteo no tiene productos');
  });
});

describe('overlapError', () => {
  const nl = [{ productId: 'a', variantId: null }, { productId: 'b', variantId: 'v' }, { productId: 'c', variantId: null }];
  it('sin repetidas -> null', () => expect(overlapError(nl, [{ productId: 'z', variantId: null, countNumber: 1 }])).toBeNull());
  it('repetidas -> número menor', () => {
    const open = [{ productId: 'a', variantId: null, countNumber: 5 }, { productId: 'b', variantId: 'v', countNumber: 3 }];
    expect(overlapError(nl, open)).toBe('2 productos ya están en el Conteo #3');
  });
});

describe('maskCount', () => {
  const c = (status) => ({ status, shortageValue: 1, surplusValue: 2, lines: [{ countedQty: 1, systemQty: 5, difference: -4, unitCost: 2, value: -8 }] });
  it('abierto + admin -> sin systemQty', () => {
    const r = maskCount(c('abierto'), 'admin');
    expect(r.lines[0]).toEqual({ countedQty: 1 });
    expect(r.shortageValue).toBeUndefined();
  });
  it('en_revision + supervisor -> sin systemQty', () => expect(maskCount(c('en_revision'), 'supervisor').lines[0].systemQty).toBeUndefined());
  it('en_revision + manager -> con systemQty', () => {
    const r = maskCount(c('en_revision'), 'manager');
    expect(r.lines[0].systemQty).toBe(5);
    expect(r.shortageValue).toBe(1);
  });
});

describe('reviewLines', () => {
  it('diferencia y valor', () => {
    const r = reviewLines([
      { productId: 'a', variantId: null, countedQty: 8, systemQty: 10 },
      { productId: 'b', variantId: null, countedQty: null, systemQty: 3 },
    ], { a: 12.5, b: 1 });
    expect(r.lines[0]).toMatchObject({ difference: -2, unitCost: 12.5, value: -25, noCost: false });
    expect(r.shortageValue).toBe(25);
    expect(r.surplusValue).toBe(0);
    expect(r.uncounted).toHaveLength(1);
    expect(r.lines).toHaveLength(1);
  });
  it('costo 0 -> noCost', () => {
    const r = reviewLines([{ productId: 'a', variantId: null, countedQty: 5, systemQty: 4 }], {});
    expect(r.lines[0]).toMatchObject({ noCost: true, value: 0 });
  });
  it('acepta costo como string', () => {
    const r = reviewLines([{ productId: 'a', variantId: null, countedQty: 5, systemQty: 4 }], { a: '2.50' });
    expect(r.surplusValue).toBe(2.5);
  });
});

describe('planApply', () => {
  const line = (o) => ({ productId: 'a', variantId: null, name: 'Pan', countedQty: 8, systemQty: 10, ...o });
  it('contado 8, sistema 10, actual 9 -> 7', () => {
    const r = planApply([line()], { 'a:': 9 }, { a: 2 });
    expect(r.updates).toEqual([{ productId: 'a', variantId: null, previous: 9, next: 7, difference: -2, unitCost: 2 }]);
    expect(r.shortageValue).toBe(4);
  });
  it('quedaría en negativo -> error con nombre', () => {
    expect(() => planApply([line()], { 'a:': 1 }, { a: 2 })).toThrow('«Pan» quedaría en negativo; vuelve a contarlo');
  });
  it('diferencia 0 o sin contar -> sin update', () => {
    const r = planApply([line({ countedQty: 10 }), line({ productId: 'b', countedQty: null })], { 'a:': 9, 'b:': 1 }, {});
    expect(r.updates).toEqual([]);
  });
  it('ordena las escrituras por producto:variante', () => {
    const r = planApply([line({ productId: 'c' }), line({ productId: 'a', variantId: 'v2' }), line({ productId: 'a', variantId: null })], { 'c:': 9, 'a:v2': 9, 'a:': 9 }, {});
    expect(r.updates.map((u) => `${u.productId}:${u.variantId || ''}`)).toEqual(['a:', 'a:v2', 'c:']);
  });
  it('fracciones', () => {
    const r = planApply([line({ countedQty: 1.25, systemQty: 1.5, variantId: 'v' })], { 'a:v': 3 }, { a: 0 });
    expect(r.updates[0].next).toBe(2.75);
    expect(r.updates[0].difference).toBe(-0.25);
  });
});

describe('seguimiento de la revisión', () => {
  it('planApply sin existencia actual -> error claro', () => {
    const l = { productId: 'a', variantId: null, name: 'Pan', countedQty: 8, systemQty: 10 };
    expect(() => planApply([l], {}, {})).toThrow('No se encontró la existencia de «Pan»');
    expect(() => planApply([l], { 'a:': NaN }, {})).toThrow('No se encontró la existencia de «Pan»');
  });
  it('overlapError en singular', () => {
    const r = overlapError([{ productId: 'a', variantId: null }], [{ productId: 'a', variantId: null, countNumber: 4 }]);
    expect(r).toBe('1 producto ya está en el Conteo #4');
  });
  it('maskCount también oculta uncounted', () => {
    const r = maskCount({ status: 'abierto', lines: [], uncounted: [{ countedQty: null, systemQty: 5, unitCost: 1 }] }, 'admin');
    expect(r.uncounted[0]).toEqual({ countedQty: null });
  });
});

describe('splitCounted', () => {
  it('solo bloquea líneas contadas con diferencia', () => {
    const r = splitCounted([
      { id: 1, countedQty: 5, systemQty: 5 }, { id: 2, countedQty: 3, systemQty: 4 },
      { id: 3, countedQty: null, systemQty: null }, { id: 4, countedQty: 1.25, systemQty: 1 }
    ]);
    expect(r.counted.map((l) => l.id)).toEqual([1, 2, 4]);
    expect(r.changed.map((l) => [l.id, l.difference])).toEqual([[2, -1], [4, 0.25]]);
  });
});

describe('conteo por lote', () => {
  const lot = (productId, variantId, lotId, quantity = 5) => ({ productId, variantId, lotId, quantity });
  it('un producto con lotes da una línea por fila (incluida "Sin lote")', () => {
    const r = countLinesFor([p('a', { tracksLots: true }), p('b')], { type: 'todos' }, [lot('a', null, 'L1'), lot('a', null, 'L2'), lot('a', null, null)]);
    expect(r).toEqual([
      { productId: 'a', variantId: null, lotId: 'L1' }, { productId: 'a', variantId: null, lotId: 'L2' }, { productId: 'a', variantId: null, lotId: null },
      { productId: 'b', variantId: null },
    ]);
  });
  it('por variante y sin existencia -> una línea "Sin lote"', () => {
    const r = countLinesFor([p('a', { tracksLots: true, variants: [{ id: 'v1' }, { id: 'v2' }] })], { type: 'todos' }, [lot('a', 'v1', 'L1')]);
    expect(r).toEqual([{ productId: 'a', variantId: 'v1', lotId: 'L1' }, { productId: 'a', variantId: 'v2', lotId: null }]);
  });
  it('overlapError distingue el lote', () => {
    const nl = [{ productId: 'a', variantId: null, lotId: 'L1' }, { productId: 'a', variantId: null, lotId: 'L2' }];
    expect(overlapError(nl, [{ productId: 'a', variantId: null, lotId: 'L3', countNumber: 2 }])).toBeNull();
    expect(overlapError(nl, [{ productId: 'a', variantId: null, lotId: 'L2', countNumber: 2 }])).toBe('1 producto ya está en el Conteo #2');
  });
  it('planApply usa la existencia de cada lote y lo deja en la actualización', () => {
    const l = (lotId, countedQty) => ({ productId: 'a', variantId: null, lotId, name: 'Leche', countedQty, systemQty: 5 });
    const r = planApply([l('L2', 7), l('L1', 3), l(null, 5)], { 'a::L1': 5, 'a::L2': 6 }, { a: 1 });
    expect(r.updates).toEqual([
      { productId: 'a', variantId: null, lotId: 'L1', previous: 5, next: 3, difference: -2, unitCost: 1 },
      { productId: 'a', variantId: null, lotId: 'L2', previous: 6, next: 8, difference: 2, unitCost: 1 },
    ]);
  });
  it('planApply sin la fila de ese lote -> error', () => {
    expect(() => planApply([{ productId: 'a', variantId: null, lotId: 'L1', name: 'Leche', countedQty: 1, systemQty: 5 }], { 'a:': 5 }, {})).toThrow('No se encontró la existencia de «Leche»');
  });
});
