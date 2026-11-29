// @vitest-environment node
import { vi } from 'vitest';
import { errorHandler } from '../backend/src/middleware/errorHandler.js';

const send = (err) => {
  const res = { code: 200, body: null };
  res.status = (c) => { res.code = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  errorHandler(err, {}, res, () => {});
  return res;
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('manejador global de errores', () => {
  const cruce = { error: 'Hubo un cruce con otra operación; intenta de nuevo.' };
  it('P2034 (conflicto o bloqueo cruzado) -> 409', () => {
    expect(send(Object.assign(new Error('Transaction failed due to a write conflict or a deadlock'), { code: 'P2034' }))).toMatchObject({ code: 409, body: cruce });
  });
  it('40P01 de Postgres desde una consulta directa -> 409', () => {
    expect(send(Object.assign(new Error('Raw query failed. Code: `40P01`. Message: `deadlock detected`'), { code: 'P2010', meta: { code: '40P01' } }))).toMatchObject({ code: 409, body: cruce });
    expect(send(new Error('ERROR: deadlock detected'))).toMatchObject({ code: 409, body: cruce });
  });
  it('lo demás sigue igual', () => {
    expect(send(Object.assign(new Error('x'), { code: 'P2002' }))).toMatchObject({ code: 409, body: { error: 'El registro ya existe' } });
    expect(send(Object.assign(new Error('Almacén no válido'), { status: 400 }))).toMatchObject({ code: 400, body: { error: 'Almacén no válido' } });
    expect(send(new Error('boom'))).toMatchObject({ code: 500 });
  });
});
