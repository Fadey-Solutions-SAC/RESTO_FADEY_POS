import { lazy } from 'react';

const RELOAD_FLAG = 'rf_chunk_reload_at';

/**
 * React.lazy con un reintento: si el chunk ya no existe (deploy nuevo cambió el hash),
 * recarga la página una sola vez para traer el index.html nuevo.
 * Devuelve además `preload()` para bajar el chunk en segundo plano.
 */
export function lazyWithRetry(factory) {
  let pending = null;
  const load = () => {
    if (!pending) {
      pending = factory().then(
        (mod) => {
          try { sessionStorage.removeItem(RELOAD_FLAG); } catch { /* sin storage */ }
          return mod;
        },
        (err) => {
          pending = null;
          let last = 0;
          try { last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0); } catch { /* sin storage */ }
          const online = typeof navigator === 'undefined' || navigator.onLine !== false;
          if (online && Date.now() - last > 30000) {
            try { sessionStorage.setItem(RELOAD_FLAG, String(Date.now())); } catch { /* sin storage */ }
            window.location.reload();
            return new Promise(() => {});
          }
          throw err;
        }
      );
    }
    return pending;
  };
  const Component = lazy(load);
  Component.preload = () => load().catch(() => {});
  return Component;
}
