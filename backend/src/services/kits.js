import { roundQty, quantityError } from './units.js';

// Devuelve el primer error de la receta de un kit (en español) o null si es válida.
export function validateKit({ kit, components, productsById, kitId }) {
  if (!components?.length) return 'El kit necesita al menos un componente.';
  if (Number(kit.stock) !== 0) return 'Para convertir el producto en kit su existencia debe ser 0.';
  if (kit.hasVariants) return 'Un kit no puede tener variantes.';
  if (kit.hasPackagings) return 'Un kit no puede tener empaques.';
  if (kit.isComponentElsewhere) return 'Este producto es componente de otro kit; no puede convertirse en kit.';
  const seen = new Set();
  for (const c of components) {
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
export const kitAvailable = (components, stockById) => Math.max(0, Math.min(
  ...components.map((c) => (c.componentId in stockById ? Math.floor(Number(stockById[c.componentId]) / Number(c.quantity)) : 0)),
));

export const kitCost = (components, costById) =>
  Math.round(components.reduce((s, c) => s + Number(costById[c.componentId] ?? 0) * Number(c.quantity), 0) * 1e4) / 1e4;
