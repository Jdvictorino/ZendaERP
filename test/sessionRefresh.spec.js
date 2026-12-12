import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// El servidor borra la llave de renovación al usarla: dos 401 a la vez deben compartir una sola renovación
describe('renovación de sesión', () => {
  let client;
  const reload = vi.fn();
  const realLocation = window.location;

  beforeEach(async () => {
    vi.resetModules();
    localStorage.setItem('accessToken', 'viejo');
    localStorage.setItem('refreshToken', 'llave-1');
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } });
    client = await import('../src/api/client.js');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
    reload.mockReset();
    localStorage.clear();
  });

  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

  it('dos pedidos vencidos a la vez renuevan una sola vez', async () => {
    let refreshes = 0;
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'nuevo', refreshToken: 'llave-2' });
      }
      return opts.headers.Authorization === 'Bearer nuevo' ? json(200, { ok: true }) : json(401, {});
    }));

    const [a, b] = await Promise.all([client.post('/a', {}), client.post('/b', {})]);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    expect(refreshes).toBe(1);
    expect(localStorage.getItem('refreshToken')).toBe('llave-2');
  });

  it('si la renovación falla, borra la sesión y recarga la app (en Electron "/login" no existe)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, {})));
    await expect(client.post('/a', {})).rejects.toThrow();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('una renovación en curso no revive una sesión cerrada', async () => {
    const revoked = [];
    let finishRefresh;
    let startRefresh;
    const refreshStarted = new Promise(resolve => { startRefresh = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
      if (url.endsWith('/auth/refresh')) {
        startRefresh();
        return new Promise(resolve => { finishRefresh = resolve; });
      }
      if (url.endsWith('/auth/logout')) {
        revoked.push(JSON.parse(opts.body).refreshToken);
        return json(200, {});
      }
      return json(401, {});
    }));

    const request = client.post('/a', {});
    const failedRequest = expect(request).rejects.toThrow('Session changed');
    await refreshStarted;
    await client.auth.logout();
    finishRefresh(json(200, { accessToken: 'nuevo', refreshToken: 'llave-2' }));
    await failedRequest;

    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(revoked).toEqual(['llave-1', 'llave-2']);
  });
});
