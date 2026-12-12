import { buildCustomPalette, CUSTOM_PALETTE_ID, PALETTES, SURFACE_ROLES } from './palettes.js';

const PALETTE_KEY = 'zenda-erp-palette';
const CUSTOM_PALETTE_KEY = 'zenda-erp-custom-palette';
const BRAND_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

function rgbChannels(hex) {
  return hex.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16)).join(' ');
}

export function getPalette() {
  return document.documentElement.dataset.palette || PALETTES[0].id;
}

export function getCustomPalette() {
  try {
    return buildCustomPalette(JSON.parse(localStorage.getItem(CUSTOM_PALETTE_KEY)));
  } catch {
    return null;
  }
}

function applyPalette(id) {
  const requested = id === CUSTOM_PALETTE_ID ? getCustomPalette() : PALETTES.find((option) => option.id === id);
  const palette = requested ?? PALETTES[0];
  const { dataset, style } = document.documentElement;
  const write = (token, hex) => style.setProperty(`--${token}`, rgbChannels(hex));

  BRAND_STEPS.forEach((step, index) => {
    write(`brand-${step}`, palette.brand[index]);
    if (palette.neutral) {
      write(`neutral-${step}`, palette.neutral[index]);
    } else {
      style.removeProperty(`--neutral-${step}`);
    }
  });
  write('brand-mark', palette.mark ?? palette.brand[6]);
  write('night-900', palette.night[0]);
  write('night-950', palette.night[1]);
  SURFACE_ROLES.forEach(([token], index) => {
    write(`light-${token}`, palette.light[index]);
    write(`dark-${token}`, palette.dark[index]);
  });
  document.querySelector('meta[name="theme-color"][media*="light"]')?.setAttribute('content', palette.light[1]);
  document.querySelector('meta[name="theme-color"][media*="dark"]')?.setAttribute('content', palette.dark[1]);
  dataset.palette = palette.id;
  return palette.id;
}

function readSavedPalette() {
  try {
    return localStorage.getItem(PALETTE_KEY);
  } catch {
    return null;
  }
}

export function setPalette(id) {
  const selected = applyPalette(id);
  try {
    localStorage.setItem(PALETTE_KEY, selected);
  } catch (error) {
    console.error('Error guardando la paleta:', error);
  }
  return selected;
}

export function saveCustomPalette(colors) {
  const palette = buildCustomPalette(colors);
  if (!palette) throw new Error('La paleta contiene colores inválidos.');
  localStorage.setItem(CUSTOM_PALETTE_KEY, JSON.stringify(colors));
  setPalette(palette.id);
  return palette;
}

const THEME_KEY = 'zenda-erp-theme';

/**
 * Obtiene el tema actual del sistema
 */
export function getTheme() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

/**
 * Establece el tema y lo guarda en localStorage
 */
export function setTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch (error) {
    console.error('Error guardando tema en localStorage:', error);
  }
}

/**
 * Inicializa el tema desde localStorage o preferencias del sistema
 * Debe llamarse al inicio de la aplicación
 */
export function initTheme() {
  applyPalette(readSavedPalette());
  try {
    // 1. Intentar obtener tema guardado
    const savedTheme = localStorage.getItem(THEME_KEY);
    
    if (savedTheme === 'dark' || savedTheme === 'light') {
      setTheme(savedTheme);
      return savedTheme;
    }
    
    // 2. Si no hay tema guardado, usar preferencia del sistema
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const systemTheme = prefersDark ? 'dark' : 'light';
    setTheme(systemTheme);
    return systemTheme;
  } catch (error) {
    console.error('Error inicializando tema:', error);
    // Fallback a light theme
    setTheme('light');
    return 'light';
  }
}

/**
 * Alterna entre modo claro y oscuro
 * Retorna el nuevo tema ('dark' o 'light')
 */
export function toggleTheme() {
  const currentTheme = getTheme();
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  setTheme(newTheme);
  return newTheme;
}

/**
 * Escucha cambios en las preferencias del sistema
 * Solo aplica si el usuario no ha establecido una preferencia manual
 */
export function watchSystemTheme() {
  try {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    
    const handleChange = (e) => {
      // Solo aplicar si no hay preferencia manual guardada
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (!savedTheme) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    
    // Modern API
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    // Legacy API
    else if (mediaQuery.addListener) {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
  } catch (error) {
    console.error('Error configurando listener de tema del sistema:', error);
  }
  
  return () => {}; // No-op cleanup
}
