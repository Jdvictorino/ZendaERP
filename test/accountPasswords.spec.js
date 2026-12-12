// @vitest-environment node
import { describe, expect, it } from 'vitest';
import bcrypt from '../backend/node_modules/bcryptjs/index.js';
import { hashPassword, newPasswordSchema, verifyPassword } from '../backend/src/services/password.js';

describe('contraseñas de cuenta', () => {
  it('valida el margen de longitud sin exigir tipos de caracteres', () => {
    expect(newPasswordSchema.safeParse('frase sencilla').success).toBe(false);
    expect(newPasswordSchema.safeParse('una frase sencilla de mi negocio').success).toBe(true);
    expect(newPasswordSchema.safeParse('a'.repeat(129)).success).toBe(false);
    expect(newPasswordSchema.safeParse('1234567890123456').success).toBe(false);
    expect(newPasswordSchema.safeParse('abc'.repeat(6)).success).toBe(false);
  });

  it('verifica contraseñas existentes sin exigir la política nueva', async () => {
    const legacy = await bcrypt.hash('Clave8!', 4);
    expect(await verifyPassword('Clave8!', legacy)).toBe(true);
    expect(await verifyPassword('incorrecta', legacy)).toBe(false);
  });

  it('conserva toda la contraseña Unicode y normaliza equivalentes canónicos', async () => {
    const password = '🌿'.repeat(20) + 'señal de la tarde';
    const hash = await hashPassword(password);
    expect(await verifyPassword(password.normalize('NFD'), hash)).toBe(true);
    expect(await verifyPassword('🌿'.repeat(20) + 'otra frase al final', hash)).toBe(false);
  });
});
