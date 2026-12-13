import { createHash, randomBytes } from 'node:crypto';
import { round2, todayRD } from './tax.js';
import { invoiceBalance } from './withholdings.js';
const paymentError = (status, message) => Object.assign(new Error(message), { status });

export function giftCardHash(input) {
  const code = String(input || '').trim().replaceAll('-', '').toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(code)) return null;
  return createHash('sha256').update(code).digest('hex');
}

export function generateGiftCardCode() {
  const raw = randomBytes(16).toString('hex').toUpperCase();
  return { code: raw.match(/.{4}/g).join('-'), codeHash: giftCardHash(raw), lastFour: raw.slice(-4) };
}

export function giftCardValidThrough(issuedAt) {
  const [year, month, day] = todayRD(issuedAt).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  return new Date(Date.UTC(year + 1, month - 1, Math.min(day, lastDay)));
}

export function giftCardAvailable(card, currency, at) {
  return card?.currency === currency && !!card.activatedAt && !card.voidedAt
    && card.validThrough >= new Date(todayRD(at)) && Number(card.balance) > 0;
}

export const GIFT_CARD_PAYMENT = 'Bonos o Certificados de Regalo';
export const giftCardPaid = (invoice) => round2((Array.isArray(invoice.payments) ? invoice.payments : []).reduce((sum, payment) => sum + (Number(payment.bonoRegalo) || 0), 0));

export function giftCardSettlement(card, invoice, other, currency, at) {
  if (!giftCardAvailable(card, currency, at)) throw paymentError(409, 'La tarjeta no está disponible o no tiene saldo');
  const amount = round2(invoiceBalance(invoice) - other);
  if (amount <= 0) throw paymentError(400, 'Deja un importe pendiente para la tarjeta de regalo');
  if (amount > Number(card.balance)) throw paymentError(409, 'El saldo de la tarjeta no cubre el importe restante');
  return amount;
}

export async function reverseGiftCardPayments(tx, invoice) {
  const payments = await tx.giftCardRedemption.findMany({ where: { invoiceId: invoice.id, reversedAt: null } });
  let total = 0;
  for (const payment of payments) {
    const claim = await tx.giftCardRedemption.updateMany({ where: { id: payment.id, reversedAt: null }, data: { reversedAt: new Date() } });
    if (claim.count) {
      await tx.giftCard.update({ where: { id: payment.giftCardId }, data: { balance: { increment: payment.amount } } });
      total += Number(payment.amount);
    }
  }
  return round2(total);
}
