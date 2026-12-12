export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;
export const PASSWORD_HINT = `Usa entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres. Puedes usar una frase.`;

// Comparamos la contraseña completa. Las frases pueden incluir palabras comunes.
const commonPasswords = new Set([
  '123456789012345', '1234567890123456', '12345678901234567890',
  '0123456789012345', 'qwertyuiopasdfgh', 'qwertyuiopasdfghjkl',
  'qwertyuiop123456', 'abcdefghijklmnop', 'abcdefghijklmn',
  'passwordpassword', 'password12345678', '12345678password',
  'contraseñacontraseña', 'contrasenacontrasena', 'micontraseña123',
  'micontrasena123', 'administrador123', 'administrator123',
  'zendaerpzendaerp', 'zendaerp12345678',
]);

export function passwordPolicyError(password) {
  const value = password.normalize('NFC');
  const length = [...value].length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) return PASSWORD_HINT;

  const candidate = value.trim().toLowerCase();
  if (!candidate || commonPasswords.has(candidate) || /^(.{1,8})\1+$/su.test(candidate)) {
    return 'Elige una contraseña menos común. Puedes usar una frase de varias palabras.';
  }
  return null;
}
