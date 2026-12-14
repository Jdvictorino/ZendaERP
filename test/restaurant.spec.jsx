import { expect, it } from 'vitest';
import { diningLine, kitchenNext } from '../backend/src/services/restaurant.js';
import { kitchenTicketHTML } from '../src/views/RestaurantView.jsx';

const product = {
  id: 'product', name: 'Pizza', status: 'active', salePrice: 100, isTaxable: true, taxRate: 18,
  variants: [{ id: 'grande', name: 'Grande', priceAdjustment: 20 }],
  packagings: [{ id: 'dos', name: 'Dos unidades', factor: 2, status: 'active' }],
};

it('calcula la comanda a partir del menú de la empresa', () => {
  const row = diningLine({ variantId: 'grande', packagingId: 'dos', notes: 'Sin cebolla', quantity: 1, unitPrice: 1 }, product);
  expect(row).toMatchObject({ productName: 'Pizza · Grande · Dos unidades', unitPrice: 240, taxRate: 18, customizationNotes: 'Sin cebolla' });
});

it('rechaza variantes ajenas, empaques inactivos y cantidades fraccionarias por empaque', () => {
  expect(() => diningLine({ variantId: 'otro', quantity: 1 }, product)).toThrow('variante');
  expect(() => diningLine({ variantId: 'grande', packagingId: 'dos', quantity: 0.5 }, product)).toThrow('cantidades enteras');
  expect(() => diningLine({ variantId: 'grande', packagingId: 'dos', quantity: 1 }, {
    ...product, packagings: [{ ...product.packagings[0], status: 'inactive' }],
  })).toThrow('presentación');
});

it('la comanda avanza en cocina y se puede imprimir con sus notas escapadas', () => {
  expect(kitchenNext).toEqual({ pending: 'preparing', preparing: 'ready' });
  const html = kitchenTicketHTML({ id: '00001111', tableName: 'Mesa <1>', status: 'cancelled',
    items: [{ quantity: 1, productName: 'Pizza', customizationNotes: '<script>alert(1)</script>' }],
  });
  expect(html).toContain('CANCELADA · Mesa &lt;1&gt;');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toContain('<script>');
});
