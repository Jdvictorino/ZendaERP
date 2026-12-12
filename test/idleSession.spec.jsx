import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INACTIVITY_LIMIT_MS, SESSION_ACTIVITY_KEY } from '../src/hooks/sessionActivity.js';
import { useIdleSession } from '../src/hooks/useIdleSession.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    cleanup();
    sessionStorage.clear();
    vi.useRealTimers();
});

it('cierra al cumplirse el tiempo aunque se hayan recargado las vistas', () => {
    const expire = vi.fn();
    const first = renderHook(() => useIdleSession(true, expire));
    act(() => vi.advanceTimersByTime(INACTIVITY_LIMIT_MS - 100));
    first.unmount();
    renderHook(() => useIdleSession(true, expire));
    expect(expire).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(100));
    expect(expire).toHaveBeenCalledTimes(1);
});

it('al despertar comprueba el tiempo real, aun sin ejecutar el temporizador', () => {
    const expire = vi.fn();
    renderHook(() => useIdleSession(true, expire));
    const start = Number(sessionStorage.getItem(SESSION_ACTIVITY_KEY));

    vi.setSystemTime(start + INACTIVITY_LIMIT_MS);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(expire).toHaveBeenCalledTimes(1);
});
