import { formatEmployeeId, nextEmployeeId } from '../backend/src/services/employeeNumber.js';

const fakeTx = (ids) => ({
  $queryRaw: async (query) => query.join('').includes('MAX') ? [{
    last: Math.max(0, ...ids.map(id => Number(/^EMP-(\d+)$/.exec(id)?.[1] || 0))).toString(),
  }] : [],
  internalNumberSeries: { findUnique: async () => null, upsert: async () => {} },
});

test('formato EMP-00001', () => {
  expect(formatEmployeeId(1)).toBe('EMP-00001');
  expect(formatEmployeeId(123456)).toBe('EMP-123456');
});

test('sigue después del mayor número de la empresa', async () => {
  expect(await nextEmployeeId(fakeTx([]), 'c1')).toBe('EMP-00001');
  expect(await nextEmployeeId(fakeTx(['EMP-00001', 'EMP-00007', 'EMP-00003']), 'c1')).toBe('EMP-00008');
  expect(await nextEmployeeId(fakeTx(['EMP-00002', 'EMP-raro']), 'c1')).toBe('EMP-00003');
});
