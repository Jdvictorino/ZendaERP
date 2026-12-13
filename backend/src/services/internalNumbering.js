import { Prisma } from '@prisma/client';

export const MAX_INTERNAL_NUMBER = Number.MAX_SAFE_INTEGER - 1;
export const NUMBER_SERIES = {
  sales: { label: 'Pedidos y facturas', prefix: 'ORD', digits: 6, sources: [
    { table: Prisma.sql`invoices`, column: Prisma.sql`"orderNumber"` },
    { table: Prisma.sql`invoices`, column: Prisma.sql`"invoiceNumber"` },
  ] },
  quotes: { label: 'Cotizaciones', prefix: 'COT', digits: 6, sources: [
    { table: Prisma.sql`quotes`, column: Prisma.sql`number` },
  ] },
  purchases: { label: 'Órdenes de compra', prefix: 'OC', digits: 5, sources: [
    { table: Prisma.sql`purchase_orders`, column: Prisma.sql`number` },
  ] },
  employees: { label: 'Empleados', prefix: 'EMP', digits: 5, sources: [
    { table: Prisma.sql`users`, column: Prisma.sql`"employeeId"` },
  ] },
};

export const formatInternalNumber = (prefix, digits, value) => `${prefix}-${String(value).padStart(digits, '0')}`;
const noSequence = (message) => Object.assign(new Error(message), { status: 409 });
const seriesKey = (companyId, type) => ({ companyId_type: { companyId, type } });

async function legacyFloor(db, companyId, type, prefix) {
  let last = 0n;
  const beginsWith = `${prefix}-`;
  for (const { table, column } of NUMBER_SERIES[type].sources) {
    const start = prefix.length + 2;
    const [result] = await db.$queryRaw`
      SELECT COALESCE(MAX(
        CASE WHEN substring(${column}, ${start}::integer) ~ '^[0-9]+$'
          THEN substring(${column}, ${start}::integer)::numeric END
      ), 0)::text AS "last"
      FROM ${table}
      WHERE "companyId" = ${companyId} AND left(${column}, ${beginsWith.length}::integer) = ${beginsWith}
    `;
    const value = BigInt(result?.last ?? '0');
    if (value > last) last = value;
  }
  return last + 1n;
}

export async function readInternalSeries(db, companyId, type) {
  const stored = await db.internalNumberSeries.findUnique({ where: seriesKey(companyId, type) });
  if (stored) return stored;
  const { prefix, digits } = NUMBER_SERIES[type];
  return { companyId, type, prefix, digits, nextValue: await legacyFloor(db, companyId, type, prefix) };
}

async function lockSeries(tx, companyId, type) {
  const namespaces = { employees: 'employee', purchases: 'purchase-number', quotes: 'quote-number' };
  const lock = type === 'sales' ? companyId : `${namespaces[type]}:${companyId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))::text`;
}

async function storeSeries(tx, series) {
  const { companyId, type, prefix, digits, nextValue } = series;
  return tx.internalNumberSeries.upsert({
    where: seriesKey(companyId, type),
    create: { companyId, type, prefix, digits, nextValue },
    update: { prefix, digits, nextValue },
  });
}

export function publicSeries({ type, prefix, digits, nextValue }) {
  return { type, label: NUMBER_SERIES[type].label, prefix, digits, next: nextValue.toString() };
}

export async function takeInternalNumber(tx, companyId, type) {
  await lockSeries(tx, companyId, type);
  const current = await readInternalSeries(tx, companyId, type);
  if (current.nextValue > BigInt(MAX_INTERNAL_NUMBER)) throw noSequence('La serie interna alcanzó el límite de numeración.');
  await storeSeries(tx, { ...current, nextValue: current.nextValue + 1n });
  return formatInternalNumber(current.prefix, current.digits, current.nextValue);
}

export async function updateInternalSeries(tx, companyId, patch) {
  const { type } = patch;
  await lockSeries(tx, companyId, type);
  const before = await readInternalSeries(tx, companyId, type);
  const prefix = patch.prefix ?? before.prefix;
  let floor = before.nextValue;
  if (prefix !== before.prefix) {
    const existing = await legacyFloor(tx, companyId, type, prefix);
    if (existing > floor) floor = existing;
  }
  const nextValue = patch.next === undefined ? floor : BigInt(patch.next);
  if (nextValue < floor) throw noSequence(`El próximo número de «${NUMBER_SERIES[type].label}» debe ser al menos ${floor}.`);
  if (nextValue > BigInt(MAX_INTERNAL_NUMBER)) throw noSequence('La serie interna alcanzó el límite de numeración.');
  const digits = patch.digits ?? before.digits;
  const after = { ...before, prefix, digits, nextValue };
  if (prefix !== before.prefix || digits !== before.digits || nextValue !== before.nextValue) {
    await storeSeries(tx, after);
  }
  return { before: publicSeries(before), after: publicSeries(after) };
}
