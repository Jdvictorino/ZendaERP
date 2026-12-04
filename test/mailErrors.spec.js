import { describe, it, expect, vi } from 'vitest';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('../backend/node_modules/nodemailer/lib/nodemailer.js', () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { mailErrorMessage, sendCompanyMail } from '../backend/src/services/emailService.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

describe('errores del correo en español', () => {
  it.each([
    ['EAUTH', 'El servidor de correo rechazó el usuario o la contraseña'],
    ['ETIMEDOUT', 'El servidor de correo no respondió a tiempo'],
    ['ECONNECTION', 'No se pudo conectar al servidor de correo; revisa el servidor y el puerto'],
    ['ECONNREFUSED', 'No se pudo conectar al servidor de correo; revisa el servidor y el puerto'],
    ['ESOCKET', 'Falló la conexión segura; revisa el puerto y la opción SSL'],
    ['EENVELOPE', 'El servidor de correo rechazó el remitente o el destinatario'],
  ])('%s se explica y conserva el texto original', (code, es) => {
    expect(mailErrorMessage(fail(code, 'original'))).toBe(`${es} (original)`);
  });
  it('un código desconocido deja el mensaje tal cual', () => {
    expect(mailErrorMessage(fail('EOTRO', 'algo raro'))).toBe('algo raro');
  });
  it('sendCompanyMail lanza el error traducido', async () => {
    sendMail.mockRejectedValue(fail('EAUTH', 'Invalid login: 535'));
    const company = { settings: { smtp: { host: 'h', user: 'u', pass: 'p' } } };
    await expect(sendCompanyMail(company, { to: 'a@b.c', subject: 's', html: 'h' }))
      .rejects.toThrow('El servidor de correo rechazó el usuario o la contraseña (Invalid login: 535)');
  });
});
