// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('../backend/src/middleware/auth.js', () => ({ authenticate: (req, res, next) => next(), authorize: () => (req, res, next) => next() }));
import router from '../backend/src/routes/customerDisplay.js';

const owner = { user: { id: 'cashier' }, companyId: 'store' };
const payload = { currency: 'DOP', total: 118, tax: 18, lines: [{ name: 'Pan', quantity: 2, total: 118 }] };

function handle(method, path, req) {
    const route = router.stack.find(({ route }) => route?.path === path && route.methods[method]).route;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    route.stack.at(-1).handle(req, res, next);
    return { res, next };
}
const create = () => handle('post', '/', owner).res.json.mock.calls[0][0].token;
const publish = (token, revision, cart, who = owner) => handle('put', '/', { ...who, body: { token, revision, cart } });
const observe = (token) => handle('get', '/live', { get: () => 'Bearer ' + token });

it('solo el cajero de la sesión publica y el visor no recibe datos del comprador', () => {
    const token = create();
    expect(observe(token).res.json).toHaveBeenCalledWith({ cart: null });
    const rejected = publish(token, 1, payload, { ...owner, user: { id: 'other' } });
    expect(rejected.res.status).toHaveBeenCalledWith(404);
    publish(token, 2, { ...payload, customerName: 'Cliente privado', customerId: '123' });
    expect(observe(token).res.json).toHaveBeenCalledWith({ cart: payload });
    publish(token, 1, null);
    expect(observe(token).res.json).toHaveBeenCalledWith({ cart: payload });
});

it('oculta el carrito si se desconecta la caja y revoca el enlace al cerrar', () => {
    vi.useFakeTimers();
    try {
        const token = create();
        publish(token, 1, payload);
        vi.advanceTimersByTime(31_000);
        expect(observe(token).res.json).toHaveBeenCalledWith({ cart: null });
        publish(token, 2, payload);
        handle('post', '/close', { ...owner, body: { token } });
        expect(observe(token).res.status).toHaveBeenCalledWith(404);
    } finally {
        vi.useRealTimers();
    }
});
