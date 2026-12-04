// Correo (SMTP): servidor propio para enviar documentos y prueba de envío
import React, { useState, useRef } from 'react';
import toast from 'react-hot-toast';
import { Save } from 'lucide-react';
import api, { settings as settingsApi } from '../../api/client.js';
import { playSuccessSound, playErrorSound } from '../../utils/soundPlayer.js';
import Card, { CardBody } from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { useDraft } from '../../hooks/useUnsavedGuard.js';
import { saveSettings, sanitizeForBackend, sentFromSaved } from './saveSettings.js';

const pick = (p) => ({ smtp: p.smtp || { host: '', port: 587, secure: false, user: '', pass: '', from: '' } });

const EmailTab = ({ profile, canEdit, onSaved, setDirty }) => {
    const [formData, setFormData, markSaved] = useDraft(profile, pick, setDirty);
    const isMasterUser = canEdit;
    const dirty = useRef(false);
    const [testEmail, setTestEmail] = useState(() => api.auth?.getCurrentUser?.()?.email || '');
    const [testEmailLoading, setTestEmailLoading] = useState(false);

    const handleTestEmail = async () => {
        if (!testEmail || !testEmail.trim()) {
            toast.error('Por favor, ingresa un correo de destino para la prueba.');
            return;
        }

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(testEmail.trim())) {
            toast.error('Por favor, ingresa un correo válido.');
            return;
        }

        setTestEmailLoading(true);

        const html = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #4f46e5; border-radius: 8px; background-color: #fcfcff;">
                <h2 style="color: #4f46e5; margin-bottom: 10px;">Zenda ERP: prueba de correo SMTP exitosa 🎉</h2>
                <p style="font-size: 15px; color: #1e293b; line-height: 1.6;">
                    ¡Felicitaciones! Este es un correo electrónico de prueba enviado exitosamente desde la configuración SMTP de <strong>Zenda ERP</strong>.
                </p>
                <div style="background-color: #f1f5f9; border-left: 4px solid #4f46e5; padding: 12px; font-size: 13px; color: #475569; margin: 20px 0;">
                    <strong>Proveedor:</strong> Servidor SMTP propio de la empresa<br/>
                    <strong>Servidor:</strong> ${formData.smtp?.host || 'N/A'}:${formData.smtp?.port || '587'}<br/>
                    <strong>Usuario SMTP:</strong> ${formData.smtp?.user || 'N/A'}<br/>
                    <strong>Destino:</strong> ${testEmail}
                </div>
                <p style="font-size: 12px; color: #94a3b8; margin-top: 30px;">
                    Este correo confirma que tu conexión para el envío automático de documentos (facturas, recibos, cotizaciones y estados de cuenta) está 100% funcional.
                </p>
            </div>
        `;

        try {
            if (isMasterUser && dirty.current) {
                const payload = sanitizeForBackend({ smtp: formData.smtp });
                const saved = await settingsApi.update(payload);
                markSaved();
                dirty.current = false;
                if (onSaved) onSaved(sentFromSaved(payload, saved));
                toast.success('Configuración de correo guardada');
            }

            const result = await api.email.send({
                to: testEmail.trim(),
                subject: 'Zenda ERP: prueba de conexión del correo SMTP',
                html,
                text: '¡Prueba exitosa! Tu conexión de correo SMTP en Zenda ERP funciona perfectamente.'
            });

            if (result && result.success) {
                toast.success('¡Correo de prueba enviado con éxito! Revisa tu bandeja de entrada.');
                playSuccessSound();
            } else {
                toast.error('Error al enviar el correo de prueba.');
                playErrorSound();
            }
        } catch (err) {
            console.error('Error al probar email:', err);
            toast.error(err?.message || 'Error al enviar el correo de prueba.');
            playErrorSound();
        } finally {
            setTestEmailLoading(false);
        }
    };

    const setSmtp = (patch) => { dirty.current = true; setFormData({ ...formData, smtp: { ...(formData.smtp || {}), ...patch } }); };
    const setPort = (v) => {
        const port = v === '' ? '' : Number(v);
        setSmtp({ port, ...(port === 465 ? { secure: true } : port === 587 || port === 25 ? { secure: false } : {}) });
    };
    const port = Number(formData.smtp?.port);
    const portMismatch = (port === 465 && !formData.smtp?.secure) || ((port === 587 || port === 25) && !!formData.smtp?.secure);

    return (
        <Card>
            <CardBody className="space-y-6">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Correo (SMTP)</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Configura tu propio servidor de correo profesional SMTP para enviar facturas, recibos, cotizaciones y estados de cuenta a tus clientes.</p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                    <div>
                        <label className="block text-slate-700 text-sm font-semibold mb-2 dark:text-slate-300">Servidor SMTP (host)</label>
                        <input aria-label="Servidor SMTP (host)"
                            type="text"
                            className="input-base"
                            placeholder="smtp.gmail.com"
                            value={formData.smtp?.host || ''}
                            onChange={(e) => isMasterUser && setSmtp({ host: e.target.value })}
                            disabled={!isMasterUser}
                        />
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-semibold mb-2 dark:text-slate-300">Puerto SMTP</label>
                        <input aria-label="Puerto SMTP"
                            type="number"
                            className="input-base"
                            placeholder="587"
                            value={formData.smtp?.port || ''}
                            onChange={(e) => isMasterUser && setPort(e.target.value)}
                            disabled={!isMasterUser}
                        />
                    </div>

                    <div className="flex items-center pt-8">
                        <label className="flex items-center gap-2 text-slate-700 text-sm font-semibold dark:text-slate-300 cursor-pointer">
                            <input
                                type="checkbox"
                                className="rounded border-slate-300 text-brand-600 focus:border-brand-300 focus:ring focus:ring-brand-200 focus:ring-opacity-50"
                                checked={!!formData.smtp?.secure}
                                onChange={(e) => isMasterUser && setSmtp({ secure: e.target.checked })}
                                disabled={!isMasterUser}
                            />
                            Usar SSL/TLS (puerto 465)
                        </label>
                        <p aria-live="polite" className="ml-3 text-xs text-amber-600">{portMismatch ? 'El puerto 465 usa SSL; el 587 usa STARTTLS' : ''}</p>
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-semibold mb-2 dark:text-slate-300">Usuario SMTP (correo)</label>
                        <input aria-label="Usuario SMTP (correo)"
                            type="text"
                            className="input-base font-mono"
                            placeholder="facturas@miempresa.com"
                            value={formData.smtp?.user || ''}
                            onChange={(e) => isMasterUser && setSmtp({ user: e.target.value })}
                            disabled={!isMasterUser}
                        />
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-semibold mb-2 dark:text-slate-300">Contraseña SMTP</label>
                        <input aria-label="Contraseña SMTP"
                            type="password"
                            className="input-base font-mono"
                            placeholder={formData.smtp?.hasPassword ? 'Guardada (escribe para cambiarla)' : '••••••••••••••••'}
                            value={formData.smtp?.pass || ''}
                            onChange={(e) => isMasterUser && setSmtp({ pass: e.target.value, clearPassword: false })}
                            disabled={!isMasterUser}
                        />
                        {isMasterUser && (formData.smtp?.hasPassword || formData.smtp?.pass) && !formData.smtp?.clearPassword && (
                            <button type="button" className="mt-1 text-xs text-red-600 hover:underline"
                                onClick={() => setSmtp({ pass: '', hasPassword: false, clearPassword: true })}>Borrar contraseña</button>
                        )}
                        {formData.smtp?.clearPassword && <p className="mt-1 text-xs text-slate-500">La contraseña se borrará al guardar</p>}
                    </div>

                    <div>
                        <label className="block text-slate-700 text-sm font-semibold mb-2 dark:text-slate-300">Remitente</label>
                        <input aria-label="Remitente"
                            type="text"
                            className="input-base"
                            placeholder="Mi Empresa <facturas@miempresa.com>"
                            value={formData.smtp?.from || ''}
                            onChange={(e) => isMasterUser && setSmtp({ from: e.target.value })}
                            disabled={!isMasterUser}
                        />
                    </div>
                </div>

                <div className="text-xs text-slate-400 border-t border-slate-100 pt-4 dark:border-slate-800">
                    💡 <strong>Nota:</strong> Si no tienes un correo SMTP profesional o dejas estos campos vacíos, el sistema utilizará automáticamente el enlace <strong>Mailto:</strong> para abrir el cliente de correo local predeterminado de tu dispositivo (Outlook, Mail, Gmail, etc.) al enviar documentos.
                </div>

                {isMasterUser && (
                    <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-slate-800">
                        <Button onClick={() => saveSettings({ smtp: formData.smtp }, { onSaved, onDone: () => { markSaved(); dirty.current = false; } })} className="flex items-center gap-2">
                            <Save size={16} /> Guardar correo
                        </Button>
                    </div>
                )}

                {/* Probar conexión */}
                <div className="border-t border-slate-100 pt-6 dark:border-slate-800 space-y-4">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Probar conexión de envío</h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Ingresa una dirección de correo para enviar un mensaje de prueba con tus credenciales SMTP activas. La prueba se envía a un cliente, proveedor o usuario de la empresa; usa tu propio correo.
                    </p>
                    <div className="flex gap-2 max-w-md">
                        <input aria-label="Correo de prueba"
                            type="email"
                            value={testEmail}
                            onChange={(e) => setTestEmail(e.target.value)}
                            placeholder="correo-prueba@destinatario.com"
                            className="input-base flex-1"
                            disabled={testEmailLoading}
                        />
                        <Button
                            onClick={handleTestEmail}
                            disabled={testEmailLoading || !isMasterUser}
                            variant="secondary"
                            className="whitespace-nowrap"
                        >
                            {testEmailLoading ? 'Probando...' : 'Probar envío'}
                        </Button>
                    </div>
                </div>
            </CardBody>
        </Card>
    );
};

export default EmailTab;
