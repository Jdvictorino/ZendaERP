export const INACTIVITY_LIMIT_MS = 30 * 60 * 1000;
export const SESSION_ACTIVITY_KEY = 'zenda.lastActivity';

export function isSessionIdle() {
    const lastActivity = Number(globalThis.sessionStorage?.getItem(SESSION_ACTIVITY_KEY));
    return lastActivity > 0 && Date.now() - lastActivity >= INACTIVITY_LIMIT_MS;
}

export function resetSessionActivity() {
    globalThis.sessionStorage?.removeItem(SESSION_ACTIVITY_KEY);
}
