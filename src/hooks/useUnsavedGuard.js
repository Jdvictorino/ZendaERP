import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../utils/confirmDialog.jsx';

// La pregunta pendiente de la pestaña con cambios; App la consulta antes de cambiar de vista.
let pendingLeave = null;

/** null si no hay cambios sin guardar; si los hay, una promesa que resuelve si el usuario acepta salir. */
export const confirmLeave = () => (pendingLeave ? pendingLeave() : null);

/** Cambios sin guardar de la pestaña activa y la confirmación para salir de ella. */
export default function useUnsavedGuard(tabName) {
    const [dirty, setDirty] = useState(false);

    const ask = useCallback(async () => {
        const ok = await confirmDialog(`Tienes cambios sin guardar en ${tabName}. ¿Salir sin guardar?`, {
            title: 'Cambios sin guardar', confirmText: 'Salir sin guardar', cancelText: 'Seguir editando',
        });
        if (ok) { pendingLeave = null; setDirty(false); }
        return ok;
    }, [tabName]);

    useEffect(() => {
        if (!dirty) return undefined;
        pendingLeave = ask;
        return () => { if (pendingLeave === ask) pendingLeave = null; };
    }, [dirty, ask]);

    /** true si se puede salir de la pestaña (sin cambios, o el usuario aceptó perderlos). */
    const canLeave = useCallback(async () => !dirty || ask(), [dirty, ask]);

    return { dirty, setDirty, canLeave };
}

/**
 * Borrador de una pestaña tomado del perfil. Se vuelve a tomar del perfil cuando este cambia,
 * salvo que haya cambios sin guardar. `saved()` lo marca limpio tras guardar.
 */
export function useDraft(profile, pick, setDirty) {
    const [draft, setDraft] = useState(() => pick(profile || {}));
    const dirtyRef = useRef(false);
    useEffect(() => {
        if (!dirtyRef.current) setDraft(pick(profile || {}));
    }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps
    const change = useCallback((next) => {
        dirtyRef.current = true;
        setDirty?.(true);
        setDraft(next);
    }, [setDirty]);
    const saved = useCallback(() => {
        dirtyRef.current = false;
        setDirty?.(false);
    }, [setDirty]);
    return [draft, change, saved];
}
