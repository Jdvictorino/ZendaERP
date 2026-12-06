// Dirección web que abre el celular: la app de escritorio corre desde file://, que el celular no puede abrir
export const webBase = () => (window.location.protocol.startsWith('http') ? window.location.origin : (import.meta.env.VITE_WEB_URL || 'https://admin.zendaerp.online'));
