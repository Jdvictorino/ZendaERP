import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CUSTOM_FIELD_ENTITIES, customFieldDefinitions, lockCustomFields } from '../services/customFields.js';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { rolesFor } from '../permissions.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { publicSettings, mergeSmtp } from '../services/security.js';
import { withholdingsOf, validateWithholdings } from '../services/withholdings.js';
import { paymentTermsOf, validatePaymentTerms, missingTermId } from '../services/paymentTerms.js';
import { remindersOf, remindersUpdate } from '../services/collectionReminders.js';
import { DEFAULT_CUSTOMER_CATEGORIES, planCategoryChanges } from '../services/categoryPrices.js';
import { denyLimited } from '../services/branchScope.js';
import { auditedChange } from '../services/companyChange.js';
import { DOCUMENT_EMAIL_TEMPLATES, documentEmailOverrides, documentTemplateError } from '../services/documentEmailTemplates.js';
import { orderModeError } from '../services/orderModes.js';
import { expiryWarningDays, validWarningDays } from '../services/lots.js';


// Columnas de la empresa que cambia el cuerpo: solo las claves presentes (un guardado parcial no borra el resto)
export const companyUpdateData = (body) => {
  const { name, companyName, rnc, phone, address, currency, email, logo, logoUrl } = body;
  let addressStr = null;
  if (address) {
    addressStr = typeof address === 'object'
      ? [address.street, address.sector, address.city, address.province, address.zipCode, address.country].filter(Boolean).join(', ')
      : address;
  }
  const finalName = name || companyName;
  const logoGiven = logo !== undefined || logoUrl !== undefined;
  return {
    ...(finalName && { name: finalName }),
    ...(rnc !== undefined && { rnc: rnc || null }),
    ...(phone !== undefined && { phone: phone || null }),
    ...(address !== undefined && { address: addressStr || null }),
    ...(currency !== undefined && { currency: currency || 'DOP' }),
    ...(email !== undefined && { email: email || null }),
    ...(logoGiven && { logoUrl: logo || logoUrl || null }),
  };
};

// cash se completa con lo guardado: guardar la impresora no pisa las cajas ni la tolerancia, y al revés
export const mergeCash = (current, incoming) => ({ ...(current || {}), ...(incoming || {}) });

const router = express.Router();
const httpError = (status, message) => Object.assign(new Error(message), { status });
const prisma = new PrismaClient();

// Todas las rutas requieren autenticación
router.use(authenticate);

// GET /settings - Obtener configuraciones del usuario/empresa
// Toda escritura de settings toma el mismo bloqueo por empresa que la emisión de NCF (takeNcf en invoices.js)
// y relee la empresa dentro de él: un guardado de Configuración nunca pisa el contador de una secuencia.
const withSettingsLock = (req, fn) => auditedChange(prisma, req, async (tx) => {
  const companyId = req.companyId;
  await tx.$queryRaw`SELECT set_config('zenda.change_source', 'settings', true)`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`ncf:${companyId}`}))::text`;
  return fn(tx);
});

// Campos guardados en settings JSON con sus valores por defecto: GET y PUT responden igual
export const settingsFields = (settings) => ({
  customFieldDefinitions: customFieldDefinitions(settings),
  emailTemplates: documentEmailOverrides(settings),
  allowCustomization: settings.allowCustomization ?? true,
  customerCategories: settings.customerCategories || DEFAULT_CUSTOMER_CATEGORIES,
  pricing: { categoryDiscounts: {}, maxDiscountPercent: 5, ...(settings.pricing || {}) },
  withholdings: withholdingsOf(settings),
  paymentTerms: paymentTermsOf(settings),
  collectionReminders: remindersOf(settings),
  bankDetails: settings.bankDetails || {
    entityType: 'Persona',
    bankName: '',
    beneficiaryName: '',
    beneficiaryId: '',
    accountType: 'Ahorro en Pesos RD$',
    accountNumber: '',
    bankEmail: ''
  },
  cash: settings.cash || {
    tolerance: 0,
    requireSupervisorBeyondTolerance: true,
    registers: [],
    printing: { mode: 'html', printerName: '' }
  },
  orderMode: settings.orderMode || 'craft',
  availableOrderModes: settings.availableOrderModes || ['craft'],
  businessType: settings.businessType || 'otro',
  inventory: { expiryWarningDays: expiryWarningDays(settings) },
  smtp: publicSettings({ smtp: settings.smtp }).smtp || { host: '', port: 587, secure: false, user: '', pass: '', from: '' },
});

router.get('/', async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Obtener el usuario con su empresa
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        company: true
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const company = user.company;
    const settings = company.settings || {};
    const notifications = company.notifications || {};

    // Transformar a formato esperado por el frontend (ProfileModal)
    // El frontend espera: name, rnc, address (objeto), phone, email, logo, currency, etc.
    res.json({
      // Campos principales mapeados al formato del frontend
      name: company.name,
      rnc: company.rnc || '',
      phone: company.phone || '',
      email: company.email || '',
      logo: company.logoUrl || '',
      currency: company.currency || 'DOP',
      
      // Address como objeto (o parseado si viene como string)
      address: settings.address || {
        street: company.address || '',
        sector: '',
        city: '',
        zipCode: '',
        country: 'República Dominicana'
      },
      
      // Campos guardados en settings JSON
      ...settingsFields(settings),
      notifications: notifications || { sound: { enabled: true, volume: 0.7 } },
      
      // NCF para compatibilidad
      ncf: {
        b01_prefix: company.ncfB01Prefix || '',
        b01_sequence_next: company.ncfB01SequenceNext || 1,
        b02_prefix: company.ncfB02Prefix || '',
        b02_sequence_next: company.ncfB02SequenceNext || 1,
        b03_prefix: settings.ncf?.b03_prefix || '',
        b03_sequence_next: settings.ncf?.b03_sequence_next || 1,
        b04_prefix: settings.ncf?.b04_prefix || '',
        b04_sequence_next: settings.ncf?.b04_sequence_next || 1,
      },

      // Talonarios NCF (Configuración > Secuencias NCF)
      ncfSequences: liveSequences(company),
    });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ error: 'Error al obtener configuraciones' });
  }
});

// PUT /settings - Actualizar configuraciones generales
router.put('/', authorize('admin', 'manager'), denyLimited, async (req, res) => {
  try {
    const userId = req.user.id;
    const { 
      name, companyName, // name o companyName por compatibilidad
      rnc, phone, address, currency, customerCategories, email, 
      logo, logoUrl, // logo o logoUrl por compatibilidad
      bankDetails, cash, notifications, pricing, allowCustomization,
      ncf, // Secuencias NCF
      orderMode, // Modo de pedidos (availableOrderModes y businessType los controla la licencia: se ignoran)
      smtp, // Configuración SMTP
      _categoryMigrations,
      withholdings,
      paymentTerms,
      inventory,
    } = req.body; // collectionReminders se ignora aquí: tiene su ruta propia (la app 1.1.20 manda todo el perfil)

    if (Array.isArray(customerCategories) && customerCategories.some((c) => !String(c ?? '').trim())) {
      return res.status(400).json({ error: 'Cada categoría necesita un nombre' });
    }

    if (withholdings !== undefined) {
      const bad = validateWithholdings(withholdings);
      if (bad) return res.status(400).json({ error: bad });
    }

    if (inventory?.expiryWarningDays !== undefined && !validWarningDays(inventory.expiryWarningDays)) {
      return res.status(400).json({ error: 'Los días de aviso de vencimiento deben ser un número entero de 1 a 365' });
    }

    if (paymentTerms !== undefined) {
      const bad = validatePaymentTerms(paymentTerms);
      if (bad) return res.status(400).json({ error: bad });
    }

    // Obtener el usuario para saber su companyId
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { companyId: true }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Cada caja con sucursal debe apuntar a una sucursal activa de la empresa
    const regBranches = [...new Set((Array.isArray(cash?.registers) ? cash.registers : []).map((r) => r?.branchId).filter((b) => b != null && b !== ''))];
    if (regBranches.length) {
      const ok = await prisma.branch.count({ where: { id: { in: regBranches.map(String) }, companyId: user.companyId, isActive: true } });
      if (ok !== regBranches.length) return res.status(400).json({ error: 'Una caja tiene una sucursal no válida' });
    }

    const locked = await withSettingsLock(req, async (tx) => {
    // Obtener settings y notifications actuales para merge
    const currentCompany = await tx.company.findUnique({
      where: { id: user.companyId },
      select: { settings: true, notifications: true }
    });

    const currentSettings = currentCompany?.settings || {};
    const currentNotifications = currentCompany?.notifications || {};
    
    // Construir nuevo objeto settings con todos los campos extendidos
    const newSettings = { ...currentSettings };
    if (paymentTerms !== undefined && missingTermId(currentSettings.paymentTerms, paymentTerms)) return { rejected: 'No se puede quitar un plazo guardado; desactívalo.' };
    
    if (customerCategories !== undefined) {
      // Renombres y borrados de categorías: precios siempre; clientes solo si el usuario lo aceptó
      const { renames, merges, removed } = planCategoryChanges(
        currentSettings.customerCategories || DEFAULT_CUSTOMER_CATEGORIES, customerCategories, _categoryMigrations);
      const companyId = user.companyId;
      // Ids primero: los cambios son simultáneos y no se encadenan entre sí
      const moves = [];
      for (const { from, to } of [...renames, ...merges]) {
        const customers = _categoryMigrations.apply === true ? await tx.customer.findMany({ where: { companyId, category: from }, select: { id: true } }) : [];
        const prices = renames.some((r) => r.from === from) ? await tx.categoryPrice.findMany({ where: { companyId, category: { equals: from, mode: 'insensitive' } }, select: { id: true } }) : [];
        moves.push({ to, customers: customers.map((c) => c.id), prices: prices.map((c) => c.id) });
      }
      if (removed.length) await tx.categoryPrice.deleteMany({ where: { companyId, OR: removed.map((x) => ({ category: { equals: x, mode: 'insensitive' } })) } });
      for (const m of moves) {
        if (m.customers.length) await tx.customer.updateMany({ where: { id: { in: m.customers } }, data: { category: m.to } });
        if (m.prices.length) await tx.categoryPrice.updateMany({ where: { id: { in: m.prices } }, data: { category: m.to } });
      }
      newSettings.customerCategories = customerCategories;
    }
    if (address !== undefined) {
      // Guardar la dirección como objeto en settings
      newSettings.address = typeof address === 'object' ? address : { street: address || '' };
    }
    if (bankDetails !== undefined) {
      newSettings.bankDetails = bankDetails;
    }
    if (cash !== undefined) {
      newSettings.cash = mergeCash(currentSettings.cash, cash);
    }
    if (pricing !== undefined) {
      newSettings.pricing = pricing;
    }
    if (allowCustomization !== undefined) {
      newSettings.allowCustomization = allowCustomization;
    }
    if (ncf !== undefined) {
      newSettings.ncf = ncf;
    }
    if (orderMode !== undefined) {
      const bad = orderModeError(currentSettings, orderMode);
      if (bad) return { rejected: bad };
      newSettings.orderMode = orderMode;
    }
    if (withholdings !== undefined) {
      newSettings.withholdings = withholdings;
    }
    if (paymentTerms !== undefined) {
      newSettings.paymentTerms = paymentTerms;
    }
    if (inventory?.expiryWarningDays !== undefined) {
      newSettings.inventory = { ...currentSettings.inventory, expiryWarningDays: inventory.expiryWarningDays };
    }
    if (smtp !== undefined) {
      newSettings.smtp = mergeSmtp(currentSettings.smtp, smtp);
    }

    // Actualizar notifications si se proporcionan
    const newNotifications = notifications !== undefined 
      ? { ...currentNotifications, ...notifications }
      : currentNotifications;

    const data = companyUpdateData(req.body);
    data.settings = newSettings;
    data.notifications = newNotifications;

    // Actualizar la empresa
    const updated = await tx.company.update({
      where: { id: user.companyId },
      data,
    });
    return { updated, newSettings, newNotifications };
    });

    if (locked.rejected) return res.status(400).json({ error: locked.rejected });
    const { updated, newSettings, newNotifications } = locked;

    // Devolver respuesta en el mismo formato que GET
    const settings = newSettings;
    res.json({
      name: updated.name,
      rnc: updated.rnc || '',
      phone: updated.phone || '',
      email: updated.email || '',
      currency: updated.currency || 'DOP',
      logo: updated.logoUrl || '',
      address: settings.address || { street: '', sector: '', city: '', zipCode: '', country: 'República Dominicana' },
      ...settingsFields(settings),
      notifications: newNotifications || { sound: { enabled: true, volume: 0.7 } },
      ncfSequences: liveSequences(updated),
      ncf: settings.ncf || {
        b01_prefix: '',
        b01_sequence_next: 1,
        b02_prefix: '',
        b02_sequence_next: 1,
        b03_prefix: '',
        b03_sequence_next: 1,
        b04_prefix: '',
        b04_sequence_next: 1,
      }
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error updating settings:', error);
    res.status(500).json({ error: 'Error al actualizar configuraciones' });
  }
});

// Secuencias NCF con el contador real: B01/B02 cuentan en sus columnas (las usa la facturación)
const liveSequences = (company) => (Array.isArray(company.settings?.ncfSequences) ? company.settings.ncfSequences : [])
  .map((s) => (['B01', 'B02'].includes(s.code) ? { ...s, next: company[`ncf${s.code}SequenceNext`] ?? s.next } : s));

const customFieldSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().trim().min(1, 'Escribe un nombre para el campo.').max(60),
  type: z.enum(['text', 'number', 'date', 'boolean', 'select']),
  active: z.boolean(),
  options: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
}).superRefine((field, ctx) => {
  if (field.type === 'select' && (!field.options.length ||
      new Set(field.options.map(option => option.normalize('NFC').toLocaleLowerCase('es-DO'))).size !== field.options.length)) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'Escribe al menos una opción y evita duplicados.' });
  }
});

router.put('/custom-fields/:entity', authorize('admin'), denyLimited, async (req, res, next) => {
  try {
    const { entity } = req.params;
    if (!Object.hasOwn(CUSTOM_FIELD_ENTITIES, entity)) return res.status(404).json({ error: 'Formulario no encontrado.' });
    const field = customFieldSchema.parse(req.body);
    const result = await withSettingsLock(req, async tx => {
      await lockCustomFields(tx, req.companyId, true);
      const company = await tx.company.findUnique({ where: { id: req.companyId }, select: { settings: true } });
      const settings = company?.settings || {};
      const definitions = customFieldDefinitions(settings);
      const fields = definitions[entity];
      const previous = fields.find(item => item.id === field.id);
      if (field.id && !previous) throw httpError(404, 'Campo personalizado no encontrado.');
      if (previous && previous.type !== field.type) throw httpError(409, 'El tipo de un campo existente se conserva.');
      const label = field.label.normalize('NFC');
      if (fields.some(item => item.id !== field.id && item.label.toLocaleLowerCase('es-DO') === label.toLocaleLowerCase('es-DO'))) {
        throw httpError(409, 'Ya existe un campo con ese nombre en este formulario.');
      }
      const saved = {
        id: previous?.id || randomUUID(), label, type: field.type, active: field.active,
        options: field.type === 'select' ? field.options : [],
      };
      if (previous && saved.label === previous.label && saved.active === previous.active &&
          JSON.stringify(saved.options) === JSON.stringify(previous.options)) return definitions;
      definitions[entity] = previous ? fields.map(item => item.id === field.id ? saved : item) : [...fields, saved];
      await tx.company.update({ where: { id: req.companyId }, data: { settings: { ...settings, customFieldDefinitions: definitions } } });
      await tx.companyChange.create({
        data: {
          companyId: req.companyId, entity: 'settings', recordId: saved.id,
          recordName: `Campo personalizado · ${CUSTOM_FIELD_ENTITIES[entity]} · ${saved.label}`,
          action: previous ? 'update' : 'create', actorId: req.user.id,
          actorName: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || null,
          changes: { customFieldChanged: true },
        }
      });
      return definitions;
    });
    res.json({ customFieldDefinitions: result });
  } catch (error) {
    next(error);
  }
});

router.get('/email-templates', authorize('admin', 'manager', ...rolesFor('invoices', 'finance-accounts-receivable')), async (req, res, next) => {
  try {
    const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { settings: true } });
    res.set('Cache-Control', 'private, no-store');
    res.json({ emailTemplates: documentEmailOverrides(company?.settings) });
  } catch (error) {
    next(error);
  }
});

router.put('/email-templates/:type', authorize('admin'), denyLimited, async (req, res, next) => {
  try {
    const { type } = req.params;
    if (!Object.hasOwn(DOCUMENT_EMAIL_TEMPLATES, type)) return res.status(404).json({ error: 'Plantilla no encontrada.' });
    const input = req.body?.template;
    if (input !== null) {
      const error = documentTemplateError(type, input);
      if (error) return res.status(400).json({ error });
    }
    const emailTemplates = await withSettingsLock(req, async tx => {
      const company = await tx.company.findUnique({ where: { id: req.companyId }, select: { settings: true } });
      const settings = company?.settings || {};
      const overrides = documentEmailOverrides(settings);
      const previous = overrides[type];
      if (input === null) {
        if (!previous) return overrides;
        delete overrides[type];
      } else {
        const template = { subject: input.subject.trim(), body: input.body.trim() };
        if (previous?.subject === template.subject && previous?.body === template.body) return overrides;
        overrides[type] = template;
      }
      await tx.company.update({ where: { id: req.companyId }, data: { settings: { ...settings, emailTemplates: overrides } } });
      await tx.companyChange.create({
        data: {
          companyId: req.companyId, entity: 'settings', recordId: req.companyId,
          recordName: `Plantilla de correo · ${DOCUMENT_EMAIL_TEMPLATES[type].name}`, action: 'update',
          actorId: req.user.id,
          actorName: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || null,
          changes: { emailTemplateChanged: { before: previous ? 'Personalizada' : 'Predeterminada', after: input === null ? 'Predeterminada' : 'Personalizada' } },
        }
      });
      return overrides;
    });
    res.json({ emailTemplates });
  } catch (error) {
    next(error);
  }
});

// PUT /settings/collection-reminders - Recordatorios de cobro: completa lo recibido con lo ya guardado
router.put('/collection-reminders', authorize('admin', 'manager'), denyLimited, async (req, res) => {
  try {
    const result = await withSettingsLock(req, async (tx) => {
      const company = await tx.company.findUnique({ where: { id: req.companyId }, select: { settings: true } });
      const current = company?.settings || {};
      const { error, value } = remindersUpdate(current, req.body?.collectionReminders);
      if (error) return { error };
      await tx.company.update({ where: { id: req.companyId }, data: { settings: { ...current, collectionReminders: value } } });
      return { value };
    });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json({ collectionReminders: result.value });
  } catch (error) {
    console.error('Error updating collection reminders:', error);
    res.status(500).json({ error: 'Error al guardar los recordatorios de cobro' });
  }
});

// PUT /settings/ncf - Guardar las secuencias de talonarios (inicio, fin, siguiente y si está activa)
router.put('/ncf', authorize(...rolesFor('finance-fiscal-management')), denyLimited, async (req, res) => {
  try {
    if (!Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Envía la lista de secuencias NCF.' });
    }
    const updated = await withSettingsLock(req, async (tx) => {
    const company = await tx.company.findUnique({ where: { id: req.companyId } });
    const current = Object.fromEntries(liveSequences(company).map((s) => [s.code, Number(s.next) || 1]));

    const sequences = [];
    for (const s of req.body) {
      const code = String(s.code || '').toUpperCase();
      const [start, end, next] = [s.start, s.end, s.next].map((n) => parseInt(n, 10));
      if (!/^B\d{2}$/.test(code)) throw httpError(400, `Tipo de NCF no válido: ${s.code}`);
      if (!(start >= 1 && end >= start && next >= start)) {
        throw httpError(400, `Revisa la secuencia ${code}: el inicio debe ser 1 o más, el fin no puede ser menor que el inicio y el siguiente no puede ser menor que el inicio.`);
      }
      // Vencimiento (AAAA-MM-DD): el 31 de diciembre del año siguiente a la autorización. B02 y B04 no vencen.
      const expiresAt = ['B02', 'B04'].includes(code) || !s.expiresAt ? null : String(s.expiresAt).slice(0, 10);
      if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) throw httpError(400, `Fecha de vencimiento no válida en la secuencia ${code}.`);
      // Nunca se retrocede el contador: un número ya usado no se vuelve a emitir
      sequences.push({ code, name: String(s.name || code), prefix: String(s.prefix || code).trim(), start, end, next: Math.max(next, current[code] || 0), active: !!s.active, expiresAt });
    }

    const data = { settings: { ...(company.settings || {}), ncfSequences: sequences } };
    for (const s of sequences.filter((x) => ['B01', 'B02'].includes(x.code))) {
      data[`ncf${s.code}Prefix`] = s.prefix;
      data[`ncf${s.code}SequenceNext`] = s.next;
    }
    return tx.company.update({ where: { id: req.companyId }, data });
    });
    res.json({ ncfSequences: liveSequences(updated) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Error updating NCF sequences:', error);
    res.status(500).json({ error: 'Error al actualizar secuencias NCF' });
  }
});

// GET /settings/ncf - Obtener secuencias NCF
router.get('/ncf', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({ where: { id: req.companyId } });
    res.json({ ncfSequences: liveSequences(company) });
  } catch (error) {
    console.error('Error fetching NCF sequences:', error);
    res.status(500).json({ error: 'Error al obtener secuencias NCF' });
  }
});

export default router;
