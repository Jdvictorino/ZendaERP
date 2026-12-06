// El barbero trabaja desde el celular: en escritorio solo ve esta pantalla, sin menú.
import React from 'react';
import QRCode from 'react-qr-code';
import { webBase } from '../../utils/webBase.js';

export default function BarberDesktopNotice({ onLogout }) {
    const url = `${webBase()}/barbero`;
    return (
        <main className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 flex flex-col items-center justify-center gap-4 p-6 text-center">
            <h1 className="text-xl font-semibold">Usa tu celular: abre {url}</h1>
            <div className="rounded-xl bg-white p-4"><QRCode value={url} size={176} /></div>
            <p className="text-sm text-gray-600 dark:text-gray-400">Escanea el código con tu celular para marcar tu entrada y cobrar.</p>
            {onLogout && <button type="button" onClick={onLogout} className="min-h-[44px] rounded-lg border border-gray-300 dark:border-gray-600 px-4">Cerrar sesión</button>}
        </main>
    );
}
