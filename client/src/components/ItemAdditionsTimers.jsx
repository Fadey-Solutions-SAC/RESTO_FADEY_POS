import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { MdBlock, MdCheckCircle } from 'react-icons/md';
import { formatTime, parseApiDate } from '../utils/api';
import useSoldOutProducts, { setProductSoldOut } from '../hooks/useSoldOutProducts';
import { billLineKey } from '../utils/mesaOrderLines';

/** Altas guardadas en `order_items.added_log` (JSON `[{ at, qty }]`). */
function parseAddedLog(raw) {
  if (!raw) return [];
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((e) => ({ at: String(e?.at || ''), qty: Math.max(0, Math.floor(Number(e?.qty) || 0)) }))
      .filter((e) => e.at && e.qty > 0);
  } catch {
    return [];
  }
}

/** Listo de la línea: marca por producto (cocina) o, si no hay, la de la estación en la comanda. */
function lineReadyAt(item, order, station) {
  const area = String(station || item?.production_area || 'cocina').toLowerCase();
  if (area === 'bar') return item?.station_bar_ready_at || order?.station_bar_ready_at || null;
  if (area === 'cocina') return item?.station_cocina_ready_at || order?.station_cocina_ready_at || null;
  return null;
}

/**
 * Altas de una línea con su hora. Si la línea es anterior a que existiera el registro,
 * lo que falta se muestra con la hora de la comanda, marcado como aproximado.
 */
export function buildLineAdditions(item, order, { station } = {}) {
  const qty = Math.max(0, Math.floor(Number(item?.quantity) || 0));
  const entries = parseAddedLog(item?.added_log);
  const logged = entries.reduce((s, e) => s + e.qty, 0);
  const readyAt = lineReadyAt(item, order, station);
  const out = [];
  if (qty > logged && order?.created_at) {
    out.push({ at: order.created_at, qty: qty - logged, approx: true });
  }
  out.push(...entries);
  return out.map((e) => {
    const atD = parseApiDate(e.at);
    const readyD = parseApiDate(readyAt);
    const ready = readyD && atD && readyD.getTime() >= atD.getTime() ? readyAt : null;
    return {
      ...e,
      readyAt: ready,
      orderNumber: order?.order_number ?? null,
      productId: String(item?.product_id || ''),
      productName: String(item?.product_name || ''),
    };
  }).sort((a, b) => (parseApiDate(a.at)?.getTime() || 0) - (parseApiDate(b.at)?.getTime() || 0));
}

/**
 * Altas de toda la cuenta agrupadas por la misma clave que la cuenta de la mesa.
 * `areaByProductId` completa la estación cuando el pedido no la trae (lista de mesas).
 */
export function additionsByBillKey(orders, mapItem, areaByProductId) {
  const m = new Map();
  for (const o of orders || []) {
    for (const raw of o.items || []) {
      let it = mapItem ? mapItem(raw) : raw;
      if (!it.production_area && areaByProductId?.get?.(it.product_id)) {
        it = { ...it, production_area: areaByProductId.get(it.product_id) };
      }
      const k = billLineKey(it);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(...buildLineAdditions(it, o));
    }
  }
  for (const list of m.values()) {
    list.sort((a, b) => (parseApiDate(a.at)?.getTime() || 0) - (parseApiDate(b.at)?.getTime() || 0));
  }
  return m;
}

/** Mapa producto → estación (cocina, bar u otra) desde la lista de productos. */
export function productionAreaMap(products) {
  const m = new Map();
  for (const p of products || []) {
    if (p?.id && p.production_area) m.set(p.id, String(p.production_area));
  }
  return m;
}

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Etiqueta «Agotado» junto al nombre del producto (comanda y cuenta). */
export function SoldOutBadge({ productId }) {
  const { isSoldOut } = useSoldOutProducts();
  if (!productId || !isSoldOut(productId)) return null;
  return (
    <span className="ml-1.5 inline-block rounded bg-red-600 px-1.5 py-0.5 align-middle text-[9px] font-bold uppercase text-white">
      Agotado
    </span>
  );
}

/** Botón «Marcar agotado» / «Quitar agotado» del producto de la fila. */
function SoldOutToggle({ productId, productName }) {
  const { isSoldOut } = useSoldOutProducts();
  const [busy, setBusy] = useState(false);
  if (!productId) return null;
  const on = isSoldOut(productId);
  const toggle = async (e) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await setProductSoldOut(productId, !on);
      toast.success(on ? `${productName || 'Producto'} disponible de nuevo` : `${productName || 'Producto'} marcado agotado`);
    } catch (err) {
      toast.error(err?.message || 'No se pudo cambiar el estado');
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="pt-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={toggle}
        onKeyDown={(e) => e.stopPropagation()}
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold disabled:opacity-50 ${
          on
            ? 'border-emerald-500 text-emerald-700 hover:bg-emerald-500/10'
            : 'border-red-500 text-red-600 hover:bg-red-500/10'
        }`}
      >
        {on ? <MdCheckCircle aria-hidden /> : <MdBlock aria-hidden />}
        {on ? 'Quitar agotado' : 'Marcar agotado'}
      </button>
    </li>
  );
}

/** Lista de altas con hora (Lima) y contador en vivo; se detiene cuando la línea está lista. */
export default function ItemAdditionsTimers({ entries = [], showOrderNumber = false, className = '' }) {
  const [now, setNow] = useState(() => Date.now());
  const hasRunning = entries.some((e) => !e.readyAt);
  useEffect(() => {
    if (!hasRunning) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunning]);

  if (!entries.length) return null;
  return (
    <ul className={`ml-1 space-y-0.5 border-l-2 border-[color:var(--ui-accent)] pl-2.5 text-xs ${className}`}>
      {entries.map((e, i) => {
        const atD = parseApiDate(e.at);
        const readyD = parseApiDate(e.readyAt);
        return (
          <li key={`${e.at}-${i}`} className="flex items-center justify-between gap-2 text-[var(--ui-muted)]">
            <span className="min-w-0">
              {e.qty} · alta {formatTime(e.at) || '—'}
              {e.approx ? ' (aprox.)' : ''}
              {showOrderNumber && e.orderNumber != null ? ` · #${e.orderNumber}` : ''}
            </span>
            {readyD && atD ? (
              <span className="shrink-0 font-semibold text-emerald-600">
                listo {formatTime(e.readyAt)} · {Math.max(0, Math.round((readyD - atD) / 60000))} min
              </span>
            ) : (
              <span className="shrink-0 font-mono tabular-nums text-[var(--ui-body-text)]">
                {atD ? formatElapsed(now - atD.getTime()) : '—'}
              </span>
            )}
          </li>
        );
      })}
      <SoldOutToggle productId={entries[0]?.productId} productName={entries[0]?.productName} />
    </ul>
  );
}
