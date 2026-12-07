const express = require('express');
const { schemaOnce } = require('../utils/schemaOnce');
const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne, runSql } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { emitInventoryUpdate, emitStaffDataUpdate, getSocketIo } = require('../socketBroadcast');
const {
  attachScheduleStatus,
  filterAvailableProducts,
  parseScheduleFieldsFromBody,
  validateScheduleConfig,
  normalizeProductScheduleColumns,
  parseRestaurantSchedule,
} = require('../services/productScheduleService');
const { normalizeCatalogDisplayName } = require('../utils/catalogNameFormat');
const { parseProductMinStock, parseProductMaxStock, validateMinMaxStock } = require('../utils/productStockThreshold');
const { resolveProductProductionAreaId } = require('../services/productionAreasService');
const { attachKardexInsumos, buildKardexPersistFromRequest } = require('../utils/productKardexInsumos');
const { productWarehouseIdForCaja } = require('../cajaWarehouseLink');
const router = express.Router();

/* Una vez por instancia de base: ver utils/schemaOnce.js. */
const ensureWarehouseInfrastructure = schemaOnce('products_warehouse', function ensureWarehouseInfrastructureNow() {
  runSql(`
    CREATE TABLE IF NOT EXISTS warehouse_locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_warehouse_stocks (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(product_id, warehouse_id)
    )
  `);
});

function ensureDefaultWarehouses() {
  ensureWarehouseInfrastructure();
  const principal = queryOne(
    "SELECT id FROM warehouse_locations WHERE LOWER(name) = LOWER('Almacen Principal') AND is_active = 1"
  );
  const insumos = queryOne(
    "SELECT id FROM warehouse_locations WHERE LOWER(name) = LOWER('Almacen de insumos') AND is_active = 1"
  );
  if (!principal) {
    runSql(
      'INSERT INTO warehouse_locations (id, name, description, is_active) VALUES (?, ?, ?, 1)',
      [uuidv4(), 'Almacen Principal', 'Almacén principal para movimiento interno']
    );
  }
  if (!insumos) {
    const cocinaLegacy = queryOne(
      "SELECT id FROM warehouse_locations WHERE LOWER(name) = LOWER('Almacen Cocina') AND is_active = 1"
    );
    if (cocinaLegacy?.id) {
      runSql(
        "UPDATE warehouse_locations SET name = 'Almacen de insumos', description = 'Almacén vinculado a Inventario y Kardex', is_active = 1 WHERE id = ?",
        [cocinaLegacy.id]
      );
    } else {
      runSql(
        'INSERT INTO warehouse_locations (id, name, description, is_active) VALUES (?, ?, ?, 1)',
        [uuidv4(), 'Almacen de insumos', 'Almacén vinculado a Inventario y Kardex']
      );
    }
  }
}

function resolveWarehouseId(preferredWarehouseId) {
  ensureDefaultWarehouses();
  if (preferredWarehouseId) {
    const preferred = queryOne(
      'SELECT id FROM warehouse_locations WHERE id = ? AND is_active = 1',
      [preferredWarehouseId]
    );
    if (preferred?.id) return preferred.id;
  }
  const principal = queryOne(
    'SELECT id FROM warehouse_locations WHERE LOWER(name) = LOWER(?) AND is_active = 1',
    ['Almacen Principal']
  );
  if (principal?.id) return principal.id;
  const fallback = queryOne('SELECT id FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
  return fallback?.id || '';
}

function assertProductCategory(categoryIdRaw) {
  const id = String(categoryIdRaw ?? '').trim();
  if (!id) return { ok: false, error: 'Debe seleccionar una categoría' };
  const row = queryOne('SELECT id FROM categories WHERE id = ?', [id]);
  if (!row) return { ok: false, error: 'La categoría no existe' };
  return { ok: true, id };
}

/** Precio de compra opcional: null = sin costo de inversión registrado. */
function parseOptionalPurchasePrice(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: 'Precio de compra inválido' };
  if (n === 0) return null;
  return n;
}

function upsertWarehouseStock(productId, warehouseId, quantity) {
  if (!warehouseId) return false;
  ensureWarehouseInfrastructure();
  const existing = queryOne(
    'SELECT id FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?',
    [productId, warehouseId]
  );
  if (existing) {
    runSql(
      'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
      [Math.max(0, Number(quantity || 0)), existing.id]
    );
    return true;
  }
  runSql(
    'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime(\'now\'))',
    [uuidv4(), productId, warehouseId, Math.max(0, Number(quantity || 0))]
  );
  return true;
}

/** Respuesta API: filas antiguas pueden tener process_type NULL → tratarlas como transformado en el cliente. */
function getRestaurantSchedule() {
  const restaurant = queryOne('SELECT schedule FROM restaurants LIMIT 1');
  return parseRestaurantSchedule(restaurant?.schedule);
}

function normalizeProductForClient(p, options = {}) {
  if (!p || typeof p !== 'object') return p;
  const pt = String(p.process_type ?? '').trim();
  if (!pt) p.process_type = 'transformed';
  normalizeProductScheduleColumns(p);
  if (options.attachSchedule !== false) {
    attachScheduleStatus(p, options.now || new Date(), options.restaurantSchedule ?? getRestaurantSchedule());
  }
  attachKardexInsumos(p);
  return p;
}

router.get('/', (req, res) => {
  const { category_id, active_only, search, available_now } = req.query;
  let query = 'SELECT p.*, c.name as category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE 1=1';
  const params = [];

  if (category_id) { query += ' AND p.category_id = ?'; params.push(category_id); }
  if (active_only === 'true') {
    query += ' AND p.is_active = 1';
    // Productos sin categoría quedan solo para gestión de almacén.
    query += " AND COALESCE(TRIM(p.category_id), '') <> ''";
  }
  if (search) { query += ' AND (p.name LIKE ? OR p.description LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  query += ' ORDER BY c.sort_order, p.name';

  const restaurantSchedule = getRestaurantSchedule();
  const now = new Date();
  let products = queryAll(query, params);
  const variants = queryAll('SELECT * FROM product_variants WHERE is_active = 1');
  const variantMap = {};
  variants.forEach(v => { if (!variantMap[v.product_id]) variantMap[v.product_id] = []; variantMap[v.product_id].push(v); });
  products.forEach((p) => {
    normalizeProductForClient(p, { now, restaurantSchedule });
    p.variants = variantMap[p.id] || [];
  });
  if (available_now === 'true') {
    products = filterAvailableProducts(products, now, restaurantSchedule);
  }
  const cajaStationId = String(req.query.caja_station_id || '').trim();
  if (cajaStationId) {
    const scopeId = productWarehouseIdForCaja({ queryAll, queryOne }, cajaStationId);
    if (scopeId) {
      const stockRows = queryAll(
        'SELECT product_id, quantity FROM inventory_warehouse_stocks WHERE warehouse_id = ?',
        [scopeId],
      );
      const qtyByProduct = new Map(stockRows.map((row) => [String(row.product_id), Number(row.quantity || 0)]));
      products.forEach((p) => {
        if (String(p.process_type || '') !== 'non_transformed') return;
        p.stock = qtyByProduct.has(String(p.id)) ? qtyByProduct.get(String(p.id)) : 0;
        p.stock_warehouse_scoped = true;
      });
    }
  }
  res.json(products);
});

/** Productos marcados «Agotado» (cocina, bar y caja los muestran en la comanda y la cuenta). */
router.get('/sold-out', authenticateToken, (req, res) => {
  const rows = queryAll(
    "SELECT id, name, sold_out_at, sold_out_by FROM products WHERE COALESCE(TRIM(sold_out_at), '') <> '' ORDER BY name",
  );
  res.json(rows);
});

/** Marca o quita «Agotado»: no se puede agregar a una cuenta y se avisa al personal. */
router.post(
  '/:id/sold-out',
  authenticateToken,
  requireRole('admin', 'cajero', 'mozo', 'cocina', 'bar', 'produccion', 'master_admin'),
  (req, res) => {
    const product = queryOne('SELECT id, name FROM products WHERE id = ?', [req.params.id]);
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    const soldOut = req.body?.sold_out !== false;
    const by = String(req.user?.full_name || req.user?.username || '').trim().slice(0, 80);
    const at = soldOut ? new Date().toISOString() : '';
    runSql(
      "UPDATE products SET sold_out_at = ?, sold_out_by = ?, updated_at = datetime('now') WHERE id = ?",
      [at, soldOut ? by : '', product.id],
    );
    const payload = {
      product_id: product.id,
      product_name: product.name,
      sold_out: soldOut,
      at: new Date().toISOString(),
      by,
      by_user_id: String(req.user?.id || ''),
    };
    const io = getSocketIo();
    if (io) {
      try { io.emit('product-sold-out', payload); } catch (_) { /* noop */ }
    }
    emitInventoryUpdate({ productId: product.id });
    emitStaffDataUpdate({ domain: 'catalog' });
    return res.json({ id: product.id, name: product.name, sold_out_at: at, sold_out_by: soldOut ? by : '' });
  },
);

router.get('/:id', (req, res) => {
  const product = queryOne('SELECT p.*, c.name as category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?', [req.params.id]);
  if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
  normalizeProductForClient(product);
  product.variants = queryAll('SELECT * FROM product_variants WHERE product_id = ? AND is_active = 1', [req.params.id]);
  res.json(product);
});

router.post('/', authenticateToken, requireRole('admin'), async (req, res) => {
  const {
    name,
    description,
    price,
    image,
    category_id,
    stock,
    variants,
    process_type,
    stock_warehouse_id,
    production_area,
    tax_type,
    modifier_id,
    note_required,
    hide_in_self_order,
    purchase_price,
    schedule_enabled,
    available_from,
    available_to,
    available_days,
    schedule_type,
    min_stock,
    max_stock,
  } = req.body;
  const productName = normalizeCatalogDisplayName(name);
  if (!productName || price === undefined) return res.status(400).json({ error: 'Nombre y precio son requeridos' });

  const restaurant = queryOne('SELECT id, schedule FROM restaurants LIMIT 1');
  const scheduleFields = parseScheduleFieldsFromBody({
    schedule_enabled,
    available_from,
    available_to,
    available_days,
    schedule_type,
  });
  const scheduleValidation = validateScheduleConfig(scheduleFields, restaurant?.schedule);
  if (!scheduleValidation.ok) {
    return res.status(400).json({ error: scheduleValidation.error });
  }

  const parsedPurchase = parseOptionalPurchasePrice(purchase_price);
  if (parsedPurchase && typeof parsedPurchase === 'object' && parsedPurchase.error) {
    return res.status(400).json({ error: parsedPurchase.error });
  }

  const catPost = assertProductCategory(category_id);
  if (!catPost.ok) return res.status(400).json({ error: catPost.error });

  const id = uuidv4();
  const safeProcessType = process_type === 'non_transformed' ? 'non_transformed' : 'transformed';
  const storedPurchase = safeProcessType === 'transformed' ? null : parsedPurchase;
  const safeStock = safeProcessType === 'transformed' ? 0 : Math.max(0, Number(stock || 0));
  const safeMinStock = safeProcessType === 'non_transformed' ? parseProductMinStock(min_stock) : 0;
  const safeMaxStock = safeProcessType === 'non_transformed' ? parseProductMaxStock(max_stock) : 0;
  const minMaxPost = validateMinMaxStock(safeMinStock, safeMaxStock);
  if (!minMaxPost.ok) return res.status(400).json({ error: minMaxPost.error });
  const safeWarehouseId = safeProcessType === 'transformed' ? '' : resolveWarehouseId(stock_warehouse_id);
  const safeProductionArea = resolveProductProductionAreaId(production_area);
  const safeTaxType = ['igv', 'exonerado', 'inafecto'].includes(String(tax_type || '').toLowerCase())
    ? String(tax_type).toLowerCase()
    : 'exonerado';
  const safeModifierId = String(modifier_id || '').trim();
  const safeNoteRequired = Number(note_required) === 1 ? 1 : 0;
  const safeHideInSelfOrder = Number(hide_in_self_order) === 1 ? 1 : 0;
  const kardexPersist = buildKardexPersistFromRequest(req.body, null, safeProcessType);
  runSql(
    `INSERT INTO products (
      id, name, description, price, image, category_id, restaurant_id, stock,
      process_type, stock_warehouse_id, production_area, tax_type, modifier_id, note_required,
      kardex_insumo_id, kardex_insumo_num, kardex_insumo_den, kardex_insumo_modo, kardex_insumo_gramos,
      kardex_insumos,
      purchase_price,
      schedule_enabled, available_from, available_to, available_days, schedule_type,
      catalog_listed_at, idle_sales_days, min_stock, max_stock, hide_in_self_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 0, ?, ?, ?)`,
    [
      id,
      productName,
      description || '',
      price,
      image || '',
      catPost.id,
      restaurant?.id,
      safeStock,
      safeProcessType,
      safeWarehouseId,
      safeProductionArea,
      safeTaxType,
      safeModifierId,
      safeNoteRequired,
      kardexPersist.kardex_insumo_id,
      kardexPersist.kardex_insumo_num,
      kardexPersist.kardex_insumo_den,
      kardexPersist.kardex_insumo_modo,
      kardexPersist.kardex_insumo_gramos,
      kardexPersist.kardex_insumos,
      storedPurchase,
      scheduleFields.schedule_enabled,
      scheduleFields.available_from,
      scheduleFields.available_to,
      scheduleFields.available_days,
      scheduleFields.schedule_type,
      safeMinStock,
      safeMaxStock,
      safeHideInSelfOrder,
    ]
  );
  if (safeProcessType === 'non_transformed') {
    upsertWarehouseStock(id, safeWarehouseId, safeStock);
  }

  if (variants && variants.length > 0) {
    variants.forEach(v => runSql('INSERT INTO product_variants (id, product_id, name, price_modifier) VALUES (?, ?, ?, ?)', [uuidv4(), id, v.name, v.price_modifier || 0]));
  }

  const product = queryOne('SELECT p.*, c.name as category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?', [id]);
  product.variants = queryAll('SELECT * FROM product_variants WHERE product_id = ?', [id]);
  normalizeProductForClient(product);

  const payload = {
    ...product,
    schedule_warnings: scheduleValidation.warnings || [],
  };
  if (safeProcessType === 'non_transformed') {
    emitInventoryUpdate({ productId: id });
  }
  emitStaffDataUpdate({ domain: 'catalog' });
  res.status(201).json(payload);
});

router.put('/:id', authenticateToken, requireRole('admin'), (req, res) => {
  const {
    name,
    description,
    price,
    image,
    category_id,
    stock,
    is_active,
    variants,
    process_type,
    stock_warehouse_id,
    production_area,
    tax_type,
    modifier_id,
    note_required,
    hide_in_self_order,
    purchase_price,
    schedule_enabled,
    available_from,
    available_to,
    available_days,
    schedule_type,
    min_stock,
    max_stock,
    image_source,
  } = req.body;
  const current = queryOne('SELECT * FROM products WHERE id = ?', [req.params.id]);
  if (!current) return res.status(404).json({ error: 'Producto no encontrado' });

  let scheduleWarnings = [];
  let scheduleUpdate = null;
  if (
    schedule_enabled !== undefined
    || available_from !== undefined
    || available_to !== undefined
    || available_days !== undefined
    || schedule_type !== undefined
  ) {
    const mergedScheduleBody = {
      schedule_enabled: schedule_enabled !== undefined ? schedule_enabled : current.schedule_enabled,
      available_from: available_from !== undefined ? available_from : current.available_from,
      available_to: available_to !== undefined ? available_to : current.available_to,
      available_days: available_days !== undefined ? available_days : current.available_days,
      schedule_type: schedule_type !== undefined ? schedule_type : current.schedule_type,
    };
    scheduleUpdate = parseScheduleFieldsFromBody(mergedScheduleBody);
    const restaurantRow = queryOne('SELECT schedule FROM restaurants LIMIT 1');
    const scheduleValidation = validateScheduleConfig(scheduleUpdate, restaurantRow?.schedule);
    if (!scheduleValidation.ok) {
      return res.status(400).json({ error: scheduleValidation.error });
    }
    scheduleWarnings = scheduleValidation.warnings || [];
  }

  let safePurchasePrice = undefined;
  if (purchase_price !== undefined) {
    const parsed = parseOptionalPurchasePrice(purchase_price);
    if (parsed && typeof parsed === 'object' && parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    safePurchasePrice = parsed;
  }
  const safeProcessType = process_type === 'non_transformed' ? 'non_transformed' : (process_type === 'transformed' ? 'transformed' : null);
  const finalProcessType = safeProcessType || current.process_type || 'transformed';
  if (finalProcessType === 'transformed') {
    safePurchasePrice = null;
  }
  const forceZeroStock = finalProcessType === 'transformed';
  /** Parches solo de imagen (p. ej. Auto pedido): no envían `stock`; null → COALESCE deja el valor en BD (sql.js rechaza `undefined`). */
  const nextStock = forceZeroStock ? 0 : (stock === undefined ? null : stock);
  const nextWarehouseId = forceZeroStock ? '' : resolveWarehouseId(stock_warehouse_id || current.stock_warehouse_id || '');
  const safeProductionArea = production_area === undefined
    ? null
    : resolveProductProductionAreaId(production_area);
  const safeTaxType = tax_type === undefined
    ? null
    : (['igv', 'exonerado', 'inafecto'].includes(String(tax_type || '').toLowerCase())
      ? String(tax_type).toLowerCase()
      : 'igv');
  const safeModifierId = modifier_id === undefined ? null : String(modifier_id || '').trim();
  const safeNoteRequired = note_required === undefined ? null : (Number(note_required) === 1 ? 1 : 0);
  const safeHideInSelfOrder = hide_in_self_order === undefined ? null : (Number(hide_in_self_order) === 1 ? 1 : 0);
  const safeName = name === undefined ? null : normalizeCatalogDisplayName(name);
  const safeDescription = description === undefined ? null : description;
  const safePrice = price === undefined ? null : price;
  const safeImage = image === undefined ? null : image;
  let nextImageSource = null;
  if (image_source !== undefined) {
    const src = String(image_source || '').trim().toLowerCase();
    if (src === 'manual' || src === 'auto') nextImageSource = src;
    else if (!src) nextImageSource = '';
  } else if (image !== undefined && safeImage !== null) {
    const imageChanged = String(safeImage || '') !== String(current.image || '');
    if (imageChanged && String(safeImage || '').trim()) {
      nextImageSource = 'manual';
    }
  }
  let safeCategoryId = null;
  if (category_id !== undefined) {
    const catPut = assertProductCategory(category_id);
    if (!catPut.ok) return res.status(400).json({ error: catPut.error });
    safeCategoryId = catPut.id;
  }
  const safeIsActive = is_active === undefined ? null : is_active;
  const kardexPersist = buildKardexPersistFromRequest(req.body, current, finalProcessType);

  const finalMinStock = finalProcessType === 'non_transformed'
    ? (min_stock !== undefined ? parseProductMinStock(min_stock) : parseProductMinStock(current.min_stock))
    : 0;
  const finalMaxStock = finalProcessType === 'non_transformed'
    ? (max_stock !== undefined ? parseProductMaxStock(max_stock) : parseProductMaxStock(current.max_stock))
    : 0;
  const minMaxPut = validateMinMaxStock(finalMinStock, finalMaxStock);
  if (!minMaxPut.ok) return res.status(400).json({ error: minMaxPut.error });

  runSql(
    `UPDATE products SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      price = COALESCE(?, price),
      image = COALESCE(?, image),
      image_source = COALESCE(?, image_source),
      category_id = COALESCE(?, category_id),
      stock = COALESCE(?, stock),
      is_active = COALESCE(?, is_active),
      process_type = COALESCE(?, process_type),
      stock_warehouse_id = COALESCE(?, stock_warehouse_id),
      production_area = COALESCE(?, production_area),
      tax_type = COALESCE(?, tax_type),
      modifier_id = COALESCE(?, modifier_id),
      note_required = COALESCE(?, note_required),
      hide_in_self_order = COALESCE(?, hide_in_self_order),
      kardex_insumo_id = ?,
      kardex_insumo_num = ?,
      kardex_insumo_den = ?,
      kardex_insumo_modo = ?,
      kardex_insumo_gramos = ?,
      kardex_insumos = ?,
      purchase_price = ?,
      min_stock = ?,
      max_stock = ?,
      schedule_enabled = COALESCE(?, schedule_enabled),
      available_from = COALESCE(?, available_from),
      available_to = COALESCE(?, available_to),
      available_days = COALESCE(?, available_days),
      schedule_type = COALESCE(?, schedule_type),
      updated_at = datetime('now')
    WHERE id = ?`,
    [
      safeName,
      safeDescription,
      safePrice,
      safeImage,
      nextImageSource,
      safeCategoryId,
      nextStock,
      safeIsActive,
      safeProcessType,
      nextWarehouseId,
      safeProductionArea,
      safeTaxType,
      safeModifierId,
      safeNoteRequired,
      safeHideInSelfOrder,
      kardexPersist.kardex_insumo_id,
      kardexPersist.kardex_insumo_num,
      kardexPersist.kardex_insumo_den,
      kardexPersist.kardex_insumo_modo,
      kardexPersist.kardex_insumo_gramos,
      kardexPersist.kardex_insumos,
      safePurchasePrice === undefined ? current.purchase_price : safePurchasePrice,
      finalMinStock,
      finalMaxStock,
      scheduleUpdate ? scheduleUpdate.schedule_enabled : null,
      scheduleUpdate ? scheduleUpdate.available_from : null,
      scheduleUpdate ? scheduleUpdate.available_to : null,
      scheduleUpdate ? scheduleUpdate.available_days : null,
      scheduleUpdate ? scheduleUpdate.schedule_type : null,
      req.params.id,
    ]
  );

  if (forceZeroStock) {
    runSql('DELETE FROM inventory_warehouse_stocks WHERE product_id = ?', [req.params.id]);
  } else if (finalProcessType === 'non_transformed' && stock !== undefined) {
    upsertWarehouseStock(req.params.id, nextWarehouseId || '', Math.max(0, Number(nextStock ?? 0)));
  }

  if (variants !== undefined) {
    runSql('DELETE FROM product_variants WHERE product_id = ?', [req.params.id]);
    variants.forEach(v => runSql('INSERT INTO product_variants (id, product_id, name, price_modifier) VALUES (?, ?, ?, ?)', [uuidv4(), req.params.id, v.name, v.price_modifier || 0]));
  }

  const product = queryOne('SELECT p.*, c.name as category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?', [req.params.id]);
  product.variants = queryAll('SELECT * FROM product_variants WHERE product_id = ?', [req.params.id]);
  normalizeProductForClient(product);
  if (stock !== undefined || forceZeroStock) {
    emitInventoryUpdate({ productId: req.params.id });
  }
  emitStaffDataUpdate({ domain: 'catalog' });
  res.json({ ...product, schedule_warnings: scheduleWarnings });
});

router.delete('/:id', authenticateToken, requireRole('admin'), (req, res) => {
  runSql('DELETE FROM inventory_warehouse_stocks WHERE product_id = ?', [req.params.id]);
  runSql('DELETE FROM inventory_logs WHERE product_id = ?', [req.params.id]);
  runSql('DELETE FROM product_variants WHERE product_id = ?', [req.params.id]);
  runSql('DELETE FROM products WHERE id = ?', [req.params.id]);
  emitInventoryUpdate({});
  emitStaffDataUpdate({ domain: 'catalog' });
  res.json({ success: true });
});

module.exports = router;
