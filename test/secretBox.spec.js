import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { seal, open } from '../backend/src/services/secretBox.js';
import { publicSettings, mergeSmtp } from '../backend/src/services/security.js';
import { smtpReady } from '../backend/src/services/reminderSender.js';

const k1 = crypto.randomBytes(32).toString('base64');
const k2 = crypto.randomBytes(32).toString('hex');
let old;
beforeEach(() => { old = process.env.SETTINGS_KEY; });
afterEach(() => { if (old === undefined) delete process.env.SETTINGS_KEY; else process.env.SETTINGS_KEY = old; });

describe('secretBox', () => {
  it('ida y vuelta con clave base64 y hex', () => {
    for (const k of [k1, k2]) {
      process.env.SETTINGS_KEY = k;
      const s = seal('clave-123');
      expect(s.startsWith('enc:v1:')).toBe(true);
      expect(s).not.toContain('clave-123');
      expect(open(s)).toBe('clave-123');
    }
  });
  it('open devuelve el texto sin prefijo', () => {
    process.env.SETTINGS_KEY = k1;
    expect(open('plano')).toBe('plano');
  });
  it('clave equivocada: error claro', () => {
    process.env.SETTINGS_KEY = k1;
    const s = seal('x');
    process.env.SETTINGS_KEY = k2;
    expect(() => open(s)).toThrow('No se pudo descifrar la contraseña del correo; revisa SETTINGS_KEY');
  });
  it('sin clave guarda en claro', () => {
    delete process.env.SETTINGS_KEY;
    expect(seal('x')).toBe('x');
  });
});

describe('contraseña en ajustes', () => {
  it('publicSettings nunca devuelve pass, ni cifrada', () => {
    process.env.SETTINGS_KEY = k1;
    const out = publicSettings({ smtp: { host: 'h', pass: seal('x') } });
    expect(out.smtp.pass).toBeUndefined();
    expect(out.smtp.hasPassword).toBe(true);
    expect(JSON.stringify(out)).not.toContain('enc:v1');
  });
  it('mergeSmtp cifra, conserva y borra', () => {
    process.env.SETTINGS_KEY = k1;
    const a = mergeSmtp({}, { host: 'h', pass: 'nueva' });
    expect(open(a.pass)).toBe('nueva');
    expect(mergeSmtp(a, { host: 'h', pass: '' }).pass).toBe(a.pass);
    expect(mergeSmtp(a, { host: 'h', clearPassword: true }).pass).toBe('');
    expect(mergeSmtp(a, { host: 'h', clearPassword: true })).not.toHaveProperty('clearPassword');
  });
  it('una contraseña guardada en claro se cifra al guardar de nuevo', () => {
    process.env.SETTINGS_KEY = k1;
    expect(mergeSmtp({ pass: 'vieja' }, { host: 'h', pass: '' }).pass.startsWith('enc:v1:')).toBe(true);
  });
  it('smtpReady sigue siendo verdadero con contraseña cifrada', () => {
    process.env.SETTINGS_KEY = k1;
    expect(smtpReady({ settings: { smtp: { host: 'h', user: 'u', pass: seal('x') } } })).toBe(true);
  });
});
