import { expect, it } from 'vitest';
import { generateGiftCardCode, giftCardAvailable, giftCardHash, giftCardValidThrough } from '../backend/src/services/giftCards.js';

it('el código completo identifica la tarjeta y solo se persiste su hash', () => {
  const first = generateGiftCardCode();
  const second = generateGiftCardCode();
  expect(first.codeHash).not.toBe(second.codeHash);
  expect(giftCardHash(first.code.toLowerCase())).toBe(first.codeHash);
  expect(first.code.slice(-4)).toBe(first.lastFour);
  expect(giftCardHash(first.lastFour)).toBeNull();
});

it('calcula doce meses con fecha dominicana, incluido un 29 de febrero', () => {
  expect(giftCardValidThrough(new Date('2028-03-01T02:00:00Z')).toISOString()).toBe('2029-02-28T00:00:00.000Z');
});

it('solo acepta saldo activo, vigente y de la misma moneda', () => {
  const card = { currency: 'DOP', balance: 50, activatedAt: new Date(), validThrough: new Date('2027-01-01') };
  const lastDay = new Date('2027-01-02T03:59:00Z');
  expect(giftCardAvailable(card, 'DOP', lastDay)).toBe(true);
  expect(giftCardAvailable(card, 'DOP', new Date('2027-01-02T04:00:00Z'))).toBe(false);
  expect(giftCardAvailable({ ...card, activatedAt: null }, 'DOP', lastDay)).toBe(false);
  expect(giftCardAvailable(card, 'USD', lastDay)).toBe(false);
});
