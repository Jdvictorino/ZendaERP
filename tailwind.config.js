const colors = require('tailwindcss/colors');

const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const channels = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16)).join(' ');
const token = (name, fallback) => `rgb(var(--${name}${fallback ? `, ${channels(fallback)}` : ''}) / <alpha-value>)`;
const scale = (name, fallback) => Object.fromEntries(steps.map((step) => [step, token(`${name}-${step}`, fallback?.[step])]));

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        gray: scale('neutral', colors.gray),
        slate: scale('neutral', colors.slate),
        brand: {
          DEFAULT: token('brand-mark'),
          ...scale('brand'),
        },
        // Colores semánticos: usar estos en vez de green/emerald/amber/red directos
        success: colors.emerald,
        warning: colors.amber,
        danger: colors.red,
        // Superficies y tinta: cambian solas en modo oscuro (variables en index.css)
        surface: {
          DEFAULT: 'rgb(var(--surface) / <alpha-value>)',
          muted: 'rgb(var(--surface-muted) / <alpha-value>)',
        },
        line: 'rgb(var(--line) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--ink) / <alpha-value>)',
          soft: 'rgb(var(--ink-soft) / <alpha-value>)',
          muted: 'rgb(var(--ink-muted) / <alpha-value>)',
        },
        // Fondos oscuros de marca (Sidebar, Login)
        night: {
          900: token('night-900'),
          950: token('night-950'),
        },
        accent: {
          500: token('brand-400'),
          600: token('brand-600'),
        }
      },
      boxShadow: {
        soft: '0 1px 2px rgb(var(--night-950) / 0.06), 0 6px 18px -12px rgb(var(--night-950) / 0.24)',
        card: '0 1px 2px rgb(var(--night-950) / 0.05)'
      },
      borderRadius: {
        xl: '0.75rem',
        '2xl': '1rem',
        '3xl': '1.75rem'
      }
    },
  },
  plugins: [],
}