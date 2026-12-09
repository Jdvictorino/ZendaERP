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
          50: '#effcf9',
          100: '#d8f5ef',
          200: '#b6ebdf',
          300: '#8edccc',
          400: '#59c4b2',
          500: '#128276',
          600: '#087a70',
          700: '#09685f',
          800: '#0b544e',
          900: '#103f3b',
          950: '#102e2b',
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
          900: '#23372c',
          950: '#14251f',
        },
        accent: {
          500: '#8b5cf6',
          600: '#7c3aed',
        }
      },
      boxShadow: {
        soft: '0 1px 2px rgb(25 40 32 / 0.06), 0 6px 18px -12px rgb(25 40 32 / 0.24)',
        card: '0 1px 2px rgb(25 40 32 / 0.05)'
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