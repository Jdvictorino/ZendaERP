const colors = require('tailwindcss/colors');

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
        brand: {
          50: '#f0eeff',
          100: '#e7e2ff',
          200: '#d3c9ff',
          300: '#b8a8fa',
          400: '#a18bed',
          500: '#6951cf',
          600: '#563ab6',
          700: '#462c99',
          800: '#39267a',
          900: '#30215f',
          950: '#21173e',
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
          900: '#1d1a2a',
          950: '#171421',
        },
        accent: {
          500: '#8b5cf6',
          600: '#7c3aed',
        }
      },
      boxShadow: {
        soft: '0 1px 2px rgb(33 23 62 / 0.06), 0 6px 18px -12px rgb(33 23 62 / 0.24)',
        card: '0 1px 2px rgb(33 23 62 / 0.05)'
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