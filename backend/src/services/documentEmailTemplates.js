const common = ['cliente', 'empresa', 'archivo'];
const sale = [...common, 'numero', 'fecha', 'total'];
const note = [...sale, 'documento_original', 'motivo'];

export const DOCUMENT_EMAIL_TEMPLATES = {
  invoice: {
    name: 'Factura',
    variables: [...sale, 'vencimiento', 'saldo'],
    subject: 'Factura {{numero}} de {{empresa}}',
    body: 'Hola {{cliente}},\n\nAdjuntamos la factura {{numero}} por {{total}}.\n\nSaludos,\n{{empresa}}',
  },
  quote: {
    name: 'Cotización',
    variables: sale,
    subject: 'Cotización {{numero}} de {{empresa}}',
    body: 'Hola {{cliente}},\n\nAdjuntamos la cotización {{numero}} por {{total}}.\n\nSaludos,\n{{empresa}}',
  },
  statement: {
    name: 'Estado de cuenta',
    variables: [...common, 'fecha', 'total', 'pagado', 'saldo', 'cantidad_documentos'],
    subject: 'Estado de cuenta de {{empresa}}',
    body: 'Hola {{cliente}},\n\nAdjuntamos tu estado de cuenta al {{fecha}}. El saldo pendiente es {{saldo}}.\n\nSaludos,\n{{empresa}}',
  },
  'credit-note': {
    name: 'Nota de crédito',
    variables: note,
    subject: 'Nota de crédito {{numero}} de {{empresa}}',
    body: 'Hola {{cliente}},\n\nAdjuntamos la nota de crédito {{numero}} por {{total}}.\n\nSaludos,\n{{empresa}}',
  },
  'debit-note': {
    name: 'Nota de débito',
    variables: note,
    subject: 'Nota de débito {{numero}} de {{empresa}}',
    body: 'Hola {{cliente}},\n\nAdjuntamos la nota de débito {{numero}} por {{total}}.\n\nSaludos,\n{{empresa}}',
  },
};

export const DOCUMENT_EMAIL_SUBJECT_MAX = 180;
export const DOCUMENT_EMAIL_BODY_MAX = 6000;
const marker = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function documentTemplateError(type, template) {
  if (!Object.hasOwn(DOCUMENT_EMAIL_TEMPLATES, type)) return 'Tipo de plantilla desconocido.';
  if (typeof template?.subject !== 'string' || !template.subject.trim()) return 'Escribe el asunto.';
  if (template.subject.length > DOCUMENT_EMAIL_SUBJECT_MAX) return 'El asunto es demasiado largo.';
  if (/[\u0000-\u001f\u007f]/.test(template.subject)) return 'Usa una sola línea en el asunto.';
  if (typeof template.body !== 'string' || !template.body.trim()) return 'Escribe el mensaje.';
  if (template.body.length > DOCUMENT_EMAIL_BODY_MAX) return 'El mensaje es demasiado largo.';
  const allowed = new Set(DOCUMENT_EMAIL_TEMPLATES[type].variables);
  for (const text of [template.subject, template.body]) {
    for (const [, key] of text.matchAll(marker)) {
      if (!allowed.has(key)) return `La variable {{${key}}} no está disponible para esta plantilla.`;
    }
    if (/\{\{|\}\}/.test(text.replace(marker, ''))) return 'Revisa el formato de las variables.';
  }
  return null;
}

export function documentEmailOverrides(settings) {
  const data = settings?.emailTemplates || {};
  return Object.fromEntries(Object.keys(DOCUMENT_EMAIL_TEMPLATES).flatMap(type => {
    const template = data[type];
    return documentTemplateError(type, template) ? [] : [[type, { subject: template.subject, body: template.body }]];
  }));
}

export function renderDocumentEmail(template, values) {
  const resolve = text => text.replace(marker, (_match, key) => Object.hasOwn(values, key) ? String(values[key] ?? '') : '');
  return {
    subject: resolve(template.subject).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(),
    body: resolve(template.body).trim(),
  };
}

export function plainEmailHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>');
}
