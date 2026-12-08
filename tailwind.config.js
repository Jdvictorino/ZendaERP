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
          50: '#f0f5eb',
          100: '#e4efdb',
          200: '#d5e8c7',
          300: '#b7d5a5',
          400: '#96bc84',
          500: '#4b825e',
          600: '#286344',
          700: '#235538',
          800: '#204530',
          900: '#1b382a',
          950: '#172b22',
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