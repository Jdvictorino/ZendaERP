// Cifrado de secretos guardados en los ajustes (AES-256-GCM). Formato: enc:v1:<iv>:<tag>:<texto cifrado>, todo en base64.
import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';
let warned = false;

function getKey() {
  const raw = process.env.SETTINGS_KEY;
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('SETTINGS_KEY debe tener 32 bytes (base64 o hex)');
  return key;
}

export const isSealed = (text) => typeof text === 'string' && text.startsWith(PREFIX);

export function seal(text) {
  if (!text || isSealed(text)) return text;
  const key = getKey();
  if (!key) {
    if (!warned) { warned = true; console.warn('[secretBox] SETTINGS_KEY no está definida: la contraseña del correo se guarda sin cifrar'); }
    return text;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join(':');
}

export function open(text) {
  if (!isSealed(text)) return text;
  try {
    const key = getKey();
    if (!key) throw new Error('sin clave');
    const [iv, tag, enc] = text.slice(PREFIX.length).split(':').map((s) => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch {
    throw new Error('No se pudo descifrar la contraseña del correo; revisa SETTINGS_KEY');
  }
}
