import { unitOf } from '../../utils/units.js';

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Mensaje si la entrada es un kit sin componentes suficientes (el servidor tiene la última palabra).
export const kitUnavailable = (e) => (e?.isKit && !e.isService && !(Number(e.stock) > 0) ? 'Sin existencia de componentes' : null);

// El kit no tiene existencia propia: su disponible hace de stock (lo usan Pedidos y la caja).
export const withKitStock = (p) => (p?.isService ? { ...p, stock: null } : p?.isKit ? { ...p, stock: p.available ?? 0 } : p);

// La caja y Pedidos venden desde un almacén: su existencia hace de `stock` (y la del kit, de `available`).
export const forWarehouse = (products) => (Array.isArray(products) ? products : []).map((p) => ({
  ...p,
  ...(p.warehouseStock != null ? { stock: p.warehouseStock } : {}),
  ...(p.warehouseAvailable != null ? { available: p.warehouseAvailable } : {}),
  ...(p.variants ? { variants: p.variants.map((v) => (v.warehouseStock != null ? { ...v, stock: v.warehouseStock } : v)) } : {}),
}));

// Entradas vendibles de la caja: cada producto (o variante) en unidad base y una más por cada empaque activo.
// `baseId` agrupa las entradas de un mismo producto/variante (es la clave del chequeo de existencias);
// `options` lista unidad base + empaques para el selector de la línea.
export function catalogEntries(products) {
  return (Array.isArray(products) ? products : [])
    .filter((p) => p.status !== 'inactive')
    .flatMap((p) => {
      const packs = (p.packagings || []).filter((k) => k.status !== 'inactive');
      const unitAbbr = unitOf(p.unit).abbr;
      const bases = p.variants?.length
        ? p.variants.map((v) => ({
            ...p,
            id: `${p.id}:${v.id}`,
            productId: p.id,
            variantId: v.id,
            name: `${p.name} (${v.name})`,
            sku: v.sku || p.sku,
            barcode: v.barcode || p.barcode,
            salePrice: Number(v.salePrice) > 0 ? Number(v.salePrice) : Number(p.salePrice) + Number(v.priceAdjustment || 0),
            stock: v.stock,
            ...(v.attributes?.color ? { variantColor: v.attributes.color } : {}),
          }))
        : [withKitStock(p)];
      return bases.flatMap((b) => {
        const packEntries = packs.map((k) => ({
          ...b,
          id: `${b.id}#${k.id}`,
          productId: b.productId || b.id,
          packagingId: k.id,
          packagingName: k.name,
          factor: Number(k.factor),
          barcode: k.barcode,
          salePrice: k.salePrice != null ? Number(k.salePrice) : round2(Number(k.factor) * Number(b.salePrice)),
          name: `${b.name} — ${k.name}`,
        }));
        const base = { ...b, productId: b.productId || b.id, packagingId: null, packagingName: null, factor: 1, unitAbbr };
        const options = [
          { packagingId: null, packagingName: null, factor: 1, salePrice: Number(b.salePrice) || 0, basePrice: Number(b.salePrice) || 0, id: b.id },
          ...packEntries.map((e) => ({ packagingId: e.packagingId, packagingName: e.packagingName, factor: e.factor, salePrice: e.salePrice, basePrice: Number(e.salePrice) || 0, id: e.id })),
        ];
        return [base, ...packEntries].map((e) => ({ ...e, baseId: b.id, baseName: b.name, unitAbbr, options, basePrice: Number(e.salePrice) || 0, categoryPrices: p.categoryPrices || [] }));
      });
    });
}
