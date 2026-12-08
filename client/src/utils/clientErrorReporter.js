import { getApiBase } from './api';

/**
 * Registro central de errores (Fase 4, punto 18): avisa al servidor los errores de pantalla.
 * Sin datos del formulario ni de la sesión: solo mensaje, pila y la ruta de la pantalla.
 */
const MAX_PER_PAGE = 15;
const sent = new Set();
let installed = false;

function shouldIgnore(message, stack) {
  const text = `${message}\n${stack}`;
  if (!message || message === 'Script error.') return true;
  if (/ResizeObserver loop/i.test(text)) return true;
  if (/(chrome|moz|safari)-extension:\/\//i.test(text)) return true;
  return false;
}

export function reportClientError(error, extra = {}) {
  try {
    const message = String(error?.message || error || '').slice(0, 500);
    const stack = String(error?.stack || extra.componentStack || '').slice(0, 4000);
    if (shouldIgnore(message, stack)) return;
    const key = message.slice(0, 200);
    if (sent.has(key) || sent.size >= MAX_PER_PAGE) return;
    sent.add(key);
    const route = typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.hash ? window.location.hash.split('?')[0] : ''}`
      : '';
    fetch(`${getApiBase()}/error-events/client`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, stack, route }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* nunca romper la pantalla por avisar un error */
  }
}

export function installClientErrorReporter() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (event) => {
    reportClientError(event?.error || event?.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event?.reason);
  });
}
