import { Prisma } from '@prisma/client';
import { z } from 'zod';

export const customFieldValuesSchema = z.record(z.string().uuid(), z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()])).optional();

export const CUSTOM_FIELD_ENTITIES = { products: 'Productos', customers: 'Clientes', suppliers: 'Proveedores' };
export const CUSTOM_FIELD_TYPES = { text: 'Texto', number: 'Número', date: 'Fecha', boolean: 'Sí o no', select: 'Lista de opciones' };
const tables = { products: Prisma.sql`products`, customers: Prisma.sql`customers`, suppliers: Prisma.sql`suppliers` };

export const customFieldDefinitions = settings => {
  const configured = settings?.customFieldDefinitions;
  return Object.fromEntries(Object.keys(CUSTOM_FIELD_ENTITIES).map(entity => [
    entity, Array.isArray(configured?.[entity]) ? configured[entity] : []
  ]));
};

const bad = message => Object.assign(new Error(message), { status: 400 });
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

export function mergeCustomValues(definitions, previous, changes) {
  const fields = new Map(definitions.map(field => [field.id, field]));
  const merged = { ...(previous || {}) };
  for (const [key, value] of Object.entries(changes)) {
    if (!fields.has(key)) throw bad('Hay un campo personalizado que no pertenece a este formulario.');
    const field = fields.get(key);
    if (!field.active) throw bad(`«${field.label}» está archivado. Vuelve a abrir el formulario.`);
    if (value === null || (field.type === 'text' && typeof value === 'string' && !value.trim())) {
      delete merged[key];
      continue;
    }
    const allowed = (field.type === 'text' && typeof value === 'string' && value.length <= 500)
      || (field.type === 'number' && typeof value === 'number' && Number.isFinite(value))
      || (field.type === 'boolean' && typeof value === 'boolean')
      || (field.type === 'date' && validDate(value))
      || (field.type === 'select' && field.options.includes(value));
    if (!allowed) throw bad(`Revisa el valor de «${field.label}».`);
    merged[key] = field.type === 'text' ? value.trim() : value;
  }
  return merged;
}

export async function lockCustomFields(tx, companyId, exclusive = false) {
  const key = `custom-fields:${companyId}`;
  if (exclusive) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  } else {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))::text`;
  }
}

export async function customRecordPatch(tx, { companyId, entity, id, changes }) {
  if (!changes || !Object.keys(changes).length) return {};
  await lockCustomFields(tx, companyId);
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  let previous;
  if (id) {
    const [record] = await tx.$queryRaw`
      SELECT "customFields" FROM ${tables[entity]} WHERE "companyId" = ${companyId} AND id = ${id} FOR UPDATE
    `;
    if (!record) throw Object.assign(new Error('Registro no encontrado.'), { status: 404 });
    previous = record.customFields;
  }
  return { customFields: mergeCustomValues(customFieldDefinitions(company?.settings)[entity], previous, changes) };
}
