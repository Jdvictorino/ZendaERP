import toast from 'react-hot-toast';
import { settings as settingsApi } from '../../api/client.js';
import { playSuccessSound, playErrorSound } from '../../utils/soundPlayer.js';

export const sanitizeForBackend = (value) => {
    if (value === null) return null;
    if (Array.isArray(value)) {
        return value
            .map((entry) => sanitizeForBackend(entry))
            .filter((entry) => entry !== undefined);
    }
    if (typeof value === 'object') {
        const output = {};
        Object.entries(value).forEach(([key, val]) => {
            if (val === undefined) return;
            if (typeof val === 'number' && !Number.isFinite(val)) return;
            const sanitized = sanitizeForBackend(val);
            if (sanitized !== undefined) output[key] = sanitized;
        });
        return output;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'boolean') {
        return value;
    }
    return undefined;
};

/** Lo que vuelve al perfil tras guardar: solo las claves enviadas, con el valor del servidor si lo trae. */
export const sentFromSaved = (payload, saved) => {
    const { _categoryMigrations, ...sent } = payload;
    return Object.fromEntries(Object.keys(sent).map((k) => [k, saved?.[k] ?? sent[k]]));
};

/**
 * Guarda solo los campos de una pestaña (PUT /settings acepta parciales: lo que no viene no cambia).
 * onSaved recibe solo esas claves: el resto del perfil no se toca.
 */
export async function saveSettings(partial, { onSaved, onDone } = {}) {
    const payload = sanitizeForBackend(partial);
    const promise = settingsApi.update(payload);
    await toast.promise(promise, {
        loading: 'Guardando configuración...',
        success: (saved) => {
            playSuccessSound();
            onDone?.(saved);
            onSaved?.(sentFromSaved(payload, saved));
            return '¡Configuración guardada!';
        },
        error: (e) => {
            playErrorSound();
            return e?.message || 'No se pudo guardar la configuración.';
        }
    }).catch(() => {});
}
