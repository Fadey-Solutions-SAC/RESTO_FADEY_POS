const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne } = require('./database');
const { getOrderItemsWithProductionArea } = require('./services/orderItemsProductionService');
const { normalizePaymentMethod } = require('./businessRules');
const {
  assertProductAvailableForOrder,
  parseRestaurantSchedule,
} = require('./services/productScheduleService');
const { computeKitchenReleaseAtForReservation, isKitchenReleaseDue } = require('./services/reservationKitchenHold');
const {
  findMergeableTableOrderTx,
  resolveExplicitMergeTargetTx,
  isOrderMergeableState,
  isWithinMergeWindowTx,
  isMergeBlockedByDispatchedStation,
  getOrderAreaItemsTx,
} = require('./services/tableOrderMergeService');
const { allRequiredStationsReady, isStationCompleteForStation } = require('./utils/kitchenStationReady');
const { collectOrderProductionAreaIds, isHotelLodgingItem } = require('./utils/productionArea');
const { tableNumbersMatch } = require('./utils/tableNumberMatch');
const { deductNonTransformedStockTx, addQuantityToWarehouseTx } = require('./warehouseStock');
const { newAddedLog } = require('./utils/orderLineAddedLog');
const {
  productWarehouseIdForCaja,
  cajaIdFromTable,
  cajaIdFromHotelOrder,
} = require('./cajaWarehouseLink');
const {
  resolveProductProductionAreaId,
  upsertOrderStationState,
} = require('./services/productionAreasService');

const { priceOrderLinesTx, recordPromotionUsagesTx } = require('./services/promotionService');

const STAFF_IN_HOUSE_ROLES = ['admin', 'cajero', 'mozo', 'cocina', 'bar', 'produccion', 'recepcionista'];

function promotionCustomerIdFromActor(actor, bodyCustomerId) {
  if (actor?.kind === 'customer' && actor.user) return String(actor.user.id || '');
  if (actor?.kind === 'public_customer') return String(actor.customerId || '');
  if (actor?.kind === 'staff') return String(bodyCustomerId || '').trim();
  return '';
}

function assertMozoTableCajaTx(tx, actor, tableId) {
  if (actor?.kind !== 'staff' || !actor.user) return;
  if (String(actor.user.role || '').toLowerCase() !== 'mozo') return;
  const tid = String(tableId || '').trim();
  if (!tid) return;
  const userRow = tx.queryOne('SELECT caja_station_id FROM users WHERE id = ?', [actor.user.id]);
  const mozoCaja = String(userRow?.caja_station_id || '').trim();
  if (!mozoCaja) {
    throw new Error('El mozo no tiene caja asignada. Configúrela en Usuarios.');
  }
  const table = tx.queryOne('SELECT caja_station_id, number FROM tables WHERE id = ?', [tid]);
  if (!table) return;
  const tableCaja = String(table.caja_station_id || '').trim();
  if (tableCaja && tableCaja !== mozoCaja) {
    throw new Error('Esta mesa pertenece a otra caja. Solo puede operar mesas de su caja asignada.');
  }
}

function reopenProductionStationsForNewLines(tx, orderId, lineIds) {
  if (!lineIds.length) return;
  const order = tx.queryOne('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return;

  const ph = lineIds.map(() => '?').join(',');
  const rows = tx.queryAll(
    `SELECT oi.id,
            COALESCE(NULLIF(TRIM(p.production_area), ''), 'cocina') AS production_area
     FROM order_items oi
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.id IN (${ph})`,
    lineIds
  );
  const areaIds = [...new Set(rows.map((r) => resolveProductProductionAreaId(r.production_area)))];

  const allAreaItems = getOrderAreaItemsTx(tx, orderId);
  const lineIdSet = new Set(lineIds.map(String));
  const previousItems = allAreaItems.filter((item) => !lineIdSet.has(String(item.id)));

  for (const areaId of areaIds) {
    const hadItems = previousItems.some((it) => {
      const a = resolveProductProductionAreaId(it.production_area);
      return a === areaId;
    });
    const wasComplete = isStationCompleteForStation(order, previousItems, areaId);
    if (wasComplete && hadItems) continue;

    // La estación debe pulsar PREPARAR: solo se conserva el inicio si ya estaba trabajando esta comanda.
    const preparingSql = (col) => (hadItems ? col : 'NULL');
    if (areaId === 'cocina') {
      tx.run(
        `UPDATE orders SET station_cocina_ready_at = NULL,
          station_cocina_preparing_at = ${preparingSql('station_cocina_preparing_at')},
          updated_at = datetime('now')
         WHERE id = ?`,
        [orderId]
      );
    } else if (areaId === 'bar') {
      tx.run(
        `UPDATE orders SET station_bar_ready_at = NULL,
          station_bar_preparing_at = ${preparingSql('station_bar_preparing_at')},
          updated_at = datetime('now')
         WHERE id = ?`,
        [orderId]
      );
    }
    upsertOrderStationState(
      orderId,
      areaId,
      hadItems ? { ready_at: null } : { preparing_at: null, ready_at: null },
      tx
    );
  }
}

function resolveDineInTableContextTx(tx, { tableId: tableIdRaw, tableNumber: tableNumberRaw } = {}) {
  const sentNumber = String(tableNumberRaw ?? '').trim();
  let tableId = String(tableIdRaw || '').trim();
  let row = null;
  if (tableId) {
    row = tx.queryOne('SELECT id, number, name FROM tables WHERE id = ?', [tableId]);
    if (!row) throw new Error('Mesa no encontrada');
  } else if (sentNumber) {
    row = tx.queryOne('SELECT id, number, name FROM tables WHERE TRIM(CAST(number AS TEXT)) = ? LIMIT 1', [
      sentNumber,
    ]);
    if (!row) throw new Error(`Mesa ${sentNumber} no encontrada`);
    tableId = String(row.id);
  } else {
    throw new Error('Mesa no especificada');
  }
  const canonicalNumber = String(row.number ?? '').trim();
  if (sentNumber && canonicalNumber && !tableNumbersMatch(sentNumber, canonicalNumber)) {
    throw new Error(
      `El número de mesa no coincide con la mesa seleccionada (enviado ${sentNumber}, actual ${canonicalNumber}). Cierre y vuelva a abrir el pedido.`,
    );
  }
  return {
    tableId: String(row.id),
    tableNumber: canonicalNumber,
    tableName: String(row.name || '').trim() || (canonicalNumber ? `Mesa ${canonicalNumber}` : ''),
  };
}

function getOrderWithItems(orderId) {
  const order = queryOne('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return null;
  order.items = getOrderItemsWithProductionArea(orderId);
  return order;
}

/**
 * @param {*} tx - objeto de transacción (queryOne, queryAll, run)
 * @param {string} orderId
 * @param {object} body - mismo cuerpo que POST /orders
 * @param {{ kind: 'customer' | 'staff' | 'public_qr' | 'public_customer', user?: object, customerId?: string }} actor
 */
/** Producto marcado «Agotado»: no se puede agregar a una cuenta. */
function assertProductNotSoldOut(product) {
  if (product && String(product.sold_out_at || '').trim()) {
    throw new Error(`${product.name} está agotado`);
  }
}

function buildComboOrderLine(tx, orderId, item) {
  const comboId = String(item.combo_id || '').trim();
  const combo = tx.queryOne('SELECT * FROM combos WHERE id = ? AND IFNULL(active, 1) = 1', [comboId]);
  if (!combo) throw new Error('Combo no encontrado o inactivo');
  const comboItems = tx.queryAll(
    `SELECT ci.*, p.name AS product_name, p.production_area, p.sold_out_at
     FROM combo_items ci
     LEFT JOIN products p ON p.id = ci.product_id
     WHERE ci.combo_id = ?`,
    [comboId],
  );
  if (!comboItems.length) throw new Error(`El combo "${combo.name}" no tiene productos configurados`);
  comboItems.forEach((ci) => assertProductNotSoldOut({ name: ci.product_name, sold_out_at: ci.sold_out_at }));
  const qty = Number(item.quantity || 0);
  if (qty <= 0) throw new Error(`Cantidad inválida para combo ${combo.name}`);
  const unitPrice = Number(combo.price || 0);
  const itemSubtotal = unitPrice * qty;
  const componentsLabel = comboItems
    .map((ci) => `${ci.product_name || 'Producto'} x${Number(ci.quantity || 1) * qty}`)
    .join(', ');
  const itemNote = String(item.notes || '').trim();
  const composedNotes = [`Incluye: ${componentsLabel}`, itemNote].filter(Boolean).join(' | ');
  return {
    line: {
      id: uuidv4(),
      order_id: orderId,
      product_id: comboItems[0]?.product_id || null,
      product_name: combo.name,
      variant_name: 'Combo',
      quantity: qty,
      unit_price: unitPrice,
      subtotal: itemSubtotal,
      notes: composedNotes,
      process_type: 'transformed',
      is_combo: true,
    },
    subtotal: itemSubtotal,
  };
}

function buildOrderLinesFromPayload(tx, orderId, items, { orderNow, restaurantSchedule, staffInHouseOrder, customerId = '' }) {
  let subtotalAdded = 0;
  const lines = items.map((item) => {
    if (String(item.combo_id || '').trim()) {
      const comboLine = buildComboOrderLine(tx, orderId, item);
      subtotalAdded += comboLine.subtotal;
      return comboLine.line;
    }

    const product = tx.queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
    if (!product) throw new Error(`Producto no encontrado: ${item.product_id}`);
    assertProductAvailableForOrder(product, orderNow, restaurantSchedule);
    assertProductNotSoldOut(product);
    const qty = Number(item.quantity || 0);
    if (qty <= 0) throw new Error(`Cantidad inválida para ${product.name}`);
    const productModifierId = String(product.modifier_id || '').trim();
    let modifierName = '';
    let modifierOption = '';
    if (productModifierId) {
      const modifier = tx.queryOne('SELECT * FROM modifiers WHERE id = ?', [productModifierId]);
      if (modifier) {
        const requestedModifierId = String(item.modifier_id || '').trim();
        const requestedOption = String(item.modifier_option || '').trim();
        const availableOptions = tx
          .queryAll('SELECT option_name FROM modifier_options WHERE modifier_id = ?', [productModifierId])
          .map((row) => String(row.option_name || '').trim())
          .filter(Boolean);
        const isRequired = Number(modifier.required || 0) === 1;

        if (requestedModifierId && requestedModifierId !== productModifierId) {
          throw new Error(`El producto ${product.name} tiene un modificador inválido`);
        }
        if (isRequired && !requestedOption) {
          throw new Error(`El producto ${product.name} requiere seleccionar ${modifier.name}`);
        }
        if (requestedOption) {
          if (availableOptions.length > 0 && !availableOptions.includes(requestedOption)) {
            throw new Error(`La opción "${requestedOption}" no es válida para ${modifier.name}`);
          }
          modifierName = String(modifier.name || '').trim();
          modifierOption = requestedOption;
        }
      }
    }
    const unitPrice = Number(product.price || 0) + Number(item.price_modifier || 0);
    const itemNote = String(item.notes || '').trim();
    if (Number(product.note_required || 0) === 1 && !itemNote) {
      throw new Error(`El producto ${product.name} requiere una nota obligatoria`);
    }
    const itemSubtotal = unitPrice * qty;
    subtotalAdded += itemSubtotal;
    const composedNotes = [itemNote, modifierName && modifierOption ? `${modifierName}: ${modifierOption}` : ''].filter(Boolean).join(' | ');
    return {
      id: uuidv4(),
      order_id: orderId,
      product_id: product.id,
      product_name: product.name,
      variant_name: item.variant_name || '',
      quantity: qty,
      unit_price: unitPrice,
      subtotal: itemSubtotal,
      notes: composedNotes,
      process_type: product.process_type,
      category_id: product.category_id || '',
    };
  });
  subtotalAdded = priceOrderLinesTx(tx, lines, { customerId });
  return { lines, subtotalAdded };
}

function promoColumnValues(item) {
  return [
    item.original_unit_price != null ? Number(item.original_unit_price) : Number(item.unit_price || 0),
    Number(item.promo_discount || 0),
    String(item.promotion_id || ''),
    String(item.promotion_label || ''),
  ];
}

function resolveStaffStockWarehouseId(tx, { actor, tableId, orderId, bodyCajaId, orderType }) {
  if (actor?.kind !== 'staff' || !actor.user) return '';
  let cajaId = cajaIdFromTable(tx, tableId);
  if (!cajaId) cajaId = cajaIdFromHotelOrder(tx, orderId);
  const role = String(actor.user.role || '').toLowerCase();
  const requested = String(bodyCajaId || '').trim();
  if (!cajaId && requested && role !== 'mozo') cajaId = requested;
  if (!cajaId) {
    const row = tx.queryOne('SELECT caja_station_id FROM users WHERE id = ?', [actor.user.id]);
    cajaId = String(row?.caja_station_id || '').trim();
  }
  if (!cajaId && orderType !== 'delivery') {
    const reg = tx.queryOne(
      `SELECT caja_station_id FROM cash_registers
       WHERE user_id = ? AND closed_at IS NULL
       ORDER BY datetime(opened_at) DESC LIMIT 1`,
      [actor.user.id],
    );
    cajaId = String(reg?.caja_station_id || '').trim();
  }
  if (!cajaId) return '';
  return productWarehouseIdForCaja(tx, cajaId);
}

function insertOrderLineRows(tx, orderItems, { highlightNew = false, highlightIdSet = null, stockWarehouseId = '' } = {}) {
  const newIds = [];
  orderItems.forEach((item) => {
    const usedWarehouse = item.process_type === 'non_transformed'
      ? (deductNonTransformedStockTx(tx, item.product_id, item.quantity, stockWarehouseId) || '')
      : '';
    const shouldHighlight =
      highlightNew || (highlightIdSet instanceof Set && highlightIdSet.has(String(item.id)));
    const highlightAt = shouldHighlight ? null : (item.kitchen_highlight_at || null);
    const promoValues = promoColumnValues(item);
    const addedLog = item.added_log !== undefined ? String(item.added_log || '') : newAddedLog(item.quantity);
    tx.run(
      `INSERT INTO order_items (
        id, order_id, product_id, product_name, variant_name, quantity, unit_price, subtotal, notes,
        original_unit_price, promo_discount, promotion_id, promotion_label,
        station_cocina_ready_at, station_bar_ready_at, added_log, kitchen_highlight_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${shouldHighlight ? "datetime('now')" : '?'})`,
      shouldHighlight
        ? [
          item.id, item.order_id, item.product_id, item.product_name, item.variant_name,
          item.quantity, item.unit_price, item.subtotal, item.notes, ...promoValues,
          item.station_cocina_ready_at || null, item.station_bar_ready_at || null, addedLog,
        ]
        : [
          item.id, item.order_id, item.product_id, item.product_name, item.variant_name,
          item.quantity, item.unit_price, item.subtotal, item.notes, ...promoValues,
          item.station_cocina_ready_at || null, item.station_bar_ready_at || null, addedLog, highlightAt,
        ],
    );
    if (usedWarehouse) {
      tx.run('UPDATE order_items SET stock_warehouse_id = ? WHERE id = ?', [usedWarehouse, item.id]);
    }
    newIds.push(item.id);
  });
  return newIds;
}

/**
 * Agrega productos a una comanda existente (misma mesa, ventana 40 min).
 * Si la comanda ya no admite fusión, createOrMergeTableOrderInTransaction crea una nueva.
 */
function normalizeTicketGuestName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function mergeTicketGuestNames(current, incoming) {
  const next = normalizeTicketGuestName(incoming);
  if (!next) return String(current || '').trim();
  const prev = String(current || '').trim();
  if (!prev) return next;
  const parts = prev.split(' · ').map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === next.toLowerCase())) return prev;
  return `${prev} · ${next}`.slice(0, 120);
}

function appendItemsToOrderInTransaction(tx, orderId, items, actor, { notes, ticketGuestName } = {}) {
  const order = tx.queryOne('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw new Error('Pedido no encontrado');
  if (order.type !== 'dine_in') throw new Error('Solo se pueden fusionar pedidos de mesa');
  if (!['pending', 'preparing', 'ready'].includes(String(order.status || ''))) {
    throw new Error('La comanda ya no admite productos adicionales');
  }
  if (String(order.payment_status || 'pending') !== 'pending') {
    throw new Error('No se pueden agregar productos a una comanda cobrada');
  }

  assertMozoTableCajaTx(tx, actor, order.table_id);

  const staffInHouseOrder =
    actor.kind === 'staff' &&
    actor.user &&
    actor.user.type !== 'customer' &&
    STAFF_IN_HOUSE_ROLES.includes(String(actor.user.role || ''));

  const restaurantRow = tx.queryOne('SELECT schedule FROM restaurants LIMIT 1');
  const restaurantSchedule = parseRestaurantSchedule(restaurantRow?.schedule);
  const orderNow = new Date();

  const { lines, subtotalAdded } = buildOrderLinesFromPayload(tx, orderId, items, {
    orderNow,
    restaurantSchedule,
    staffInHouseOrder,
    customerId: order.customer_id || '',
  });
  const existingArea = getOrderAreaItemsTx(tx, orderId);
  const stationStillOpen = collectOrderProductionAreaIds(existingArea).some(
    (aid) => !isStationCompleteForStation(order, existingArea, aid),
  );
  const newItemIds = insertOrderLineRows(tx, lines, {
    highlightNew: stationStillOpen || existingArea.length > 0,
    stockWarehouseId: resolveStaffStockWarehouseId(tx, {
      actor,
      tableId: order.table_id,
      orderId,
      orderType: order.type,
    }),
  });
  recordPromotionUsagesTx(tx, orderId, lines, actor, { customerId: order.customer_id || '' });

  const nextSubtotal = round2(Number(order.subtotal || 0) + subtotalAdded);
  const discountAmount = Number(order.discount || 0);
  const deliveryFee = Number(order.delivery_fee || 0);
  const nextTotal = Math.max(0, nextSubtotal - discountAmount + deliveryFee);
  const noteAppend = String(notes || '').trim();

  if (noteAppend) {
    tx.run(
      `UPDATE orders SET subtotal = ?, total = ?, kitchen_last_send_at = datetime('now'),
       notes = TRIM(COALESCE(notes, '') || CASE WHEN TRIM(COALESCE(notes, '')) = '' THEN '' ELSE ' | ' END || ?),
       updated_at = datetime('now') WHERE id = ?`,
      [nextSubtotal, nextTotal, noteAppend, orderId]
    );
  } else {
    tx.run(
      "UPDATE orders SET subtotal = ?, total = ?, kitchen_last_send_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      [nextSubtotal, nextTotal, orderId]
    );
  }

  const mergedGuest = mergeTicketGuestNames(order.ticket_guest_name, ticketGuestName);
  if (mergedGuest && mergedGuest !== String(order.ticket_guest_name || '').trim()) {
    tx.run('UPDATE orders SET ticket_guest_name = ? WHERE id = ?', [mergedGuest, orderId]);
  }

  reopenProductionStationsForNewLines(tx, orderId, newItemIds);

  if (newItemIds.length) {
    const refreshed = tx.queryOne('SELECT * FROM orders WHERE id = ?', [orderId]);
    const areaItems = getOrderAreaItemsTx(tx, orderId);
    if (
      String(refreshed?.status || '') === 'ready' &&
      !allRequiredStationsReady(refreshed, areaItems)
    ) {
      tx.run(
        "UPDATE orders SET status = 'preparing', preparing_at = COALESCE(preparing_at, datetime('now')), updated_at = datetime('now') WHERE id = ?",
        [orderId],
      );
    } else if (String(refreshed?.status || '') === 'pending' && newItemIds.length) {
      tx.run(
        "UPDATE orders SET status = 'preparing', preparing_at = COALESCE(preparing_at, datetime('now')), updated_at = datetime('now') WHERE id = ?",
        [orderId],
      );
    }
  }

  return { orderId, newItemIds, merged: true };
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function syncOrderTableIdTx(tx, orderId, tableId) {
  const tid = String(tableId || '').trim();
  if (!tid || !orderId) return;
  tx.run("UPDATE orders SET table_id = ? WHERE id = ? AND IFNULL(TRIM(table_id), '') = ''", [tid, orderId]);
}

/** Intenta fusionar; si la comanda ya no admite merge, devuelve null (el caller crea comanda nueva). */
function tryAppendToMergeableOrderTx(tx, targetOrder, body, actor, tableId) {
  if (!targetOrder?.id) return null;
  if (!isOrderMergeableState(targetOrder)) return null;
  if (!isWithinMergeWindowTx(tx, targetOrder)) return null;
  if (isMergeBlockedByDispatchedStation(tx, targetOrder, body?.items)) return null;
  try {
    syncOrderTableIdTx(tx, targetOrder.id, tableId);
    return appendItemsToOrderInTransaction(tx, targetOrder.id, body.items, actor, {
      notes: body.notes,
      ticketGuestName: body.ticket_guest_name,
    });
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
    if (
      msg.includes('comanda') ||
      msg.includes('cobrada') ||
      msg.includes('admite productos') ||
      msg.includes('fusionar')
    ) {
      return null;
    }
    throw err;
  }
}

function createOrMergeTableOrderInTransaction(tx, orderId, body, actor) {
  const orderType = ['dine_in', 'delivery', 'pickup'].includes(body.type) ? body.type : 'dine_in';
  let tableNumber = String(body.table_number || '').trim();
  let tableId = String(body.table_id || '').trim();
  const targetOrderId = String(body.target_order_id || '').trim();
  const forceNew = Boolean(body?.offline_force_new);
  if (orderType === 'dine_in' && (tableId || tableNumber) && !body.hold_kitchen_for_reservation) {
    const resolved = resolveDineInTableContextTx(tx, { tableId, tableNumber });
    tableId = resolved.tableId;
    tableNumber = resolved.tableNumber;
    assertMozoTableCajaTx(tx, actor, tableId);
    body = {
      ...body,
      table_id: tableId,
      table_number: tableNumber,
      customer_name: String(body.customer_name || '').trim() || resolved.tableName,
    };
    if (!forceNew) {
      if (targetOrderId) {
        const explicit = resolveExplicitMergeTargetTx(tx, targetOrderId, {
          tableId,
          tableNumberRaw: tableNumber,
          incomingItems: body.items,
        });
        const merged = tryAppendToMergeableOrderTx(tx, explicit, body, actor, tableId);
        if (merged) return merged;
      }
      const existing = findMergeableTableOrderTx(tx, tableNumber, { tableId, incomingItems: body.items });
      const merged = tryAppendToMergeableOrderTx(tx, existing, body, actor, tableId);
      if (merged) return merged;
    }
  }
  const created = createOrderInTransaction(tx, orderId, body, actor);
  tx.run(
    "UPDATE orders SET kitchen_last_send_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    [created.orderId]
  );
  return { ...created, merged: false, newItemIds: [] };
}

function createOrderInTransaction(tx, orderId, body, actor) {
  const {
    items,
    type,
    table_number,
    table_id: tableIdBody,
    delivery_address,
    notes,
    payment_method,
    delivery_payment_modality,
    customer_name,
    ticket_guest_name,
    discount,
    customer_id,
    hold_kitchen_for_reservation,
    reservation_date,
    reservation_time,
  } = body;

  const orderType = ['dine_in', 'delivery', 'pickup'].includes(type) ? type : 'dine_in';

  const restaurant = tx.queryOne('SELECT * FROM restaurants LIMIT 1');
  if (orderType === 'delivery' && Number(restaurant?.delivery_enabled) !== 1) {
    throw new Error('Delivery no está habilitado en este restaurante');
  }

  const staffInHouseOrder =
    actor.kind === 'staff' &&
    (orderType === 'dine_in' || orderType === 'pickup') &&
    actor.user &&
    actor.user.type !== 'customer' &&
    STAFF_IN_HOUSE_ROLES.includes(String(actor.user.role || ''));

  const restaurantSchedule = parseRestaurantSchedule(restaurant?.schedule);
  const orderNow = new Date();
  let seq = tx.queryOne('SELECT current_number FROM order_sequence WHERE id = 1');
  if (!seq) {
    tx.run('INSERT INTO order_sequence (id, current_number) VALUES (1, 0)');
    seq = { current_number: 0 };
  }
  const orderNumber = Number(seq.current_number || 0) + 1;
  tx.run('UPDATE order_sequence SET current_number = ? WHERE id = 1', [orderNumber]);

  if (orderType === 'dine_in') {
    const tid = String(tableIdBody || '').trim();
    if (tid) assertMozoTableCajaTx(tx, actor, tid);
  }

  let subtotal = 0;
  const orderItems = items.map((item) => {
    if (String(item.combo_id || '').trim()) {
      const comboLine = buildComboOrderLine(tx, orderId, item);
      subtotal += comboLine.subtotal;
      return comboLine.line;
    }

    const product = tx.queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
    if (!product) throw new Error(`Producto no encontrado: ${item.product_id}`);
    assertProductAvailableForOrder(product, orderNow, restaurantSchedule);
    assertProductNotSoldOut(product);
    const qty = Number(item.quantity || 0);
    if (qty <= 0) throw new Error(`Cantidad inválida para ${product.name}`);
    const productModifierId = String(product.modifier_id || '').trim();
    let modifierName = '';
    let modifierOption = '';
    if (productModifierId) {
      const modifier = tx.queryOne('SELECT * FROM modifiers WHERE id = ?', [productModifierId]);
      if (modifier) {
        const requestedModifierId = String(item.modifier_id || '').trim();
        const requestedOption = String(item.modifier_option || '').trim();
        const availableOptions = tx
          .queryAll('SELECT option_name FROM modifier_options WHERE modifier_id = ?', [productModifierId])
          .map((row) => String(row.option_name || '').trim())
          .filter(Boolean);
        const isRequired = Number(modifier.required || 0) === 1;

        if (requestedModifierId && requestedModifierId !== productModifierId) {
          throw new Error(`El producto ${product.name} tiene un modificador inválido`);
        }
        if (isRequired && !requestedOption) {
          throw new Error(`El producto ${product.name} requiere seleccionar ${modifier.name}`);
        }
        if (requestedOption) {
          if (availableOptions.length > 0 && !availableOptions.includes(requestedOption)) {
            throw new Error(`La opción "${requestedOption}" no es válida para ${modifier.name}`);
          }
          modifierName = String(modifier.name || '').trim();
          modifierOption = requestedOption;
        }
      }
    }
    const unitPrice = Number(product.price || 0) + Number(item.price_modifier || 0);
    const itemNote = String(item.notes || '').trim();
    if (Number(product.note_required || 0) === 1 && !itemNote) {
      throw new Error(`El producto ${product.name} requiere una nota obligatoria`);
    }
    const itemSubtotal = unitPrice * qty;
    subtotal += itemSubtotal;
    const composedNotes = [itemNote, modifierName && modifierOption ? `${modifierName}: ${modifierOption}` : ''].filter(Boolean).join(' | ');
    const clientLineId = String(item.id || item.order_item_id || '').trim();
    return {
      id: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientLineId)
        ? clientLineId
        : uuidv4(),
      order_id: orderId,
      product_id: product.id,
      product_name: product.name,
      variant_name: item.variant_name || '',
      quantity: qty,
      unit_price: unitPrice,
      subtotal: itemSubtotal,
      notes: composedNotes,
      process_type: product.process_type,
      category_id: product.category_id || '',
    };
  });
  const promoCustomerId = promotionCustomerIdFromActor(actor, customer_id);
  subtotal = priceOrderLinesTx(tx, orderItems, { customerId: promoCustomerId });

  const tax = 0;
  const discountAmount = Math.max(0, Number(discount || 0));
  const deliveryFee = orderType === 'delivery' ? Number(restaurant?.delivery_fee || 0) : 0;
  const total = Math.max(0, subtotal - discountAmount + deliveryFee);

  let customerId = null;
  if (actor.kind === 'customer' && actor.user) {
    customerId = actor.user.id;
  } else if (actor.kind === 'staff') {
    customerId = String(customer_id || '').trim() || null;
  } else if (actor.kind === 'public_customer' && actor.customerId) {
    customerId = String(actor.customerId).trim() || null;
  }
  if (customerId) {
    const customer = tx.queryOne('SELECT id, name FROM customers WHERE id = ?', [customerId]);
    if (!customer) throw new Error('Cliente no encontrado para el pedido');
  }
  const customerFromDb = customerId ? tx.queryOne('SELECT id, name FROM customers WHERE id = ?', [customerId]) : null;

  let custName = '';
  if (actor.kind === 'customer' && actor.user) {
    custName = actor.user.name || '';
  } else if (actor.kind === 'staff') {
    custName = customerFromDb?.name || customer_name || '';
  } else if (actor.kind === 'public_qr') {
    custName = String(customer_name || '').trim() || `Mesa ${String(table_number || '').trim()}`;
  } else if (actor.kind === 'public_customer') {
    custName = customerFromDb?.name || String(customer_name || '').trim() || 'Cliente';
  }

  const saleDocumentNumber = `001-${String(orderNumber).padStart(8, '0')}`;
  const requestedPaymentMethod = String(payment_method || '').trim().toLowerCase();
  const paymentMethod = normalizePaymentMethod(requestedPaymentMethod || 'efectivo', { allowOnline: true, fallback: 'efectivo' });

  let deliveryModality = '';
  if (orderType === 'delivery') {
    const rawMod = String(delivery_payment_modality ?? '').trim().toLowerCase().replace(/-/g, '_');
    deliveryModality = rawMod === 'anticipado' ? 'anticipado' : 'contra_entrega';
  }

  let createdByUserId = '';
  let createdByUserName = '';
  if (actor.kind === 'customer' && actor.user) {
    createdByUserId = actor.user.id || '';
    createdByUserName = actor.user.full_name || actor.user.username || actor.user.name || '';
  } else if (actor.kind === 'staff' && actor.user) {
    createdByUserId = actor.user.id || '';
    createdByUserName = actor.user.full_name || actor.user.username || '';
  } else if (actor.kind === 'public_qr') {
    createdByUserId = '';
    createdByUserName = 'Auto-pedido (QR)';
  } else if (actor.kind === 'public_customer') {
    createdByUserId = '';
    createdByUserName = 'Auto-pedido (cliente)';
  }

  let kitchenReleaseAt = null;
  if (hold_kitchen_for_reservation && reservation_date && reservation_time) {
    kitchenReleaseAt = computeKitchenReleaseAtForReservation(reservation_date, reservation_time);
    // Si faltan ≤30 min (o ya pasó el T−30), enviar a cocina de inmediato.
    if (kitchenReleaseAt && isKitchenReleaseDue(kitchenReleaseAt)) {
      kitchenReleaseAt = null;
    }
  }

  let tableId = String(tableIdBody || '').trim();
  if (!tableId && table_number) {
    const trow = tx.queryOne('SELECT id FROM tables WHERE TRIM(CAST(number AS TEXT)) = ? LIMIT 1', [
      String(table_number).trim(),
    ]);
    tableId = String(trow?.id || '').trim();
  }

  tx.run(
    `INSERT INTO orders (
      id, order_number, customer_id, customer_name, restaurant_id, type, subtotal, tax, discount, delivery_fee, total,
      payment_method, table_number, table_id, delivery_address, delivery_payment_modality, notes, ticket_guest_name, sale_document_type, sale_document_number, created_by_user_id, created_by_user_name, kitchen_release_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      orderId,
      orderNumber,
      customerId,
      custName,
      restaurant?.id,
      orderType,
      subtotal,
      tax,
      discountAmount,
      deliveryFee,
      total,
      paymentMethod,
      table_number || '',
      tableId,
      delivery_address || '',
      deliveryModality,
      notes || '',
      normalizeTicketGuestName(ticket_guest_name),
      'nota_venta',
      saleDocumentNumber,
      createdByUserId,
      createdByUserName,
      kitchenReleaseAt,
    ]
  );

  const stockWarehouseId = resolveStaffStockWarehouseId(tx, {
    actor,
    tableId,
    orderId,
    bodyCajaId: body.caja_station_id,
    orderType,
  });

  orderItems.forEach((item) => {
    const usedWarehouse = item.process_type === 'non_transformed'
      ? (deductNonTransformedStockTx(tx, item.product_id, item.quantity, stockWarehouseId) || '')
      : '';
    tx.run(
      `INSERT INTO order_items (id, order_id, product_id, product_name, variant_name, quantity, unit_price, subtotal, notes,
        original_unit_price, promo_discount, promotion_id, promotion_label, added_log)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id, item.order_id, item.product_id, item.product_name, item.variant_name, item.quantity, item.unit_price,
        item.subtotal, item.notes, ...promoColumnValues(item), newAddedLog(item.quantity),
      ]
    );
    if (usedWarehouse) {
      tx.run('UPDATE order_items SET stock_warehouse_id = ? WHERE id = ?', [usedWarehouse, item.id]);
    }
  });
  recordPromotionUsagesTx(tx, orderId, orderItems, actor, { customerId: customerId || '' });

  const newLineIds = orderItems.map((i) => i.id);
  reopenProductionStationsForNewLines(tx, orderId, newLineIds);

  return { orderId };
}

function restoreNonTransformedStockForOrderTx(tx, orderId) {
  const oldItems = tx.queryAll('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  for (const item of oldItems) {
    const product = tx.queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
    if (!product || product.process_type !== 'non_transformed') continue;
    const qtyBack = Number(item.quantity || 0);
    const scoped = String(item.stock_warehouse_id || '').trim();
    if (scoped && addQuantityToWarehouseTx(tx, product.id, scoped, qtyBack)) continue;
    const rows = tx.queryAll('SELECT * FROM inventory_warehouse_stocks WHERE product_id = ?', [product.id]);
    if (rows.length === 0) {
      tx.run('UPDATE products SET stock = stock + ?, updated_at = datetime(\'now\') WHERE id = ?', [qtyBack, product.id]);
      continue;
    }
    const preferredId = product.stock_warehouse_id || rows[0].warehouse_id;
    const target = rows.find((r) => r.warehouse_id === preferredId) || rows[0];
    const current = Number(target.quantity || 0);
    tx.run(
      'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
      [current + qtyBack, target.id]
    );
    const newSum = tx.queryOne(
      'SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_warehouse_stocks WHERE product_id = ?',
      [product.id]
    );
    tx.run('UPDATE products SET stock = ?, updated_at = datetime(\'now\') WHERE id = ?', [Number(newSum?.total || 0), product.id]);
  }
}

/**
 * Sustituye ítems de un pedido existente (caja/mesas). Devuelve stock anterior, recalcula totales.
 */
function replaceOrderLinesInTransaction(tx, orderId, items, actor) {
  const order = tx.queryOne('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw new Error('Pedido no encontrado');
  if (!['pending', 'preparing', 'ready'].includes(String(order.status || ''))) {
    const err = new Error('Solo se pueden modificar pedidos pendientes, en preparación o listos (sin cobrar)');
    err.code = 'ORDER_NOT_EDITABLE';
    throw err;
  }
  if (String(order.payment_status || 'pending') !== 'pending') {
    const err = new Error('No se puede modificar un pedido ya cobrado');
    err.code = 'ORDER_NOT_EDITABLE';
    throw err;
  }

  const { computeAddedLineIds, attachExistingLineIdentity } = require('./utils/orderLineRemoval');
  const existingItems = tx.queryAll('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  const lodgingKept = existingItems.filter((row) => isHotelLodgingItem(row));
  const productItems = (items || []).filter((item) => !isHotelLodgingItem(item));

  const restaurantRow = tx.queryOne('SELECT schedule FROM restaurants LIMIT 1');
  const restaurantSchedule = parseRestaurantSchedule(restaurantRow?.schedule);
  const orderNow = new Date();

  assertMozoTableCajaTx(tx, actor, order.table_id);

  let subtotal = 0;
  const orderItems = productItems.map((item) => {
    if (String(item.combo_id || '').trim()) {
      const comboLine = buildComboOrderLine(tx, orderId, item);
      subtotal += comboLine.subtotal;
      return comboLine.line;
    }

    const product = tx.queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
    if (!product) throw new Error(`Producto no encontrado: ${item.product_id}`);
    assertProductAvailableForOrder(product, orderNow, restaurantSchedule);
    const qty = Number(item.quantity || 0);
    if (qty <= 0) throw new Error(`Cantidad inválida para ${product.name}`);
    const productModifierId = String(product.modifier_id || '').trim();
    let modifierName = '';
    let modifierOption = '';
    if (productModifierId) {
      const modifier = tx.queryOne('SELECT * FROM modifiers WHERE id = ?', [productModifierId]);
      if (modifier) {
        const requestedModifierId = String(item.modifier_id || '').trim();
        const requestedOption = String(item.modifier_option || '').trim();
        const availableOptions = tx
          .queryAll('SELECT option_name FROM modifier_options WHERE modifier_id = ?', [productModifierId])
          .map((row) => String(row.option_name || '').trim())
          .filter(Boolean);
        const isRequired = Number(modifier.required || 0) === 1;

        if (requestedModifierId && requestedModifierId !== productModifierId) {
          throw new Error(`El producto ${product.name} tiene un modificador inválido`);
        }
        if (isRequired && !requestedOption) {
          throw new Error(`El producto ${product.name} requiere seleccionar ${modifier.name}`);
        }
        if (requestedOption) {
          if (availableOptions.length > 0 && !availableOptions.includes(requestedOption)) {
            throw new Error(`La opción "${requestedOption}" no es válida para ${modifier.name}`);
          }
          modifierName = String(modifier.name || '').trim();
          modifierOption = requestedOption;
        }
      }
    }
    const unitPrice = Number(product.price || 0) + Number(item.price_modifier || 0);
    const itemNote = String(item.notes || '').trim();
    if (Number(product.note_required || 0) === 1 && !itemNote) {
      throw new Error(`El producto ${product.name} requiere una nota obligatoria`);
    }
    const itemSubtotal = unitPrice * qty;
    subtotal += itemSubtotal;
    const composedNotes = [itemNote, modifierName && modifierOption ? `${modifierName}: ${modifierOption}` : ''].filter(Boolean).join(' | ');
    const clientLineId = String(item.id || item.order_item_id || '').trim();
    return {
      id: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientLineId)
        ? clientLineId
        : uuidv4(),
      order_id: orderId,
      product_id: product.id,
      product_name: product.name,
      variant_name: item.variant_name || '',
      quantity: qty,
      unit_price: unitPrice,
      subtotal: itemSubtotal,
      notes: composedNotes,
      process_type: product.process_type,
      category_id: product.category_id || '',
    };
  });

  const { addedLines } = attachExistingLineIdentity(existingItems, orderItems);
  {
    // Agotado: solo frena lo que se agrega o sube; lo ya pedido se queda.
    const grownIds = new Set(computeAddedLineIds(existingItems, orderItems).map(String));
    orderItems.forEach((line) => {
      if (!grownIds.has(String(line.id)) || !line.product_id) return;
      assertProductNotSoldOut(tx.queryOne('SELECT name, sold_out_at FROM products WHERE id = ?', [line.product_id]));
    });
  }
  if (
    addedLines.length
    && isMergeBlockedByDispatchedStation(
      tx,
      order,
      addedLines.map((line) => ({ product_id: line.product_id, quantity: line.quantity })),
    )
  ) {
    const newOrderId = uuidv4();
    const created = createOrderInTransaction(tx, newOrderId, {
      type: order.type,
      table_id: order.table_id,
      table_number: order.table_number,
      customer_name: order.customer_name,
      customer_id: order.customer_id,
      notes: order.notes,
      items: addedLines.map((line) => ({
        product_id: line.product_id,
        quantity: line.quantity,
        variant_name: line.variant_name,
        notes: line.notes,
      })),
    }, actor);
    tx.run(
      "UPDATE orders SET kitchen_last_send_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      [created.orderId],
    );
    const createdIds = tx.queryAll('SELECT id FROM order_items WHERE order_id = ?', [created.orderId])
      .map((row) => String(row.id));
    return {
      orderId: created.orderId,
      newItemIds: createdIds,
      splitFrom: orderId,
      merged: false,
    };
  }

  subtotal = priceOrderLinesTx(tx, orderItems, {
    customerId: order.customer_id || '',
    preserveLines: new Map(existingItems.map((row) => [String(row.id), row])),
  });
  const lodgingSubtotal = lodgingKept.reduce((sum, row) => sum + Number(row.subtotal || 0), 0);
  subtotal += lodgingSubtotal;
  if (!orderItems.length && !lodgingKept.length) {
    throw new Error('El pedido debe tener al menos un producto');
  }

  restoreNonTransformedStockForOrderTx(tx, orderId);
  tx.run('DELETE FROM order_items WHERE order_id = ?', [orderId]);

  const discountAmount = Math.max(0, Number(order.discount || 0));
  const deliveryFee = Number(order.delivery_fee || 0);
  const total = Math.max(0, subtotal - discountAmount + deliveryFee);

  const newItemIds = computeAddedLineIds(existingItems, orderItems);
  // Verde solo si se agregan líneas a una comanda que ya tenía otras. Una comanda nueva
  // (o el reemplazo completo tras un despacho) no hereda el resaltado.
  const highlightIdSet = new Set(
    newItemIds.length > 0 && newItemIds.length < orderItems.length ? newItemIds : [],
  );

  tx.run(
    'UPDATE orders SET subtotal = ?, tax = 0, total = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [subtotal, total, orderId],
  );

  if (newItemIds.length) {
    tx.run(
      "UPDATE orders SET kitchen_last_send_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      [orderId],
    );
    if (String(order.status || '') === 'ready') {
      tx.run(
        "UPDATE orders SET status = 'preparing', preparing_at = COALESCE(preparing_at, datetime('now')), updated_at = datetime('now') WHERE id = ?",
        [orderId],
      );
    }
  }

  insertOrderLineRows(tx, orderItems, {
    highlightIdSet,
    stockWarehouseId: resolveStaffStockWarehouseId(tx, {
      actor,
      tableId: order.table_id,
      orderId,
      orderType: order.type,
    }),
  });
  lodgingKept.forEach((row) => {
    tx.run(
      `INSERT INTO order_items (
        id, order_id, product_id, product_name, variant_name, quantity, unit_price, subtotal, notes,
        original_unit_price, promo_discount, promotion_id, promotion_label
      ) VALUES (?, ?, '', ?, 'hospedaje', ?, ?, ?, 'hotel_lodging', ?, 0, '', '')`,
      [
        row.id,
        orderId,
        row.product_name,
        row.quantity,
        row.unit_price,
        row.subtotal,
        row.original_unit_price != null ? row.original_unit_price : row.unit_price,
      ],
    );
  });
  recordPromotionUsagesTx(tx, orderId, orderItems, actor, { customerId: order.customer_id || '', syncOrder: true });
  if (newItemIds.length) {
    reopenProductionStationsForNewLines(tx, orderId, newItemIds);
  }

  return { orderId, newItemIds };
}

function actorFromRequest(req) {
  if (req.user?.type === 'customer') return { kind: 'customer', user: req.user };
  return { kind: 'staff', user: req.user };
}

module.exports = {
  getOrderWithItems,
  createOrderInTransaction,
  createOrMergeTableOrderInTransaction,
  appendItemsToOrderInTransaction,
  replaceOrderLinesInTransaction,
  actorFromRequest,
};
