import { describe, it, expect } from 'vitest';
import { smtpConfigured } from '../src/utils/smtpConfigured.js';

describe('smtpConfigured', () => {
  it('verdadero con host, usuario y hasPassword', () => {
    expect(smtpConfigured({ smtp: { host: 'h', user: 'u', hasPassword: true } })).toBe(true);
  });
  it('falso sin hasPassword o sin perfil', () => {
    expect(smtpConfigured({ smtp: { host: 'h', user: 'u' } })).toBe(false);
    expect(smtpConfigured({ settings: { smtp: { host: 'h', user: 'u', hasPassword: true } } })).toBe(false);
    expect(smtpConfigured(null)).toBe(false);
  });
});
