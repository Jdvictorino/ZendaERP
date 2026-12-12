import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ThemesTab from '../src/components/settings/ThemesTab.jsx';
import { customColorsFrom, customPaletteContrastIssue, PALETTES } from '../src/utils/palettes.js';
import { getPalette, initTheme, setPalette, setTheme } from '../src/utils/theme.js';

const html = document.documentElement;
const customKey = 'zenda-erp-custom-palette';

afterEach(() => {
  setPalette('ocean');
  setTheme('light');
  localStorage.clear();
});

describe('Temas del sistema', () => {
  it('ofrece las seis paletas nuevas y las aplica con sus propios colores', () => {
    render(<ThemesTab />);
    expect(screen.getAllByRole('radio')).toHaveLength(12);
    for (const name of ['Zafiro', 'Ámbar', 'Rubí', 'Lavanda', 'Petróleo', 'Grafito']) {
      expect(screen.getByRole('radio', { name })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('radio', { name: 'Zafiro' }));
    expect(html.style.getPropertyValue('--brand-600')).toBe('29 78 216');
    expect(initTheme()).toBe('light');
    expect(getPalette()).toBe('sapphire');
  });

  it('guarda, aplica y restaura los colores del tema personalizado', () => {
    const { unmount } = render(<ThemesTab />);
    fireEvent.click(screen.getByRole('radio', { name: 'Zafiro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agregar tema personalizado' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Color principal')).toHaveValue('#1d4ed8');
    fireEvent.input(dialog.getByLabelText('Color principal'), { target: { value: '#533291' } });
    fireEvent.input(dialog.getByLabelText('Color de acento'), { target: { value: '#dbbaff' } });
    const dark = within(dialog.getByRole('group', { name: 'Modo oscuro' }));
    fireEvent.input(dark.getByLabelText('Fondo de página'), { target: { value: '#1e182a' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar y aplicar' }));

    expect(screen.getByRole('radio', { name: 'Tema personalizado' })).toBeChecked();
    expect(html.style.getPropertyValue('--brand-600')).toBe('83 50 145');
    expect(html.style.getPropertyValue('--brand-400')).toBe('219 186 255');

    unmount();
    delete html.dataset.palette;
    initTheme();
    setTheme('dark');
    render(<ThemesTab />);
    expect(screen.getByRole('radio', { name: 'Tema personalizado' })).toBeChecked();
    expect(html.style.getPropertyValue('--dark-surface-muted')).toBe('30 24 42');

    fireEvent.click(screen.getByRole('button', { name: 'Editar tema personalizado' }));
    fireEvent.input(screen.getByLabelText('Color principal'), { target: { value: '#ffffff' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Oscurece el color principal');
    expect(screen.getByRole('button', { name: 'Guardar y aplicar' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(html.style.getPropertyValue('--brand-600')).toBe('83 50 145');
  });

  it('permite partir de cualquier paleta existente y recupera el tema predeterminado si se corrompe el guardado', () => {
    for (const palette of PALETTES) {
      expect(customPaletteContrastIssue(customColorsFrom(palette)), palette.name).toBe('');
    }
    localStorage.setItem('zenda-erp-palette', 'custom');
    localStorage.setItem(customKey, '{');
    initTheme();
    expect(getPalette()).toBe('ocean');
  });
});
