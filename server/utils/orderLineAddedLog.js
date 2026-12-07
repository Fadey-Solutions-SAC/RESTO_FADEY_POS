/**
 * Altas de una línea de pedido (`order_items.added_log`): JSON `[{ at, qty }]`, `at` en ISO UTC.
 * Cada vez que se agrega un producto (o se sube su cantidad) queda una entrada con su hora.
 */

function nowIso() {
  return new Date().toISOString();
}

function parseAddedLog(raw) {
  if (!raw) return [];
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((e) => ({ at: String(e?.at || ''), qty: Math.max(0, Math.floor(Number(e?.qty) || 0)) }))
      .filter((e) => e.at && e.qty > 0);
  } catch (_) {
    return [];
  }
}

function serializeAddedLog(entries) {
  const list = (entries || []).filter((e) => e && e.at && Number(e.qty) > 0);
  return list.length ? JSON.stringify(list) : '';
}

/** Línea nueva: una sola alta con la hora actual. */
function newAddedLog(qty) {
  return serializeAddedLog([{ at: nowIso(), qty: Math.max(1, Math.floor(Number(qty) || 1)) }]);
}

/**
 * Cambio de cantidad al modificar el pedido: si sube, agrega un alta con la hora actual;
 * si baja, quita primero las unidades más recientes.
 * Si la línea no tenía altas (filas anteriores a esta versión) se conserva vacía y se
 * agrega solo la subida, para no inventar la hora de lo que ya estaba.
 */
function adjustAddedLog(raw, oldQty, newQty) {
  const entries = parseAddedLog(raw);
  const prev = Math.max(0, Math.floor(Number(oldQty) || 0));
  const next = Math.max(0, Math.floor(Number(newQty) || 0));
  if (next > prev) {
    entries.push({ at: nowIso(), qty: next - prev });
    return serializeAddedLog(entries);
  }
  if (!entries.length) return '';
  let toRemove = entries.reduce((s, e) => s + e.qty, 0) - next;
  for (let i = entries.length - 1; i >= 0 && toRemove > 0; i -= 1) {
    const take = Math.min(entries[i].qty, toRemove);
    entries[i].qty -= take;
    toRemove -= take;
  }
  return serializeAddedLog(entries);
}

/** Divide las altas: las primeras `takeQty` unidades (más antiguas) y el resto. */
function splitAddedLog(raw, takeQty) {
  const entries = parseAddedLog(raw);
  if (!entries.length) return { taken: '', rest: '' };
  let left = Math.max(0, Math.floor(Number(takeQty) || 0));
  const taken = [];
  const rest = [];
  for (const e of entries) {
    const t = Math.min(e.qty, left);
    if (t > 0) taken.push({ at: e.at, qty: t });
    if (e.qty - t > 0) rest.push({ at: e.at, qty: e.qty - t });
    left -= t;
  }
  return { taken: serializeAddedLog(taken), rest: serializeAddedLog(rest) };
}

module.exports = { parseAddedLog, serializeAddedLog, newAddedLog, adjustAddedLog, splitAddedLog };
