// Un solo criterio para mostrar lo del salón: módulo encendido o negocio de salón/barbería
export const SALON_TYPES = ['salon', 'barberia'];
export const salonModuleOn = (profile) =>
    !!(profile?.settings?.salon?.enabled || profile?.salon?.enabled) || SALON_TYPES.includes(profile?.businessType);

export const CHARGE_KEY = 'salon:chargeTicket';
export const ticketServicesLabel = (ticket) => (ticket.services || []).map((service) => service.name).join(', ');
