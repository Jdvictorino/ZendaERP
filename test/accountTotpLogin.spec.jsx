import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import LoginScreen from '../src/components/LoginScreen.jsx';

it('pasa al segundo paso y permite volver a ingresar credenciales', async () => {
    const onLogin = vi.fn(async () => 'challenge-token');
    const onFactorLogin = vi.fn(async () => {});
    const onClearError = vi.fn();
    render(<LoginScreen onLogin={onLogin} onFactorLogin={onFactorLogin} onClearError={onClearError} />);

    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'empleado@example.invalid' } });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'frase de prueba' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar Sesión' }));
    const code = await screen.findByLabelText('Código del autenticador o de recuperación');
    expect(onLogin).toHaveBeenCalledWith('empleado@example.invalid', 'frase de prueba');
    expect(screen.queryByLabelText('Contraseña')).toBeNull();

    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verificar' }));
    await waitFor(() => expect(onFactorLogin).toHaveBeenCalledWith('challenge-token', '123456'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Volver al inicio de sesión' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Volver al inicio de sesión' }));
    expect(screen.getByLabelText('Contraseña')).toHaveValue('');
    expect(onClearError).toHaveBeenCalledOnce();
});
