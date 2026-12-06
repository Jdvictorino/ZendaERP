// Reglas puras de los conteos cíclicos (sin base de datos).
import { roundQty } from './units.js';
import { round2 } from './tax.js';

// producto:variante, y :lote si lo hay (un producto sin lotes queda como siempre)
export const keyOf = (l) => `${l.productId}:${l.variantId || ''}${l.lotId ? `:${l.lotId}` : ''}`;

// lotRows: filas { productId, variantId, lotId } con existencia en el almacén; solo cuentan para productos con tracksLots.
export function countLinesFor(products, scope, lotRows = []) {
  const out = [];
  for (const p of products) {
    if (p.isKit || p.status !== 'active') continue;
    if (scope.type === 'categoria' && p.categoryId !== scope.categoryId) continue;
    if (scope.type === 'productos' && !(scope.productIds || []).includes(p.id)) continue;
    for (const variantId of p.variants?.length ? p.variants.map((v) => v.id) : [null]) {
      if (!p.tracksLots) { out.push({ productId: p.id, variantId }); continue; }
      const rows = lotRows.filter((r) => r.productId === p.id && (r.variantId ?? null) === variantId);
      for (const r of rows.length ? rows : [{ lotId: null }]) out.push({ productId: p.id, variantId, lotId: r.lotId ?? null });
    }
  }
  if (!out.length) throw new Error('El conteo no tiene productos');
  return out;
}

export function overlapError(newLines, openLines) {
  const open = new Map(openLines.map((l) => [keyOf(l), []]));
  for (const l of openLines) open.get(keyOf(l)).push(l.countNumber);
  const hits = newLines.filter((l) => open.has(keyOf(l)));
  if (!hits.length) return null;
  const min = Math.min(...hits.flatMap((l) => open.get(keyOf(l))));
  return `${hits.length} ${hits.length === 1 ? 'producto ya está' : 'productos ya están'} en el Conteo #${min}`;
}

export function maskCount(count, role) {
  const hide = count.status === 'abierto' || (count.status === 'en_revision' && !['admin', 'manager'].includes(role));
  if (!hide) return count;
  const { shortageValue, surplusValue, ...rest } = count;
  const strip = (ls) => (ls || []).map(({ systemQty, difference, unitCost, value, ...l }) => l);
  return { ...rest, lines: strip(count.lines), ...(count.uncounted ? { uncounted: strip(count.uncounted) } : {}) };
}

const valued = (counted, system, unitCost) => {
  const difference = roundQty(counted - system);
  return { difference, value: round2(difference * unitCost) };
};
const totals = (rows) => ({
  shortageValue: round2(rows.filter((r) => r.value < 0).reduce((s, r) => s - r.value, 0)),
  surplusValue: round2(rows.filter((r) => r.value > 0).reduce((s, r) => s + r.value, 0)),
});

export function reviewLines(lines, costByProduct) {
  const uncounted = lines.filter((l) => l.countedQty == null);
  const rows = lines.filter((l) => l.countedQty != null).map((l) => {
    const unitCost = Number(costByProduct[l.productId] || 0);
    return { ...l, ...valued(Number(l.countedQty), Number(l.systemQty), unitCost), unitCost, noCost: unitCost === 0 };
  });
  return { lines: rows, uncounted, ...totals(rows) };
}

export function planApply(lines, currentByKey, costByProduct) {
  const updates = [];
  const rows = [];
  for (const l of lines) {
    if (l.countedQty == null) continue;
    const unitCost = Number(costByProduct[l.productId] || 0);
    const { difference, value } = valued(Number(l.countedQty), Number(l.systemQty), unitCost);
    if (difference === 0) continue;
    const raw = currentByKey[keyOf(l)];
    const previous = raw == null ? NaN : Number(raw);
    if (!Number.isFinite(previous)) throw new Error(`No se encontró la existencia de «${l.name}»`);
    const next = roundQty(previous + difference);
    if (next < 0) throw new Error(`«${l.name}» quedaría en negativo; vuelve a contarlo`);
    updates.push({ productId: l.productId, variantId: l.variantId || null, ...(l.lotId !== undefined && { lotId: l.lotId || null }), previous, next, difference, unitCost });
    rows.push({ value });
  }
  // Orden fijo: dos aplicaciones a la vez tocan los totales (por el disparador) en el mismo orden y no se traban
  updates.sort((a, b) => keyOf(a).localeCompare(keyOf(b))); // el mismo orden que las transferencias
  return { updates, ...totals(rows) };
}

// Líneas contadas con su diferencia; solo las que cambian la existencia necesitan bloqueo.
// La diferencia no depende de la existencia actual (contado - existencia guardada al contar).
export function splitCounted(lines) {
  const counted = lines.filter((l) => l.countedQty != null).map((l) => ({ ...l, difference: roundQty(Number(l.countedQty) - Number(l.systemQty)) }));
  return { counted, changed: counted.filter((l) => l.difference !== 0) };
}
