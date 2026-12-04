import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticate, authorize } from '../middleware/auth.js';
import { sendCompanyMail } from '../services/emailService.js';
import { z } from 'zod';
import { rolesFor } from '../permissions.js';
import { createWindowCounter, isCompanyContact } from '../services/mailGuard.js';

const router = express.Router();
const prisma = new PrismaClient();

// Todas las rutas de email requieren autenticación
router.use(authenticate);

const MAIL_LIMIT = 50;
const mailLimiter = createWindowCounter(MAIL_LIMIT, 60 * 60 * 1000);

const sendEmailSchema = z.object({
  to: z.string().email('Email de destino inválido'),
  subject: z.string().min(1, 'El asunto es requerido'),
  html: z.string().min(1, 'El contenido HTML es requerido'),
  text: z.string().optional(),
  filename: z.string().optional(),
  base64Attachment: z.string().optional()
});

router.post('/send', authorize(...rolesFor('invoices', 'finance-accounts-receivable')), async (req, res, next) => {
  try {
    const data = sendEmailSchema.parse(req.body);
    
    // Obtener la empresa del usuario autenticado para cargar sus configuraciones
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { company: true }
    });

    if (!user || !user.company) {
      return res.status(404).json({ error: 'Empresa no encontrada para el usuario' });
    }

    if (!(await isCompanyContact(prisma, req.companyId, data.to))) {
      return res.status(400).json({ error: 'Solo se puede enviar a clientes, proveedores o usuarios de la empresa' });
    }
    if (mailLimiter.count(req.companyId) >= MAIL_LIMIT) {
      return res.status(429).json({ error: 'Se alcanzó el límite de 50 correos por hora' });
    }

    const attachments = [];
    if (data.base64Attachment) {
      attachments.push({
        filename: data.filename || 'documento.pdf',
        content: data.base64Attachment
      });
    }

    const result = await sendCompanyMail(user.company, {
      to: data.to,
      subject: data.subject,
      html: data.html,
      text: data.text || '',
      attachments
    });

    mailLimiter.hit(req.companyId); // solo cuentan los envíos exitosos
    res.json({ success: true, result });
  } catch (error) {
    next(error);
  }
});

export default router;
