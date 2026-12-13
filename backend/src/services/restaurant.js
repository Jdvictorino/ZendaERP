import { httpError } from './ncfService.js';
import { round2 } from './tax.js';
import { quantityError } from './units.js';

export const kitchenNext = { pending: 'preparing', preparing: 'ready' };

export function diningLine(item, product) {
  if (!product || product.status === 'inactive') throw httpError(400, 'El plato no está disponible');
  const variant = product.variants.find((row) => row.id === item.variantId);
  const pack = product.packagings.find((row) => row.id === item.packagingId && row.status === 'active');
  if ((product.variants.length && !variant) || (item.variantId && !variant) || (item.packagingId && !pack)) {
    throw httpError(400, 'Selecciona una variante o presentación válida');
  }
  const problem = quantityError({ quantity: item.quantity, allowFractions: product.allowFractions && !product.isKit, hasPackaging: !!pack });
  if (problem) throw httpError(400, problem);
  const unitPrice = Number(variant?.salePrice) > 0 ? Number(variant.salePrice) : Number(product.salePrice) + Number(variant?.priceAdjustment || 0);
  return {
    productId: product.id, variantId: variant?.id || null, packagingId: pack?.id || null,
    productName: [product.name, variant?.name, pack?.name].filter(Boolean).join(' · '),
    quantity: item.quantity, unitPrice: pack ? Number(pack.salePrice ?? round2(unitPrice * Number(pack.factor))) : unitPrice,
    taxRate: product.isTaxable ? Number(product.taxRate) : 0, discountPercent: 0,
    customizationNotes: item.notes || '',
  };
}

export async function restaurantEnabled(db, companyId) {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  if (company?.settings?.orderMode !== 'restaurant') throw httpError(403, 'El modo Restaurante no está activo');
}

export const lockDiningTable = (tx, tableId) => tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'dining:' + tableId}))::text`;
