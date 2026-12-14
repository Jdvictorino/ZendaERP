import { noteAmounts, noteReturnLines } from './noteSplit.js';
import { round2 } from './tax.js';
import { invoiceBalance } from './withholdings.js';

export function earnedCommission(assignment) {
  const { invoice } = assignment;
  if (!invoice.isBilled || ['Anulado', 'Cancelado'].includes(invoice.status)
    || Number(invoice.amountPaid) <= 0 || invoiceBalance(invoice) > 0) return null;

  const creditBase = invoice.creditNotes.reduce((sum, note) => {
    const { base, exempt } = noteAmounts(note, invoice, { lines: noteReturnLines(note, invoice) });
    return sum + base + exempt;
  }, 0);
  const base = Math.max(0, round2(Number(invoice.subtotal) - creditBase));
  const rate = Number(assignment.rate);
  const amount = round2(base * rate / 100);
  if (amount <= 0) return null;
  return {
    invoiceId: invoice.id, number: invoice.invoiceNumber || invoice.orderNumber, date: invoice.date,
    sellerId: assignment.sellerId, sellerName: assignment.sellerName, rate, base, amount,
  };
}
