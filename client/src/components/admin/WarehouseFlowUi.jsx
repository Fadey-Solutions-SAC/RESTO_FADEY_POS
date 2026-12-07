/**
 * Piezas visuales compartidas de Requerimiento y Recepción (estilos `rf-wh-*` en index.css).
 */

const STEPS = [
  { id: 'requerimiento', title: 'Requerimiento', sub: 'Arma lo que vas a pedir' },
  { id: 'recepcion', title: 'Recepción', sub: 'Recibe y actualiza stock' },
  { id: 'proveedores', title: 'Pago al proveedor', sub: 'Saldos y pagos' },
];

/** Pasos del flujo de compra. `current` es el id de la vista abierta; `onGo(view)` cambia de vista. */
export function WarehouseFlowSteps({ current, onGo }) {
  const idx = STEPS.findIndex((s) => s.id === current);
  return (
    <nav className="rf-wh-steps" aria-label="Pasos de la compra">
      {STEPS.map((step, i) => {
        const state = i === idx ? 'active' : i < idx ? 'done' : '';
        return (
          <button
            key={step.id}
            type="button"
            className={`rf-wh-step ${state ? `rf-wh-step--${state}` : ''}`}
            aria-current={state === 'active' ? 'step' : undefined}
            onClick={() => onGo?.(step.id)}
          >
            <span className="rf-wh-step__num">{i + 1}</span>
            <span className="min-w-0">
              {step.title}
              <span className="rf-wh-step__sub">{step.sub}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Encabezado de tarjeta con ícono de color, título, subtítulo y acciones a la derecha. */
export function WarehouseCardHead({ icon: Icon, tone = 'blue', title, sub, children }) {
  return (
    <div className="rf-wh-head">
      {Icon ? (
        <span className={`rf-wh-icon rf-wh-icon--${tone}`} aria-hidden="true"><Icon /></span>
      ) : null}
      <div className="rf-wh-head__text">
        <h3 className="rf-wh-head__title rf-section-title">{title}</h3>
        {sub ? <p className="rf-wh-head__sub">{sub}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/** Etiqueta de tipo: insumo (verde agua) o producto (violeta). */
export function WarehouseTypeChip({ itemType, label }) {
  const isInsumo = itemType === 'insumo';
  return (
    <span className={`rf-wh-chip ${isInsumo ? 'rf-wh-chip--insumo' : 'rf-wh-chip--product'}`}>
      {label || (isInsumo ? 'Insumo' : 'Producto')}
    </span>
  );
}

/** Motivo del pedido: «Stock bajo», «Merma», «Stock bajo · Merma», «Agregado a mano»… */
export function WarehouseReasonChips({ reason }) {
  const text = String(reason || '').trim();
  if (!text) return <span className="rf-wh-chip rf-wh-chip--neutral">—</span>;
  const parts = text.split('·').map((p) => p.trim()).filter(Boolean);
  return (
    <span className="inline-flex flex-wrap gap-1">
      {parts.map((part) => {
        const low = part.toLowerCase();
        let tone = 'neutral';
        if (low.includes('stock')) tone = 'low';
        else if (low.includes('merma')) tone = 'merma';
        else if (low.includes('mano')) tone = 'manual';
        return <span key={part} className={`rf-wh-chip rf-wh-chip--${tone}`}>{part}</span>;
      })}
    </span>
  );
}

/**
 * Barra de stock: cuánto hay frente a lo que habrá al recibir el pedido.
 * Rojo si queda menos de un tercio, ámbar hasta dos tercios, verde por encima.
 */
export function WarehouseStockBar({ current, incoming }) {
  const have = Math.max(0, Number(current) || 0);
  const add = Math.max(0, Number(incoming) || 0);
  const target = have + add;
  const pct = target > 0 ? Math.min(100, Math.round((have / target) * 100)) : 100;
  const tone = pct < 34 ? 'low' : pct < 67 ? 'mid' : 'ok';
  return (
    <span className="rf-wh-bar" title={`${pct}% de lo que tendrás al recibir`}>
      <span className={`rf-wh-bar__fill rf-wh-bar__fill--${tone}`} style={{ width: `${Math.max(pct, 4)}%` }} />
    </span>
  );
}
