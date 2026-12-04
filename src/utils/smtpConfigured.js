// El GET de ajustes no manda la contraseña, solo hasPassword
export const smtpConfigured = (profile) => {
    const s = profile?.smtp;
    return !!(s?.host && s?.user && s?.hasPassword);
};
