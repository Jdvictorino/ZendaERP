import { useEffect } from 'react';

import { INACTIVITY_LIMIT_MS, SESSION_ACTIVITY_KEY } from './sessionActivity.js';

export const INACTIVITY_MESSAGE = 'Tu sesión se cerró tras 30 minutos de inactividad.';
const ACTIVITY_REPORT_INTERVAL_MS = 15 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];

export function useIdleSession(active, onExpire, onActivity) {
    useEffect(() => {
        if (!active) return;

        let lastActivity = Number(window.sessionStorage.getItem(SESSION_ACTIVITY_KEY)) || Date.now();
        let timer;
        let expired = false;
        let lastReport = -Infinity;
        let activityReportTimer;

        const check = () => {
            clearTimeout(timer);
            if (expired) return;
            const remaining = INACTIVITY_LIMIT_MS - (Date.now() - lastActivity);
            if (remaining <= 0) {
                expired = true;
                onExpire();
                return;
            }
            timer = setTimeout(check, remaining);
        };

        const reportActivity = () => {
            if (expired) return;
            lastReport = Date.now();
            activityReportTimer = undefined;
            void onActivity?.().catch(() => {});
        };

        const registerActivity = (event) => {
            if (!event.isTrusted || expired) return;
            // Al despertar un equipo suspendido, una pulsación no revive una sesión vencida.
            if (Date.now() - lastActivity >= INACTIVITY_LIMIT_MS) {
                check();
                return;
            }
            lastActivity = Date.now();
            window.sessionStorage.setItem(SESSION_ACTIVITY_KEY, String(lastActivity));
            check();
            const reportDelay = ACTIVITY_REPORT_INTERVAL_MS - (lastActivity - lastReport);
            if (reportDelay <= 0) {
                clearTimeout(activityReportTimer);
                reportActivity();
            } else if (activityReportTimer === undefined) {
                activityReportTimer = setTimeout(reportActivity, reportDelay);
            }
        };

        window.sessionStorage.setItem(SESSION_ACTIVITY_KEY, String(lastActivity));
        for (const event of ACTIVITY_EVENTS) window.addEventListener(event, registerActivity, { passive: true });
        window.addEventListener('pageshow', check);
        document.addEventListener('visibilitychange', check);
        check();

        return () => {
            clearTimeout(timer);
            clearTimeout(activityReportTimer);
            for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, registerActivity);
            window.removeEventListener('pageshow', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [active, onExpire, onActivity]);
}
