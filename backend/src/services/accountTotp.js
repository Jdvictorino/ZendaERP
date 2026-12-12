import { createHash, createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import prisma from '../db.js';
import { isActiveAccount, requireJwtSecret } from './security.js';
import { verifyPassword } from './password.js';
import { getKey, isSealed, open, seal } from './secretBox.js';
import { generateSecret, otpauthUri, verifyTotp } from './totp.js';

const WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const fail = (status, message) => Object.assign(new Error(message), { status });
const invalidCode = () => fail(401, 'Código inválido o solicitud vencida. Puedes volver a iniciar sesión.');
const limitReached = () => fail(429, 'Se alcanzó el límite de intentos. Espera cinco minutos.');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const signingKey = () => requireJwtSecret(process.env);
const credential = (hash) => createHmac('sha256', signingKey()).update(hash).digest('hex');
const createRecoveryCode = () => randomBytes(10).toString('hex').toUpperCase().match(/.{5}/g).join('-');

function decodeSetup(token) {
  try {
    const payload = jwt.verify(token, signingKey());
    if (payload.type === 'totp-setup' && isSealed(payload.secret)) return payload;
  } catch {
    // Una configuración vencida se puede iniciar de nuevo.
  }
  throw fail(400, 'Inicia de nuevo la configuración del autenticador.');
}

async function currentAccount(userId, password) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!isActiveAccount(user) || !(await verifyPassword(password, user.passwordHash))) {
    throw fail(400, 'La contraseña actual es incorrecta.');
  }
  return user;
}

async function lockAccount(tx, id) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
  return tx.user.findUnique({ where: { id }, include: { company: true, accountTotp: true } });
}

function matchCode(factor, code, now) {
  const value = code.trim();
  if (/^\d{6}$/.test(value)) {
    if (!isSealed(factor.secret)) return null;
    const step = verifyTotp(open(factor.secret), value, { now: now.getTime(), lastStep: factor.lastStep });
    return step === null ? null : { lastStep: step };
  }
  const normalized = value.replaceAll('-', '').toUpperCase();
  if (!/^[A-F0-9]{20}$/.test(normalized)) return null;
  const hash = digest(normalized);
  if (!factor.recoveryDigests.includes(hash)) return null;
  return { recoveryDigests: factor.recoveryDigests.filter((item) => item !== hash) };
}

function attemptState(factor, now) {
  if (factor.attemptsUntil && factor.attemptsUntil > now) {
    return { attempts: factor.attempts, attemptsUntil: factor.attemptsUntil };
  }
  return { attempts: 0, attemptsUntil: new Date(now.getTime() + WINDOW_MS) };
}

async function verifyAttempt(tx, factor, code, now) {
  const state = attemptState(factor, now);
  if (state.attempts >= MAX_ATTEMPTS) return { error: limitReached() };
  const match = matchCode(factor, code, now);
  if (!match) {
    await tx.accountTotp.update({
      where: { userId: factor.userId },
      data: { ...state, attempts: state.attempts + 1 }
    });
    return { error: invalidCode() };
  }
  return { match };
}

export async function prepareAccountTotp(userId, password) {
  const user = await currentAccount(userId, password);
  if (await prisma.accountTotp.findUnique({ where: { userId }, select: { version: true } })) {
    throw fail(409, 'La verificación en dos pasos ya está activada.');
  }
  if (!getKey()) throw fail(503, 'El autenticador todavía no está configurado en el servidor.');
  const secret = generateSecret();
  const setupToken = jwt.sign({
    type: 'totp-setup', userId, secret: seal(secret), credential: credential(user.passwordHash)
  }, signingKey(), { expiresIn: '10m' });
  return { setupToken, secret, uri: otpauthUri(secret, user.email) };
}

export async function enableAccountTotp(userId, setupToken, code, updateSession) {
  const payload = decodeSetup(setupToken);
  if (payload.userId !== userId) throw invalidCode();
  return prisma.$transaction(async (tx) => {
    const user = await lockAccount(tx, userId);
    if (!isActiveAccount(user) || Date.now() >= payload.exp * 1000 || credential(user.passwordHash) !== payload.credential) throw invalidCode();
    if (user.accountTotp) throw fail(409, 'La verificación en dos pasos ya está activada.');
    const lastStep = verifyTotp(open(payload.secret), code, {});
    if (lastStep === null) throw fail(400, 'Código inválido. Revisa la app de autenticación.');
    const recoveryCodes = Array.from({ length: 8 }, createRecoveryCode);
    const factor = await tx.accountTotp.create({
      data: {
        userId, secret: payload.secret, lastStep,
        recoveryDigests: recoveryCodes.map((value) => digest(value.replaceAll('-', '')))
      }
    });
    return { enabled: true, recoveryCodes, ...(await updateSession(tx, user, factor.version)) };
  });
}

export async function disableAccountTotp(userId, password, code, updateSession) {
  const verifiedUser = await currentAccount(userId, password);
  const result = await prisma.$transaction(async (tx) => {
    const user = await lockAccount(tx, userId);
    if (!isActiveAccount(user) || user.passwordHash !== verifiedUser.passwordHash) throw invalidCode();
    const factor = user.accountTotp;
    if (!factor) throw fail(409, 'La verificación en dos pasos ya está desactivada.');
    const { error } = await verifyAttempt(tx, factor, code, new Date());
    if (error) return { error };
    await tx.accountTotp.delete({ where: { userId } });
    return { enabled: false, ...(await updateSession(tx, user, null)) };
  });
  if (result.error?.status === 401) throw fail(400, 'Código inválido.');
  if (result.error) throw result.error;
  return result;
}

export async function beginTotpLogin(user, finishLogin) {
  return prisma.$transaction(async (tx) => {
    const current = await lockAccount(tx, user.id);
    if (!isActiveAccount(current) || current.passwordHash !== user.passwordHash) throw invalidCode();
    const factor = current.accountTotp;
    if (!factor) return finishLogin(tx, current);
    const now = new Date();
    if (attemptState(factor, now).attempts >= MAX_ATTEMPTS) throw limitReached();
    const challenge = randomBytes(32).toString('base64url');
    const token = jwt.sign({
      type: 'totp-login', userId: user.id, challenge, credential: credential(user.passwordHash)
    }, signingKey(), { expiresIn: '5m' });
    await tx.accountTotp.update({ where: { userId: user.id }, data: { challengeDigest: digest(challenge) } });
    return { mfaRequired: true, challengeToken: token };
  });
}

export async function finishTotpLogin(challengeToken, code, finishLogin) {
  let challenge;
  try {
    challenge = jwt.verify(challengeToken, signingKey());
    if (challenge.type !== 'totp-login' || typeof challenge.userId !== 'string' || typeof challenge.challenge !== 'string') throw invalidCode();
  } catch {
    throw invalidCode();
  }

  const result = await prisma.$transaction(async (tx) => {
    const user = await lockAccount(tx, challenge.userId);
    const factor = user?.accountTotp;
    if (!isActiveAccount(user) || !factor || Date.now() >= challenge.exp * 1000 || factor.challengeDigest !== digest(challenge.challenge) ||
        credential(user.passwordHash) !== challenge.credential) throw invalidCode();
    const { error, match } = await verifyAttempt(tx, factor, code, new Date());
    if (error) return { error };
    await tx.accountTotp.update({
      where: { userId: user.id },
      data: { ...match, challengeDigest: null, attempts: 0, attemptsUntil: null }
    });
    return finishLogin(tx, user, factor.version);
  });
  if (result.error) throw result.error;
  return result;
}
