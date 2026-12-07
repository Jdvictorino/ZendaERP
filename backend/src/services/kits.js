import { roundQty, quantityError } from './units.js';

// Devuelve el primer error de la receta de un kit (en español) o null si es válida.
export function validateKit({ kit, components, productsById, kitId, isService = false }) {
  if (!components?.length && !isService) return 'El kit necesita al menos un componente.';
  if (Number(kit.stock) !== 0) return `Para convertir el producto en ${isService ? 'servicio' : 'kit'} su existencia debe ser 0.`;
  if (kit.hasVariants) return 'Un kit no puede tener variantes.';
  if (kit.hasPackagings) return 'Un kit no puede tener empaques.';
  if (kit.isComponentElsewhere) return 'Este producto es componente de otro kit; no puede convertirse en kit.';
  const seen = new Set();
  for (const c of components || []) {
    const p = productsById[c.componentId];
    if (!p) return 'Un componente del kit no existe.';
    if (c.componentId === kitId) return 'Un kit no puede ser componente de sí mismo.';
    if (seen.has(c.componentId)) return `${p.name} está repetido en el kit.`;
    seen.add(c.componentId);
    if (p.isKit) return `${p.name} es un kit; un kit no puede contener otro kit.`;
    if (p.hasVariants) return `${p.name} tiene variantes y no puede ser componente de un kit.`;
    if (p.status !== 'active') return `${p.name} está inactivo y no puede ser componente de un kit.`;
    const err = quantityError({ quantity: c.quantity, allowFractions: p.allowFractions, hasPackaging: false });
    if (err) return `${p.name}: ${err}`;
  }
  return null;
}

// Cantidad de cada componente que sale por una línea de venta del kit.
export const expandKitLine = ({ quantity, packagingFactor = 1 }, components) => {
  const base = Number(quantity) * Number(packagingFactor);
  return components.map((c) => ({ componentId: c.componentId, quantity: roundQty(base * Number(c.quantity)) }));
};

// Cuántos kits se pueden armar con la existencia actual.
export const kitAvailable = (components, stockById) => {
  const n = Math.min(...components.map((c) => (c.componentId in stockById ? Math.floor(roundQty(Number(stockById[c.componentId]) / Number(c.quantity))) : 0)));
  return Number.isFinite(n) ? Math.max(0, n) : 0; // lista vacía: Infinity -> 0
};

export const kitCost = (components, costById) =>
  Math.round(components.reduce((s, c) => s + Number(costById[c.componentId] ?? 0) * Number(c.quantity), 0) * 1e4) / 1e4;

// Lo que vuelve a inventario por `returnedQuantity` kits de una línea: la foto de la receta de esa venta (no la actual).
// Una línea sin foto (factura vieja o producto normal) se devuelve tal cual.
export function kitRestoreLines(line, returnedQuantity) {
  if (!Array.isArray(line.kitComponents)) return [line];
  return expandKitLine({ quantity: returnedQuantity, packagingFactor: line.packagingFactor ?? 1 }, line.kitComponents)
    .map((c) => ({ productId: c.componentId, quantity: c.quantity }));
}

// Qué descuenta cada línea de una venta: un kit, sus componentes (en orden fijo de receta); un producto normal, él mismo.
// `snapshot` es la foto de la receta que se guarda en la línea. Devuelve { plans } o { error }.
export function planSaleTakes(items, productsById) {
  const plans = [];
  for (const item of items) {
    const product = item.productId ? productsById.get(item.productId) : null;
    if (!product?.isKit) {
      plans.push({ kitName: null, snapshot: null, takes: item.productId ? [{ productId: item.productId, variantId: item.variantId, quantity: item.quantity, packagingFactor: item.packagingFactor ?? 1 }] : [] });
      continue;
    }
    if (product.status !== 'active') return { error: `El kit "${product.name}" está inactivo y no se puede vender.` };
    const recipe = [...product.kitComponents].sort((x, y) => (x.componentId < y.componentId ? -1 : 1));
    if (!recipe.length && !product.isService) return { error: `El kit "${product.name}" no tiene componentes.` };
    const inactive = recipe.find((c) => c.component?.status !== 'active');
    if (inactive) return { error: `El componente "${inactive.component?.name}" del kit "${product.name}" está inactivo; el kit no se puede vender.` };
    const snapshot = recipe.map((c) => ({ componentId: c.componentId, quantity: Number(c.quantity) }));
    const takes = expandKitLine({ quantity: item.quantity, packagingFactor: item.packagingFactor ?? 1 }, snapshot).map((c) => ({ productId: c.componentId, quantity: c.quantity }));
    plans.push({ kitName: product.name, snapshot, takes });
  }
  return { plans };
}
