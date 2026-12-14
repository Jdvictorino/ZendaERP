import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import CustomerDisplayView from './views/CustomerDisplayView.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import './index.css'
import { initTheme } from './utils/theme.js'
import { installModalA11y } from './utils/modalA11y.js'
import { ScannerProvider } from './context/ScannerContext.jsx'
import { Toaster } from 'react-hot-toast'

// Inicializa el tema antes de renderizar la app
initTheme()
installModalA11y()

const screenToken = new URLSearchParams(window.location.hash.slice(1)).get('pantalla')
ReactDOM.createRoot(document.getElementById('root')).render(
  screenToken ? <CustomerDisplayView token={screenToken} /> : <React.StrictMode>
    <ErrorBoundary>
      <ScannerProvider>
        <Toaster
          position="top-center"
          toastOptions={{ className: '!bg-surface !text-ink !border !border-line !shadow-lg !rounded-xl !text-sm' }}
        />
        <App />
      </ScannerProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)

// Registrar Service Worker para PWA (solo en servidor HTTP/HTTPS, no en file://)
if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('SW registration failed:', err);
    });
  });
}