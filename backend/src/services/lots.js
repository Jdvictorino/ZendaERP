// Lotes y vencimientos. "Hoy" es la fecha de RD y se pasa como parámetro a SQL y a JS: vencido = expiresAt < hoy.
import { httpError } from './ncfService.js';
import { roundQty, quantityError } from './units.js';
import { todayRD } from './tax.js';

// 'AAAA-MM-DD' en America/Santo_Domingo
export const hoyRD = todayRD;

// expiresAt llega como Date (columna DATE, medianoche UTC) o como 'AAAA-MM-DD'
const ymd = (d) => (d == null ? '' : d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

export const isExpired = (lot, today) => !!lot?.expiresAt && ymd(lot.expiresAt) < today;

// Orden de reparto: "Sin lote" primero, luego por vencimiento y por código
const byTakeOrder = (a, b) => (a.lotId === null) !== (b.lotId === null)
  ? (a.lotId === null ? -1 : 1)
  : ymd(a.expiresAt).localeCompare(ymd(b.expiresAt)) || String(a.code ?? '').localeCompare(String(b.code ?? ''));

// Reparte una salida entre las filas { lotId, code, expiresAt, quantity } de un almacén, sin tocar lo vencido.
// Si no alcanza lanza un error con { available, expiredQty }: el llamador arma el mensaje.
export function planLotTake(rows, quantity, today) {
  let left = roundQty(quantity);
  let expiredQty = 0;
  const takes = [];
  for (const r of [...rows].sort(byTakeOrder)) {
    const q = Number(r.quantity);
    if (!(q > 0)) continue;
    if (isExpired(r, today)) { expiredQty = roundQty(expiredQty + q); continue; }
    if (left <= 0) continue;
    const take = Math.min(q, left);
    takes.push({ lotId: r.lotId, quantity: take });
    left = roundQty(left - take);
  }
  if (left > 0) throw Object.assign(new Error('Stock insuficiente'), { available: roundQty(Number(quantity) - left), expiredQty });
  return { takes, expiredQty };
}

// 'AAAA-MM-DD' de un día que existe (2026-02-30 no) y desde 1900. Una fecha inválida da false, no un RangeError (500).
export function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s < '1900') return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Un solo INSERT … ON CONFLICT DO NOTHING (un create que choca abortaría la transacción) y luego se lee el lote.
export async function findOrCreateLot(tx, { companyId, productId, variantId = null, code, expiresAt }) {
  const c = typeof code === 'string' ? code.trim() : '';
  if (!c) throw httpError(400, 'El lote necesita un código');
  if (!validDate(expiresAt)) throw httpError(400, 'Fecha de vencimiento no válida');
  await tx.$executeRaw`INSERT INTO "lots" ("id", "companyId", "productId", "variantId", "code", "expiresAt", "createdAt")
    VALUES (gen_random_uuid()::text, ${companyId}, ${productId}, ${variantId}, ${c}, ${expiresAt}::date, now())
    ON CONFLICT ("productId", "variantId", "code") DO NOTHING`;
  const lot = await tx.lot.findFirst({ where: { productId, variantId, code: c } });
  if (ymd(lot.expiresAt) !== expiresAt) {
    throw httpError(409, `El lote ${c} ya existe con vencimiento ${ymd(lot.expiresAt).split('-').reverse().join('/')}`);
  }
  return lot;
}

// Entradas de InvoiceItem.lots que salen de un descuento: [{ productId, variantId, lotId, quantity }]
export const lotEntries = (take, allocation) =>
  allocation.map((a) => ({ productId: take.productId, variantId: take.variantId ?? null, lotId: a.lotId, quantity: a.quantity }));

// Lo que se guarda en la línea: solo si algo salió de un lote (sin lotes, la línea queda como siempre)
export const lotsToStore = (entries) => (entries.some((e) => e.lotId) ? entries : undefined);

// Las entradas de `lots` de un producto/variante, en el orden en que se guardaron
export const lotsOf = (lots, productId, variantId) =>
  (Array.isArray(lots) ? lots : []).filter((e) => e.productId === productId && (e.variantId ?? null) === (variantId ?? null) && Number(e.quantity) > 0);

// A qué lotes vuelve el tramo [before, before + quantity) (base) de lo que salió, recorriendo las entradas en orden:
// varias devoluciones parciales reproducen las entradas exactas y una total, todas. Sin entradas (línea vieja, producto
// que ya no controla lotes) o lo que sobre del tramo: "Sin lote".
export function restoreAllocation(entries, before, quantity) {
  const out = [];
  let pos = 0;
  const from = roundQty(before);
  const to = roundQty(from + quantity);
  for (const e of entries) {
    const end = roundQty(pos + Number(e.quantity));
    const q = roundQty(Math.min(to, end) - Math.max(from, pos));
    if (q > 0) out.push({ lotId: e.lotId ?? null, quantity: q });
    pos = end;
  }
  const rest = roundQty(quantity - out.reduce((s, a) => s + a.quantity, 0));
  if (rest > 0) out.push({ lotId: null, quantity: rest });
  return out;
}

// Días de aviso de "por vencer" (Ajustes > inventory.expiryWarningDays, entero 1–365, 30 por defecto)
export const expiryWarningDays = (settings) => settings?.inventory?.expiryWarningDays ?? 30;
export const validWarningDays = (v) => Number.isInteger(v) && v >= 1 && v <= 365;

const dayNumber = (s) => Date.parse(`${s}T00:00:00Z`) / 86400000;
// Días que faltan para vencer (negativo = ya venció)
export const daysLeft = (expiresAt, today) => Math.round(dayNumber(ymd(expiresAt)) - dayNumber(today));
export const lotStatus = (expiresAt, today, warningDays) => {
  const d = daysLeft(expiresAt, today);
  return d < 0 ? 'vencido' : d <= warningDays ? 'por-vencer' : 'vigente';
};

// Reparte una línea recibida entre sus lotes. Cada cantidad va en la unidad base del producto y la suma debe ser
// exactamente la cantidad base de la línea.
export function splitReceiptLots(lots, baseQuantity, { allowFractions = false } = {}) {
  if (!Array.isArray(lots) || !lots.length) return { error: 'Indica los lotes de lo que recibes' };
  const parts = [];
  let sum = 0;
  for (const l of lots) {
    const q = Number(l?.quantity);
    if (!(typeof l?.code === 'string' && l.code.trim())) return { error: 'Cada lote necesita un código' };
    if (!validDate(l?.expiresAt)) return { error: 'Cada lote necesita una fecha de vencimiento válida' };
    if (!(q > 0)) return { error: 'La cantidad de cada lote debe ser mayor que 0' };
    const qtyError = quantityError({ quantity: q, allowFractions, hasPackaging: false });
    if (qtyError) return { error: qtyError };
    sum = roundQty(sum + q);
    parts.push({ code: l.code.trim(), expiresAt: l.expiresAt, baseQuantity: roundQty(q) });
  }
  if (sum !== roundQty(baseQuantity)) return { error: `La suma de los lotes (${sum}) debe ser igual a lo recibido en unidad base (${roundQty(baseQuantity)})` };
  return { parts };
}

// Reglas de activar/desactivar tracksLots. lotStock = existencia en filas con lote (vencidas incluidas)
export function tracksLotsError({ isKit, was, next, lotStock }) {
  if (next && isKit) return 'Un kit no puede controlar lotes';
  if (was && !next && lotStock > 0) return 'Este producto tiene existencia en lotes; ajústala a 0 antes';
  return null;
}
