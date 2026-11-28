// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { inventoryCountToJournalEntries, generateAllJournalEntries } from '../src/utils/chartOfAccounts.js';

const count = { id: 'c1', number: 7, appliedAt: '2026-11-20T15:00:00Z', shortageValue: '25', surplusValue: '10' };

describe('asiento de conteo de inventario', () => {
  it('faltantes y sobrantes: 4 asientos que cuadran', () => {
    const e = inventoryCountToJournalEntries(count);
    expect(e).toHaveLength(4);
    expect(e.reduce((s, x) => s + x.debit, 0)).toBe(e.reduce((s, x) => s + x.credit, 0));
    expect(e.map((x) => [x.account.code, x.debit, x.credit])).toEqual([['5107', 25, 0], ['1103', 0, 25], ['1103', 10, 0], ['5107', 0, 10]]);
    expect(e.every((x) => x.ref === 'Conteo #7' && x.sourceType === 'inventoryCount' && x.sourceId === 'c1')).toBe(true);
  });
  it('sin diferencias -> []', () => {
    expect(inventoryCountToJournalEntries({ ...count, shortageValue: 0, surplusValue: '0' })).toEqual([]);
  });
  it('generateAllJournalEntries los incluye', () => {
    expect(generateAllJournalEntries({ inventoryCounts: [count] })).toHaveLength(4);
  });
});
