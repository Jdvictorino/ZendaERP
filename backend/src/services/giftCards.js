import { createHash, randomBytes } from 'node:crypto';
import { todayRD } from './tax.js';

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
