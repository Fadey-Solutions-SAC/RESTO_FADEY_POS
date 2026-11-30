import { useRef, useState } from 'react';

const SWIPE_DISMISS_PX = 72;
/** Movimiento mínimo antes de capturar el puntero; así un toque normal llega a los botones. */
const DRAG_START_PX = 8;
const EXIT_MS = 160;
const INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, label, [role="button"]';

/** Deslizar horizontalmente para quitar avisos y toasts. Sin fondo ni botón: el aviso se va directo. */
export default function SwipeToDismiss({ children, onDismiss, className = '', disabled = false }) {
  const startX = useRef(null);
  const captured = useRef(false);
  /** Último desplazamiento real (el estado puede no estar actualizado aún al soltar). */
  const lastDx = useRef(0);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const reset = () => {
    startX.current = null;
    captured.current = false;
    lastDx.current = 0;
    setDx(0);
    setDragging(false);
  };

  const onPointerDown = (e) => {
    if (disabled || leaving) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Un toque sobre «Quitar» u otro botón no inicia el deslizamiento: el clic debe llegar al botón.
    if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;
    startX.current = e.clientX;
    captured.current = false;
    lastDx.current = 0;
  };

  const onPointerMove = (e) => {
    if (startX.current == null || disabled) return;
    const delta = e.clientX - startX.current;
    if (!captured.current) {
      if (Math.abs(delta) < DRAG_START_PX) return;
      captured.current = true;
      setDragging(true);
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    }
    lastDx.current = delta;
    setDx(delta);
  };

  const onPointerUp = (e) => {
    if (startX.current == null) return;
    const delta = Number.isFinite(e?.clientX) ? e.clientX - startX.current : lastDx.current;
    // Cuenta como deslizamiento si hubo arrastre o si el dedo terminó lejos del inicio.
    const wasDragging = captured.current || Math.abs(delta) >= DRAG_START_PX;
    startX.current = null;
    captured.current = false;
    setDragging(false);
    if (!wasDragging) return;
    if (Math.abs(delta) < SWIPE_DISMISS_PX) {
      setDx(0);
      return;
    }
    // Sale de pantalla hacia el lado del gesto y se quita.
    const width = typeof window !== 'undefined' ? window.innerWidth : 600;
    setLeaving(true);
    setDx(delta > 0 ? width : -width);
    setTimeout(() => {
      onDismiss?.();
      setLeaving(false);
      setDx(0);
    }, EXIT_MS);
  };

  const opacity = Math.max(0, 1 - Math.abs(dx) / 260);

  return (
    <div className={className}>
      <div
        className="touch-pan-y select-none"
        style={{
          transform: `translateX(${dx}px)`,
          opacity,
          transition: dragging ? 'none' : `transform ${EXIT_MS}ms ease-out, opacity ${EXIT_MS}ms ease-out`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={reset}
      >
        {children}
      </div>
    </div>
  );
}
