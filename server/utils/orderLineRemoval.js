const { parseAddedLog, serializeAddedLog, adjustAddedLog } = require('./orderLineAddedLog');

/** Clave de línea para detectar retiros completos (alineado con caja/mesas). */
function staffLineKey(item) {
  return [
    String(item.product_id || '').trim(),
    String(item.modifier_id || '').trim(),
    String(item.modifier_option || '').trim(),
    String(item.notes || '').trim(),
  ].join('\0');
}

/** Extrae nota de ítem y opción de modificador desde order_items.notes (mismo criterio que caja). */
function parseDbNotesForRemoval(notesStr, variantName) {
  const variant = String(variantName || '').trim().toLowerCase();
  const raw = String(notesStr || '').trim();
  if (!raw) return { itemNote: '', modifierOption: variant };
  const parts = raw.split(' | ').map((x) => x.trim()).filter(Boolean);
  if (parts.length === 1) {
    const m = parts[0].match(/^([^:]+):\s*(.+)$/);
    if (m) return { itemNote: '', modifierOption: m[2].trim().toLowerCase() };
    return { itemNote: parts[0], modifierOption: variant };
  }
  const itemNote = parts[0];
  const last = parts[parts.length - 1];
  const m = last.match(/^([^:]+):\s*(.+)$/);
  if (m) return { itemNote, modifierOption: m[2].trim().toLowerCase() };
  return { itemNote: raw, modifierOption: variant };
}

function dbOrderItemLineKey(row) {
  const parsed = parseDbNotesForRemoval(row.notes, row.variant_name);
  return staffLineKey({
    product_id: row.product_id,
    modifier_id: '',
    modifier_option: parsed.modifierOption,
    notes: parsed.itemNote,
  });
}

function payloadItemLineKey(item) {
  return staffLineKey(item);
}

function sumLineQuantities(rows, keyFn) {
  const m = new Map();
  for (const row of rows || []) {
    const k = keyFn(row);
    m.set(k, (m.get(k) || 0) + Math.max(0, Number(row.quantity || 0)));
  }
  return m;
}

function computeQuantityRemovals(beforeRows, afterPayloadItems) {
  const before = sumLineQuantities(beforeRows, dbOrderItemLineKey);
  const after = sumLineQuantities(afterPayloadItems, payloadItemLineKey);
  const metaByKey = new Map();
  for (const row of beforeRows || []) {
    const k = dbOrderItemLineKey(row);
    if (!metaByKey.has(k)) metaByKey.set(k, row);
  }
  const removed = [];
  for (const [key, beforeQty] of before) {
    const afterQty = after.get(key) || 0;
    if (beforeQty > afterQty) {
      const meta = metaByKey.get(key) || {};
      const qtyRemoved = beforeQty - afterQty;
      const unitPrice = Number(meta.unit_price || 0);
      removed.push({
        product_id: String(meta.product_id || '').trim(),
        product_name: String(meta.product_name || 'Producto').trim() || 'Producto',
        variant_name: String(meta.variant_name || '').trim(),
        quantity_removed: qtyRemoved,
        unit_price: unitPrice,
        line_total: Math.round(qtyRemoved * unitPrice * 100) / 100,
      });
    }
  }
  return removed;
}

function removalsFromOrderItemRows(orderItems) {
  const out = [];
  for (const row of orderItems || []) {
    const qty = Math.max(0, Number(row.quantity || 0));
    if (qty <= 0) continue;
    const unitPrice = Number(row.unit_price || 0);
    const subtotal = Number(row.subtotal || 0);
    out.push({
      product_id: String(row.product_id || '').trim(),
      product_name: String(row.product_name || 'Producto').trim() || 'Producto',
      variant_name: String(row.variant_name || '').trim(),
      quantity_removed: qty,
      unit_price: unitPrice,
      line_total: subtotal > 0 ? subtotal : Math.round(qty * unitPrice * 100) / 100,
    });
  }
  return out;
}

/** Verdadero si alguna línea pasó de cantidad > 0 a 0 (eliminar producto), no si solo bajó cantidad. */
function hasCompleteLineRemovals(beforeRows, afterRows, { beforeKeyFn, afterKeyFn } = {}) {
  const beforeFn = beforeKeyFn || staffLineKey;
  const afterFn = afterKeyFn || staffLineKey;
  const before = sumLineQuantities(beforeRows, beforeFn);
  const after = sumLineQuantities(afterRows, afterFn);
  for (const [key, qty] of before) {
    if (qty > 0 && (after.get(key) || 0) <= 0) return true;
  }
  return false;
}

function hasCompleteOrderItemRemovals(existingItems, payloadItems) {
  return hasCompleteLineRemovals(existingItems, payloadItems, {
    beforeKeyFn: dbOrderItemLineKey,
    afterKeyFn: payloadItemLineKey,
  });
}

function appendOrderRemovalNote(existingNotes, removalReason) {
  const text = String(removalReason || '').trim();
  if (!text) return String(existingNotes || '').trim();
  const stamp = text.toLowerCase().startsWith('productos retirados')
    ? text
    : `Productos retirados: ${text}`;
  const prev = String(existingNotes || '').trim();
  return prev ? `${prev} | ${stamp}` : stamp;
}

function orderLineStaffKeyFromDbRow(row) {
  const parsed = parseDbNotesForRemoval(row.notes, row.variant_name);
  return staffLineKey({
    product_id: row.product_id,
    modifier_id: '',
    modifier_option: parsed.modifierOption,
    notes: parsed.itemNote,
  });
}

function orderLineStaffKeyFromBuiltRow(row) {
  const parsed = parseDbNotesForRemoval(row.notes, row.variant_name);
  return staffLineKey({
    product_id: row.product_id,
    modifier_id: '',
    modifier_option: parsed.modifierOption,
    notes: parsed.itemNote,
  });
}

/** Reusa id y marcas LISTO de líneas que siguen en el pedido. */
function attachExistingLineIdentity(existingRows, builtLines) {
  const pool = (existingRows || []).map((row) => ({ row, taken: false }));
  const addedLines = [];
  const builtKeyCount = new Map();
  for (const line of builtLines || []) {
    const k = orderLineStaffKeyFromBuiltRow(line);
    builtKeyCount.set(k, (builtKeyCount.get(k) || 0) + 1);
  }
  for (const line of builtLines || []) {
    const explicitId = String(line.id || '').trim();
    let hit = null;
    if (explicitId) {
      hit = pool.find((p) => !p.taken && String(p.row.id) === explicitId) || null;
    }
    if (!hit) {
      const k = orderLineStaffKeyFromBuiltRow(line);
      hit = pool.find((p) => !p.taken && orderLineStaffKeyFromDbRow(p.row) === k) || null;
    }
    if (!hit) {
      addedLines.push(line);
      continue;
    }
    hit.taken = true;
    const oldQty = Math.max(0, Number(hit.row.quantity || 0));
    const newQty = Math.max(0, Number(line.quantity || 0));
    line.id = hit.row.id;
    if (newQty <= oldQty) {
      line.station_cocina_ready_at = hit.row.station_cocina_ready_at || null;
      line.station_bar_ready_at = hit.row.station_bar_ready_at || null;
      line.kitchen_highlight_at = hit.row.kitchen_highlight_at || null;
    } else {
      line.station_cocina_ready_at = null;
      line.station_bar_ready_at = null;
      line.kitchen_highlight_at = null;
    }
    // Altas: si Caja juntó en una fila varias líneas iguales, conservar la hora de cada una.
    let logQty = oldQty;
    const logs = [hit.row.added_log];
    const lineKey = orderLineStaffKeyFromBuiltRow(line);
    if (newQty > oldQty && builtKeyCount.get(lineKey) === 1) {
      for (const p of pool) {
        if (p.taken || orderLineStaffKeyFromDbRow(p.row) !== lineKey) continue;
        const q = Math.max(0, Number(p.row.quantity || 0));
        if (logQty + q > newQty) continue;
        p.taken = true;
        logQty += q;
        logs.push(p.row.added_log);
      }
    }
    const combined = serializeAddedLog(logs.flatMap((raw) => parseAddedLog(raw)));
    line.added_log = adjustAddedLog(combined, logQty, newQty);
  }
  return { addedLines };
}

/** Tras reemplazar líneas: ids de filas nuevas o con cantidad mayor (para highlight / impresión). */
function computeAddedLineIds(existingItems, builtOrderItems) {
  const remaining = new Map();
  for (const row of existingItems || []) {
    const k = orderLineStaffKeyFromDbRow(row);
    remaining.set(k, (remaining.get(k) || 0) + Math.max(0, Number(row.quantity || 0)));
  }
  const addedIds = [];
  for (const item of builtOrderItems || []) {
    const k = orderLineStaffKeyFromBuiltRow(item);
    const qty = Math.max(0, Number(item.quantity || 0));
    const prev = remaining.get(k) || 0;
    if (prev < qty) {
      addedIds.push(String(item.id));
      remaining.set(k, 0);
    } else {
      remaining.set(k, prev - qty);
    }
  }
  return addedIds;
}

module.exports = {
  staffLineKey,
  dbOrderItemLineKey,
  payloadItemLineKey,
  hasCompleteLineRemovals,
  hasCompleteOrderItemRemovals,
  appendOrderRemovalNote,
  computeAddedLineIds,
  computeQuantityRemovals,
  removalsFromOrderItemRows,
  orderLineStaffKeyFromDbRow,
  orderLineStaffKeyFromBuiltRow,
  attachExistingLineIdentity,
};
