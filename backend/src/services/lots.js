// Lotes y vencimientos. "Hoy" es la fecha de RD y se pasa como parámetro a SQL y a JS: vencido = expiresAt < hoy.
import { httpError } from './ncfService.js';
import { roundQty } from './units.js';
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
function validDate(s) {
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

// A qué lotes vuelve `quantity` (base) de un producto/variante de una línea: proporcional a lo que salió de cada lote.
// El resto del redondeo va al último para que la suma sea exacta. Sin `lots` (línea vieja) o sin entradas: "Sin lote".
export function restoreAllocation(lots, productId, variantId, quantity) {
  const mine = (Array.isArray(lots) ? lots : []).filter((e) => e.productId === productId && (e.variantId ?? null) === (variantId ?? null) && Number(e.quantity) > 0);
  const total = roundQty(mine.reduce((s, e) => s + Number(e.quantity), 0));
  if (!mine.length) return [{ lotId: null, quantity }];
  let left = roundQty(quantity);
  const out = mine.map((e, i) => {
    const q = i === mine.length - 1 ? left : roundQty(Math.min(left, (Number(e.quantity) * quantity) / total));
    left = roundQty(left - q);
    return { lotId: e.lotId ?? null, quantity: q };
  });
  return out.filter((a) => a.quantity > 0);
}
