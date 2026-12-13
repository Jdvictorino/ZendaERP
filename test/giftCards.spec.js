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

import { buildEcfFromInvoice, ecfToXml } from '../backend/src/services/ecfXmlBuilder.js';
import { giftCardSettlement, reverseGiftCardPayments } from '../backend/src/services/giftCards.js';
import { generate607Data } from '../src/utils/dgiiReportGenerator.js';
import { invoiceToJournalEntries, creditNoteToJournalEntries } from '../src/utils/chartOfAccounts.js';
import { vi } from 'vitest';

const redemptionDate = new Date('2026-12-13T12:00:00Z');
const available = { currency: 'DOP', balance: 40, activatedAt: redemptionDate, validThrough: new Date('2027-01-01') };

it('combina el saldo de la tarjeta con otro medio y exige saldar el pedido', () => {
  expect(giftCardSettlement(available, { total: 100 }, 60, 'DOP', redemptionDate)).toBe(40);
  expect(() => giftCardSettlement(available, { total: 100 }, 59.99, 'DOP', redemptionDate)).toThrow('no cubre');
  expect(() => giftCardSettlement(available, { total: 100 }, 100, 'DOP', redemptionDate)).toThrow('importe pendiente');
});

it('declara el bono y el efectivo por separado en e-CF, 607 y contabilidad', () => {
  const invoice = {
    total: 118, subtotal: 100, taxAmount: 18, date: redemptionDate,
    amountPaid: 118, payments: [{ efectivo: 78, bonoRegalo: 40 }],
    items: [{ quantity: 1, unitPrice: 100, taxRate: 18, productName: 'Artículo' }],
  };
  const result = buildEcfFromInvoice(invoice, { rnc: '101000000', name: 'Tienda' }, 'E32', 'E320000000001');
  expect(result.ECF.Encabezado.IdDoc.TablaFormasPago.FormaDePago).toEqual([
    { FormaPago: '5', MontoPago: '40.00' },
    { FormaPago: '1', MontoPago: '78.00' },
  ]);
  expect(ecfToXml(result)).toMatch(/<FormaPago>5<\/FormaPago>[\s\S]*<FormaPago>1<\/FormaPago>/);
  expect(generate607Data([invoice])[0]).toMatchObject({
    'Bonos o Certificados de Regalo': 40, Efectivo: 78, 'Venta a Crédito': 0,
  });
  const entries = invoiceToJournalEntries(invoice);
  expect(entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ account: expect.objectContaining({ code: '5108' }), debit: 40 }),
    expect.objectContaining({ account: expect.objectContaining({ code: '1101' }), debit: 78 }),
  ]));
  expect(creditNoteToJournalEntries({ amount: 118, giftCardRefund: 40 })).toEqual(expect.arrayContaining([
    expect.objectContaining({ account: expect.objectContaining({ code: '5108' }), credit: 40 }),
  ]));
});

it('devuelve a la tarjeta una anulación completa solo una vez', async () => {
  const tx = {
    giftCardRedemption: {
      findMany: vi.fn().mockResolvedValue([{ id: 'r', giftCardId: 'c', amount: 40 }]),
      updateMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
    },
    giftCard: { update: vi.fn() },
  };
  const invoice = { id: 'i', payments: [{ bonoRegalo: 40 }] };
  expect(await reverseGiftCardPayments(tx, invoice)).toBe(40);
  expect(await reverseGiftCardPayments(tx, invoice)).toBe(0);
  expect(tx.giftCard.update).toHaveBeenCalledOnce();
});
