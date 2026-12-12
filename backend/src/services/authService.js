import { formatEmployeeId } from './employeeNumber.js';
import { hashPassword, verifyPassword } from './password.js';
import { liveSessionWhere } from './sessionActivity.js';
import { beginTotpLogin, finishTotpLogin } from './accountTotp.js';
import { auditedChange, setChangeActor } from './companyChange.js';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import prisma from '../db.js';
import { sendMail } from './emailService.js';

import { requireJwtSecret, publicCompany, isActiveAccount } from './security.js';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';
const REFRESH_TOKEN_EXPIRES_IN = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
const BILLING_BLOCK_MODE = process.env.BILLING_BLOCK_MODE || 'auto';
const VALID_BLOCK_MODES = new Set(['auto', 'write', 'hard']);

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function getEmailWhere(email) {
  return {
    equals: email,
    mode: 'insensitive'
  };
}

function getEffectiveBlockMode(company) {
  const mode = company?.settings?.billingPolicy?.blockMode;
  return VALID_BLOCK_MODES.has(mode) ? mode : BILLING_BLOCK_MODE;
}

/**
 * Servicio de autenticación
 * Maneja registro, login, tokens y recuperación de contraseña
 */
export const authService = {
    /**
     * Solicitar recuperación de contraseña
     */
    async forgotPassword(email) {
        const normalizedEmail = normalizeEmail(email);

        if (!normalizedEmail) {
          return true;
        }

      // Buscar usuario
        const user = await prisma.user.findFirst({ where: { email: getEmailWhere(normalizedEmail) } });
      if (!user) {
        // No revelar si existe o no
        return true;
      }

      // Generar token seguro
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 1000 * 60 * 60); // 1 hora

      // Guardar token en BD (tabla passwordResetToken)
      await prisma.passwordResetToken?.deleteMany({ where: { userId: user.id } });
      await prisma.passwordResetToken?.create({
        data: {
          userId: user.id,
          token,
          expiresAt: expires
        }
      });

      // Construir enlace de recuperación
      const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
      const resetUrl = `${baseUrl}/reset-password?token=${token}`;

      // Enviar email
      await sendMail({
        to: normalizedEmail,
        subject: 'Recupera tu contraseña',
        html: `<p>Hola,</p><p>Solicitaste restablecer tu contraseña. Haz clic en el siguiente enlace para continuar:</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>Si no solicitaste este cambio, ignora este correo.</p>`,
        text: `Solicitaste restablecer tu contraseña. Enlace: ${resetUrl}`
      });
      return true;
    },
  /**
   * Registrar nueva empresa y usuario administrador
   */
  async register({ email, password, firstName, lastName, companyName, phone, photoUrl, companyLogo, cellphone, idNumber, gender, address, businessType, cargo }) {
    const normalizedEmail = normalizeEmail(email);

    // Verificar si el email ya existe
    const existingUser = await prisma.user.findFirst({ where: { email: getEmailWhere(normalizedEmail) } });
    if (existingUser) {
      throw new Error('El correo electrónico ya está registrado');
    }

    const hashedPassword = await hashPassword(password);

    // Determinar modo de pedido según tipo de actividad comercial
    const CRAFT_BUSINESS_TYPES = new Set([
      'restaurante', 'comida_rapida', 'food_truck', 'cafeteria', 'reposteria',
      'tienda_regalos', 'tienda_personalizada', 'libreria', 'floristeria'
    ]);
    const resolvedBusinessType = businessType || 'otro';
    const initialOrderMode = CRAFT_BUSINESS_TYPES.has(resolvedBusinessType) ? 'craft' : 'distributor';

    // Crear empresa y usuario admin en transacción
    const result = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: companyName || `Empresa de ${firstName}`,
          email: normalizedEmail,
          phone,
          logoUrl: companyLogo || null,
          billingStatus: 'trial',
          billingDueDate: (() => {
            const date = new Date();
            date.setDate(date.getDate() + 14);
            return date;
          })(),
          settings: {
            orderMode: initialOrderMode,
            availableOrderModes: [initialOrderMode],
            businessType: resolvedBusinessType,
          },
        }
      });

      const user = await tx.user.create({
        data: {
          companyId: company.id,
          email: normalizedEmail,
          passwordHash: hashedPassword,
          firstName,
          lastName,
          phone,
          photoUrl: photoUrl || null,
          isAdmin: true,
          role: 'admin',
          // Empresa nueva: el administrador es el primer empleado
          employeeId: formatEmployeeId(1),
          cargo: cargo || 'Administrador',
          status: 'active',
          cellphone: cellphone || null,
          idNumber: idNumber || null,
          gender: gender || null,
          address: address ? address : {},
        }
      });

      return { company, user };
    });

    // Generar tokens
    const tokens = this.generateTokens(result.user);

    // Guardar refresh token
    await this.saveRefreshToken(result.user.id, tokens.refreshToken);

    return {
      user: this.sanitizeUser(result.user),
      company: publicCompany(result.company),
      ...tokens
    };
  },

  /**
   * Iniciar sesión
   */
  async login(email, password) {
    const normalizedEmail = normalizeEmail(email);

    const user = await prisma.user.findFirst({
      where: { email: getEmailWhere(normalizedEmail) },
      include: { company: true }
    });

    if (!user) {
      throw new Error('Credenciales inválidas');
    }

    const isValidPassword = await verifyPassword(password, user.passwordHash);
    if (!isValidPassword) {
      throw new Error('Credenciales inválidas');
    }

    this.assertLoginAvailable(user);
    return beginTotpLogin(user, (tx, current) => this.finishLogin(tx, current));
  },

  completeTotpLogin(challengeToken, code) {
    return finishTotpLogin(challengeToken, code, (tx, user, factorVersion) => this.finishLogin(tx, user, factorVersion));
  },

  assertLoginAvailable(user) {
    if (!isActiveAccount(user)) {
      throw Object.assign(new Error('Tu cuenta está desactivada. Contacta al administrador.'), { status: 401 });
    }

    const now = new Date();
    const hasGrace = user.company?.billingGraceUntil && new Date(user.company.billingGraceUntil) > now;
    const status = user.company?.billingStatus;
    const mode = getEffectiveBlockMode(user.company);
    const tenantBlocked =
      ['suspended', 'blocked', 'cancelled'].includes(status) ||
      (status === 'past_due' && !hasGrace && mode === 'hard');

    if (tenantBlocked) {
      throw Object.assign(new Error('La cuenta de tu empresa está suspendida por pagos pendientes. Contacta a soporte administrativo.'), { status: 402 });
    }

  },

  async finishLogin(db, user, factorVersion) {
    this.assertLoginAvailable(user);
    await db.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() }
    });

    const tokens = this.generateTokens(user, undefined, factorVersion);
    await this.saveRefreshToken(user.id, tokens.refreshToken, db);

    return {
      user: this.sanitizeUser(user),
      company: publicCompany(user.company),
      ...tokens
    };
  },

  /**
   * Refrescar access token usando refresh token
   */
  async refreshToken(refreshToken) {
    try {
      const decoded = jwt.verify(refreshToken, requireJwtSecret(process.env));
      
      if (decoded.type !== 'refresh' || typeof decoded.userId !== 'string') {
        throw new Error('Refresh token inválido');
      }

      const now = new Date();
      const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
      const legacy = !Object.hasOwn(decoded, 'sessionId');
      if (!legacy && (typeof decoded.sessionId !== 'string' || !decoded.sessionId)) {
        throw new Error('Refresh token inválido');
      }
      const where = legacy
        ? { userId: decoded.userId, expiresAt: { gt: now }, lastActivityAt: null }
        : liveSessionWhere(decoded.sessionId, decoded.userId, now);
      const storedToken = await prisma.refreshToken.findFirst({ where: { ...where, tokenHash } });

      if (!storedToken) {
        throw new Error('Refresh token inválido o expirado');
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        include: { company: true, accountTotp: { select: { version: true } } }
      });

      if (!user || !isActiveAccount(user)) {
        throw new Error('Usuario no encontrado o inactivo');
      }

      if (user.accountTotp?.version !== decoded.factorVersion) throw new Error('El segundo paso de la sesión cambió');
      const tokens = this.generateTokens(user, storedToken.id, decoded.factorVersion);
      const rotationTime = new Date();
      const sessionWindow = legacy
        ? { lastActivityAt: null, expiresAt: { gt: rotationTime } }
        : liveSessionWhere(storedToken.id, user.id, rotationTime);
      const { count } = await prisma.refreshToken.updateMany({
        where: { ...sessionWindow, id: storedToken.id, userId: user.id, tokenHash },
        data: {
          tokenHash: crypto.createHash('sha256').update(tokens.refreshToken).digest('hex'),
          expiresAt: new Date(jwt.decode(tokens.refreshToken).exp * 1000),
          ...(legacy ? { lastActivityAt: rotationTime } : {})
        }
      });
      if (count !== 1) throw new Error('Refresh token inválido');

      return {
        user: this.sanitizeUser(user),
        company: publicCompany(user.company),
        ...tokens
      };
    } catch (error) {
      throw new Error('No se pudo refrescar el token');
    }
  },

  /**
   * Cerrar sesión (invalidar refresh token)
   */
  async logout(userId, refreshToken) {
    if (refreshToken) {
      const { userId: tokenOwner, type, sessionId } = jwt.verify(refreshToken, requireJwtSecret(process.env));
      if (type !== 'refresh' || typeof tokenOwner !== 'string' || (userId && userId !== tokenOwner)) {
        throw Object.assign(new Error('Token de renovación inválido'), { status: 401 });
      }
      const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
      const session = typeof sessionId === 'string' && sessionId ? { id: sessionId } : { tokenHash };
      await prisma.refreshToken.deleteMany({ where: { userId: tokenOwner, ...session } });
    } else {
      // Si no hay refresh token, eliminar todos los tokens del usuario
      await prisma.refreshToken.deleteMany({
        where: { userId }
      });
    }
    return { success: true };
  },

  /**
   * Cambiar contraseña
   */
  async changePassword(userId, currentPassword, newPassword) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    
    if (!user) {
      throw new Error('Usuario no encontrado');
    }

    const isValidPassword = await verifyPassword(currentPassword, user.passwordHash);
    if (!isValidPassword) {
      throw new Error('La contraseña actual es incorrecta');
    }

    const hashedPassword = await hashPassword(newPassword);
    
    await prisma.$transaction(async (tx) => {
      await setChangeActor(tx, user);
      const updated = await tx.user.updateMany({
        where: { id: userId, passwordHash: user.passwordHash },
        data: { passwordHash: hashedPassword }
      });
      if (updated.count !== 1) throw new Error('La contraseña actual es incorrecta');
      await tx.refreshToken.deleteMany({ where: { userId } });
    });

    return { success: true };
  },

  /**
   * Obtener perfil del usuario actual
   */
  async getProfile(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { company: true }
    });

    if (!user) {
      throw new Error('Usuario no encontrado');
    }

    return {
      user: this.sanitizeUser(user),
      company: publicCompany(user.company),
      billing: {
        status: user.company?.billingStatus || 'active',
        dueDate: user.company?.billingDueDate || null,
        graceUntil: user.company?.billingGraceUntil || null,
        blockedReason: user.company?.billingBlockedReason || null,
        lastPaymentAt: user.company?.lastPaymentAt || null,
      }
    };
  },

  /**
   * Actualizar perfil del usuario
   */
  async updateProfile(req, data) {
    const allowedFields = ['firstName', 'lastName', 'phone', 'photoUrl'];
    const updateData = {};
    
    for (const field of allowedFields) {
      if (data[field] !== undefined) {
        updateData[field] = data[field];
      }
    }

    const user = await auditedChange(prisma, req, (tx) => tx.user.update({
      where: { id: req.user.id },
      data: updateData,
      include: { company: true }
    }));

    return {
      user: this.sanitizeUser(user),
      company: publicCompany(user.company)
    };
  },

  // ==================== HELPERS ====================

  /**
   * Generar access y refresh tokens
   */
  generateTokens(user, sessionId = crypto.randomUUID(), factorVersion) {
    const accessToken = jwt.sign(
      {
        userId: user.id,
        sessionId,
        ...(factorVersion ? { factorVersion } : {}),
        companyId: user.companyId,
        role: user.role,
        isAdmin: user.isAdmin
      },
      requireJwtSecret(process.env),
      { expiresIn: JWT_EXPIRES_IN }
    );

    const refreshToken = jwt.sign(
      { userId: user.id, sessionId, type: 'refresh', ...(factorVersion ? { factorVersion } : {}) },
      requireJwtSecret(process.env),
      { expiresIn: REFRESH_TOKEN_EXPIRES_IN, jwtid: crypto.randomUUID() }
    );

    return { accessToken, refreshToken };
  },

  async updateFactorSession(tx, user, sessionId, factorVersion) {
    const now = new Date();
    const tokens = this.generateTokens(user, sessionId, factorVersion);
    const { count } = await tx.refreshToken.updateMany({
      where: liveSessionWhere(sessionId, user.id, now),
      data: {
        tokenHash: crypto.createHash('sha256').update(tokens.refreshToken).digest('hex'),
        expiresAt: new Date(jwt.decode(tokens.refreshToken).exp * 1000),
        lastActivityAt: now
      }
    });
    if (count !== 1) throw Object.assign(new Error('Sesión vencida'), { status: 401 });
    await tx.refreshToken.deleteMany({ where: { userId: user.id, id: { not: sessionId } } });
    return tokens;
  },

  /**
   * Guardar refresh token en la base de datos
   */
  async saveRefreshToken(userId, refreshToken, db = prisma) {
    const { sessionId, exp } = jwt.decode(refreshToken);
    const now = new Date();
    await db.refreshToken.deleteMany({ where: { userId, expiresAt: { lte: now } } });
    await db.refreshToken.create({
      data: {
        id: sessionId,
        userId,
        tokenHash: crypto.createHash('sha256').update(refreshToken).digest('hex'),
        expiresAt: new Date(exp * 1000),
        lastActivityAt: now
      }
    });
  },

  /**
   * Sanitizar datos del usuario (remover campos sensibles)
   */
  sanitizeUser(user) {
    const { passwordHash, pinHash, photoUrl, accountTotp, ...safeUser } = user;
    // Mapear photoUrl -> photoURL para el frontend
    return {
      ...safeUser,
      photoURL: photoUrl || null
    };
  }
};

export default authService;
