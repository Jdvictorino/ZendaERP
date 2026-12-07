import React, { useState } from 'react';
import { Eye, EyeOff, Mail, Lock, ArrowRight } from 'lucide-react';


const LoginScreen = ({ onLogin, error, onOpenRegister, onOpenForgot }) => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [isLoading, setIsLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            await onLogin(email, password);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="login-background flex items-center justify-center min-h-screen p-4 sm:p-8">
            <div className="card w-full max-w-[28rem] px-5 py-7 sm:p-9 shadow-soft">
                {/* Branding */}
                <div className="text-center mb-7">
                    <div className="inline-flex items-center justify-center w-full mb-4">
                        <img
                            src={`${import.meta.env.BASE_URL}icon.svg`}
                            alt="Zenda ERP"
                            className="h-14 w-auto rounded-xl"
                        />
                    </div>
                    <h1 className="text-3xl font-extrabold text-ink dark:text-white tracking-tight">
                        Zenda ERP
                    </h1>
                    <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                        El mejor amigo de tus finanzas
                    </p>
                </div>

                {/* Form */}
                <form onSubmit={handleSubmit}>
                    {/* Email */}
                    <label htmlFor="email-address" className="mb-1.5 block text-sm font-semibold text-ink-soft">Correo electrónico</label>
                    <div className="relative">
                        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400">
                            <Mail size={18} />
                        </div>
                        <input
                            id="email-address"
                            name="email"
                            type="email"
                            autoComplete="email"
                            required
                            className="input-base h-12 pl-12 pr-4 text-base"
                            placeholder="Correo electrónico"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                    </div>

                    {/* Password */}
                    <label htmlFor="password" className="mb-1.5 mt-4 block text-sm font-semibold text-ink-soft">Contraseña</label>
                    <div className="relative">
                        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400">
                            <Lock size={18} />
                        </div>
                        <input
                            id="password"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            autoComplete="current-password"
                            required
                            className="input-base h-12 pl-12 pr-12 text-base"
                            placeholder="Contraseña"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            className="absolute right-1 top-1/2 -translate-y-1/2 grid h-10 w-10 place-items-center rounded-lg text-ink-muted hover:text-ink transition-colors"
                        >
                            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                    </div>

                    {/* Error message */}
                    {error && (
                        <div className="mt-4 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/30">
                            <p role="alert" className="text-sm font-medium text-danger-700 dark:text-danger-400 text-center">{error}</p>
                        </div>
                    )}

                    {/* Submit */}
                    <button
                        type="submit"
                        disabled={isLoading}
                        className="mt-4 w-full h-12 flex items-center justify-center gap-2 bg-brand-600 hover:bg-brand-700 active:bg-brand-800 text-white text-base font-semibold rounded-lg transition-colors disabled:opacity-60 disabled:pointer-events-none"
                    >
                        {isLoading ? (
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        ) : (
                            <>
                                Iniciar Sesión
                                <ArrowRight size={18} />
                            </>
                        )}
                    </button>
                </form>

                {/* Footer links */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={onOpenRegister}
                        className="text-sm font-bold text-brand-600 dark:text-brand-400 hover:text-brand-700 transition-colors active:scale-95"
                    >
                        Crear cuenta
                    </button>
                    <button
                        type="button"
                        onClick={() => onOpenForgot && onOpenForgot(email)}
                        className="text-sm font-medium text-ink-muted dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 transition-colors active:scale-95"
                    >
                        ¿Olvidaste tu contraseña?
                    </button>
                </div>

                {/* Brand footer */}
                <p className="mt-7 border-t border-line pt-5 text-center text-xs font-medium text-ink-muted">
                    By Batey Creativo Studio
                </p>
            </div>
        </div>
    );
};

export default LoginScreen;

