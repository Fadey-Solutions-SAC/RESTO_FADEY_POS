const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne, runSql, withTransaction, logAudit } = require('../database');
const kardexInventory = require('../services/kardexInventoryService');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { emitInventoryUpdate } = require('../socketBroadcast');
const {
  isNonTransformedLowStockSql,
  isProductLowStock,
  suggestedReplenishmentQty,
} = require('../utils/productStockThreshold');
const { sqlBusinessTimestamp } = require('../utils/appDateTime');
const { resolvePurchaseDate, parsePurchaseDateInput } = require('../utils/inventoryPurchaseDate');
const { isUnidadUm, insumoStockEnUnidades } = require('../utils/insumoUnidadMedida');
const { getOpenRegisterForUser } = require('../utils/openCashRegister');
const { buildExpenseDashboard } = require('../services/expenseDashboardService');

const router = express.Router();

const WAREHOUSE_CATEGORY_NAMES = {
  products: 'PRODUCTOS ALMACEN',
  supplies: 'INSUMOS',
};

const { runSchemaOnce } = require('../utils/schemaOnce');

/* Tablas y columnas de Almacén: una vez por instancia de base. La siembra de almacenes sí corre siempre. */
function ensureWarehouseTables() {
  runSchemaOnce('warehouse', createWarehouseSchema);
  seedDefaultWarehouses();
}

function createWarehouseSchema() {
  runSql(`
    CREATE TABLE IF NOT EXISTS warehouse_locations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1,
      linked_insumos INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  const whCols = queryAll('PRAGMA table_info(warehouse_locations)');
  if (!whCols.some((c) => c.name === 'linked_insumos')) {
    runSql('ALTER TABLE warehouse_locations ADD COLUMN linked_insumos INTEGER NOT NULL DEFAULT 0');
    runSql(
      `UPDATE warehouse_locations SET linked_insumos = 1 WHERE LOWER(name) LIKE '%insumo%' OR LOWER(description) LIKE '%inventario y kardex%'`
    );
  }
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
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_requirements (
      id TEXT PRIMARY KEY,
      created_by TEXT,
      status TEXT DEFAULT 'pending',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      received_at TEXT
    )
  `);
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_requirement_items (
      id TEXT PRIMARY KEY,
      requirement_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      warehouse_id TEXT DEFAULT '',
      warehouse_name TEXT DEFAULT '',
      current_stock INTEGER DEFAULT 0,
      suggested_qty INTEGER DEFAULT 0,
      selected INTEGER DEFAULT 1,
      received_qty INTEGER DEFAULT 0,
      unit_cost REAL DEFAULT 0,
      total_cost REAL DEFAULT 0
    )
  `);
  const reqItemCols = queryAll('PRAGMA table_info(inventory_requirement_items)');
  if (!reqItemCols.some((c) => c.name === 'item_type')) {
    runSql("ALTER TABLE inventory_requirement_items ADD COLUMN item_type TEXT DEFAULT 'product'");
  }
  if (!reqItemCols.some((c) => c.name === 'insumo_id')) {
    runSql('ALTER TABLE inventory_requirement_items ADD COLUMN insumo_id TEXT');
  }
  if (!reqItemCols.some((c) => c.name === 'category_name')) {
    runSql("ALTER TABLE inventory_requirement_items ADD COLUMN category_name TEXT DEFAULT ''");
  }
  if (!reqItemCols.some((c) => c.name === 'price')) {
    runSql('ALTER TABLE inventory_requirement_items ADD COLUMN price REAL DEFAULT 0');
  }
  if (!reqItemCols.some((c) => c.name === 'unit')) {
    runSql("ALTER TABLE inventory_requirement_items ADD COLUMN unit TEXT DEFAULT ''");
  }
  if (!reqItemCols.some((c) => c.name === 'reason')) {
    runSql("ALTER TABLE inventory_requirement_items ADD COLUMN reason TEXT DEFAULT ''");
  }
  // Datos de la compra al recepcionar (proveedor, documento y pago).
  const reqCols = queryAll('PRAGMA table_info(inventory_requirements)');
  [
    ['supplier_id', "TEXT DEFAULT ''"],
    ['supplier_name', "TEXT DEFAULT ''"],
    ['document_number', "TEXT DEFAULT ''"],
    ['total_amount', 'REAL DEFAULT 0'],
    ['paid_amount', 'REAL DEFAULT 0'],
    ['pay_method', "TEXT DEFAULT ''"],
  ].forEach(([name, type]) => {
    if (!reqCols.some((c) => c.name === name)) {
      runSql(`ALTER TABLE inventory_requirements ADD COLUMN ${name} ${type}`);
    }
  });
  // Proveedores (como Punto Fadey): RUC, razón social y condición de pago.
  const supCols = queryAll('PRAGMA table_info(suppliers)');
  [
    ['legal_name', "TEXT DEFAULT ''"],
    ['tax_id', "TEXT DEFAULT ''"],
    ['payment_term', "TEXT DEFAULT 'CONTADO'"],
    ['credit_days', 'INTEGER DEFAULT NULL'],
    ['notes', "TEXT DEFAULT ''"],
  ].forEach(([name, type]) => {
    if (!supCols.some((c) => c.name === name)) {
      runSql(`ALTER TABLE suppliers ADD COLUMN ${name} ${type}`);
    }
  });
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_supplier_payments (
      id TEXT PRIMARY KEY,
      requirement_id TEXT NOT NULL,
      supplier_id TEXT DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      method TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      cash_movement_id TEXT DEFAULT '',
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_expenses (
      id TEXT PRIMARY KEY,
      requirement_id TEXT,
      product_id TEXT,
      warehouse_id TEXT,
      quantity INTEGER DEFAULT 0,
      unit_cost REAL DEFAULT 0,
      total_cost REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      purchase_date TEXT DEFAULT NULL
    )
  `);
  const expenseCols = queryAll('PRAGMA table_info(inventory_expenses)');
  if (!expenseCols.some((c) => c.name === 'purchase_date')) {
    runSql('ALTER TABLE inventory_expenses ADD COLUMN purchase_date TEXT DEFAULT NULL');
    runSql(
      `UPDATE inventory_expenses
       SET purchase_date = date(datetime(created_at, 'localtime'))
       WHERE purchase_date IS NULL OR trim(purchase_date) = ''`,
    );
  }
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_reconciliations (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT DEFAULT '',
      warehouse_name TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      total_items INTEGER DEFAULT 0,
      total_shortage REAL DEFAULT 0,
      total_surplus REAL DEFAULT 0,
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  runSql(`
    CREATE TABLE IF NOT EXISTS inventory_reconciliation_items (
      id TEXT PRIMARY KEY,
      reconciliation_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      current_stock REAL DEFAULT 0,
      counted_stock REAL DEFAULT 0,
      difference REAL DEFAULT 0,
      unit_cost REAL DEFAULT 0,
      valuation REAL DEFAULT 0
    )
  `);
}

function seedDefaultWarehouses() {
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
    const legacy = queryOne(
      "SELECT id FROM warehouse_locations WHERE LOWER(name) = LOWER('Almacen Cocina') AND is_active = 1"
    );
    if (legacy?.id) {
      runSql(
        "UPDATE warehouse_locations SET name = 'Almacen de insumos', description = 'Almacén vinculado a Inventario y Kardex', is_active = 1, linked_insumos = 1 WHERE id = ?",
        [legacy.id]
      );
    } else {
      runSql(
        'INSERT INTO warehouse_locations (id, name, description, is_active) VALUES (?, ?, ?, 1)',
        [uuidv4(), 'Almacen de insumos', 'Almacén vinculado a Inventario y Kardex']
      );
    }
  }
}

function getWarehouseByName(name) {
  ensureWarehouseTables();
  return queryOne('SELECT * FROM warehouse_locations WHERE LOWER(name) = LOWER(?) AND is_active = 1', [name]);
}

function warehouseIsInsumos(warehouse) {
  if (!warehouse) return false;
  if (Number(warehouse.linked_insumos) === 1) return true;
  return String(warehouse.name || '').toLowerCase().includes('insumos');
}

function getWarehouseStockRow(productId, warehouseId) {
  ensureWarehouseTables();
  return queryOne(
    'SELECT * FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?',
    [productId, warehouseId]
  );
}

function recalculateProductStock(productId) {
  const totalByWarehouses = queryOne(
    'SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_warehouse_stocks WHERE product_id = ?',
    [productId]
  );
  const total = Number(totalByWarehouses?.total || 0);
  runSql('UPDATE products SET stock = ?, updated_at = datetime(\'now\') WHERE id = ?', [total, productId]);
  emitInventoryUpdate({ productId });
  return total;
}

function ensureLegacyStockDistribution(productId, warehouseId) {
  const stockRows = queryAll('SELECT * FROM inventory_warehouse_stocks WHERE product_id = ?', [productId]);
  if (stockRows.length > 0) return;
  const product = queryOne('SELECT stock FROM products WHERE id = ?', [productId]);
  const legacyStock = Number(product?.stock || 0);
  if (legacyStock <= 0) return;
  runSql(
    'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime(\'now\'))',
    [uuidv4(), productId, warehouseId, legacyStock]
  );
}

router.get('/stock', authenticateToken, requireRole('admin', 'cajero'), (req, res) => {
  res.json(queryAll('SELECT p.id, p.name, p.stock, p.price, c.name as category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.is_active = 1 ORDER BY p.stock ASC'));
});

router.get('/alerts', authenticateToken, requireRole('admin', 'cajero'), (req, res) => {
  res.json(queryAll(
    `SELECT p.id, p.name, p.stock, c.name as category_name
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${isNonTransformedLowStockSql('p')}
       AND p.is_active = 1
       AND p.process_type = 'non_transformed'
     ORDER BY p.stock ASC`
  ));
});

router.put('/adjust/:product_id', authenticateToken, requireRole('admin'), (req, res) => {
  ensureWarehouseTables();
  const { quantity_change, reason, warehouse_id } = req.body;
  if (quantity_change === undefined || Number.isNaN(Number(quantity_change))) {
    return res.status(400).json({ error: 'Cantidad es requerida' });
  }
  const delta = Number(quantity_change);
  if (delta === 0) return res.status(400).json({ error: 'Cantidad inválida' });

  const product = queryOne('SELECT * FROM products WHERE id = ?', [req.params.product_id]);
  if (!product) return res.status(404).json({ error: 'Producto no encontrado' });

  const warehouse = queryOne(
    'SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1',
    [warehouse_id || product.stock_warehouse_id],
  ) || queryOne(
    "SELECT * FROM warehouse_locations WHERE LOWER(name) = LOWER('Almacen Principal') AND is_active = 1",
  ) || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
  if (!warehouse) return res.status(400).json({ error: 'No hay un almacén activo para aplicar el ajuste' });

  ensureLegacyStockDistribution(product.id, warehouse.id);
  let stockRow = getWarehouseStockRow(product.id, warehouse.id);
  if (!stockRow) {
    runSql(
      'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, 0, datetime(\'now\'))',
      [uuidv4(), product.id, warehouse.id],
    );
    stockRow = getWarehouseStockRow(product.id, warehouse.id);
  }
  const previousWarehouse = Number(stockRow?.quantity || 0);
  const nextWarehouse = previousWarehouse + delta;
  if (nextWarehouse < 0) return res.status(400).json({ error: 'Stock insuficiente en el almacén' });

  runSql(
    'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [nextWarehouse, stockRow.id],
  );
  const previousStock = Number(product.stock || 0);
  const newStock = recalculateProductStock(product.id);
  runSql(
    'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [uuidv4(), req.params.product_id, delta, previousStock, newStock, `${reason || 'Ajuste'} [${warehouse.name}]`, req.user.id],
  );
  logAudit({
    actorUserId: req.user.id,
    actorName: req.user.full_name || req.user.username || '',
    action: 'inventory.adjust',
    resourceType: 'product',
    resourceId: req.params.product_id,
    details: { quantity_change, reason: reason || '' },
  });
  res.json({ product_id: req.params.product_id, previous_stock: product.stock, new_stock: newStock });
});

router.get('/logs', authenticateToken, requireRole('admin'), (req, res) => {
  const { product_id } = req.query;
  let query = 'SELECT il.*, p.name as product_name, u.full_name as user_name FROM inventory_logs il LEFT JOIN products p ON p.id = il.product_id LEFT JOIN users u ON u.id = il.created_by';
  const params = [];
  if (product_id) { query += ' WHERE il.product_id = ?'; params.push(product_id); }
  query += ' ORDER BY il.created_at DESC LIMIT 100';
  res.json(queryAll(query, params));
});

const PAY_METHOD_LABELS = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  yape: 'Yape',
  plin: 'Plin',
  card: 'Tarjeta',
  other: 'Otro',
};

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function cleanSupplierInput(body = {}) {
  const name = String(body.name || '').trim().slice(0, 120);
  const taxId = String(body.tax_id || '').replace(/\D/g, '').slice(0, 11);
  const term = String(body.payment_term || '').toUpperCase() === 'CREDITO' ? 'CREDITO' : 'CONTADO';
  const daysRaw = Number(body.credit_days);
  const creditDays = term === 'CREDITO' && Number.isFinite(daysRaw) && daysRaw > 0
    ? Math.min(365, Math.round(daysRaw))
    : null;
  return {
    name,
    legal_name: String(body.legal_name || '').trim().slice(0, 200),
    tax_id: taxId,
    contact_name: String(body.contact_name || '').trim().slice(0, 120),
    phone: String(body.phone || '').trim().slice(0, 40),
    email: String(body.email || '').trim().slice(0, 120),
    address: String(body.address || '').trim().slice(0, 250),
    payment_term: term,
    credit_days: creditDays,
    notes: String(body.notes || '').trim().slice(0, 500),
  };
}

function validateSupplier(data, excludeId = '') {
  if (data.name.length < 2) return 'Indica el nombre comercial del proveedor';
  if (data.tax_id && data.tax_id.length !== 11 && data.tax_id.length !== 8) {
    return 'El RUC debe tener 11 dígitos (o DNI de 8)';
  }
  if (data.tax_id) {
    const dup = queryOne(
      'SELECT id, name FROM suppliers WHERE tax_id = ? AND id != ? AND COALESCE(is_active, 1) = 1',
      [data.tax_id, excludeId]
    );
    if (dup) return `Ya existe un proveedor con ese RUC: ${dup.name}`;
  }
  const dupName = queryOne(
    'SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? AND COALESCE(is_active, 1) = 1',
    [data.name, excludeId]
  );
  if (dupName) return 'Ya existe un proveedor activo con ese nombre';
  return '';
}

/** Lista de proveedores con lo comprado y la deuda de cada uno (recepciones registradas). */
router.get('/suppliers', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const includeInactive = String(req.query.all || '') === '1';
    const rows = queryAll(
      `SELECT s.*,
              COALESCE(agg.purchases_count, 0) AS purchases_count,
              COALESCE(agg.total_purchased, 0) AS total_purchased,
              COALESCE(agg.debt, 0) AS debt,
              agg.last_purchase_at
       FROM suppliers s
       LEFT JOIN (
         SELECT supplier_id,
                COUNT(*) AS purchases_count,
                SUM(COALESCE(total_amount, 0)) AS total_purchased,
                SUM(MAX(COALESCE(total_amount, 0) - COALESCE(paid_amount, 0), 0)) AS debt,
                MAX(received_at) AS last_purchase_at
         FROM inventory_requirements
         WHERE status = 'received' AND COALESCE(supplier_id, '') != ''
         GROUP BY supplier_id
       ) agg ON agg.supplier_id = s.id
       ${includeInactive ? '' : 'WHERE COALESCE(s.is_active, 1) = 1'}
       ORDER BY COALESCE(s.is_active, 1) DESC, s.name COLLATE NOCASE`
    );
    res.json(rows.map((r) => ({
      ...r,
      payment_term: r.payment_term || 'CONTADO',
      total_purchased: roundMoney(r.total_purchased),
      debt: roundMoney(r.debt),
    })));
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo listar proveedores' });
  }
});

router.put('/suppliers/:id', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const id = String(req.params.id || '').trim();
    const current = queryOne('SELECT * FROM suppliers WHERE id = ?', [id]);
    if (!current) return res.status(404).json({ error: 'Proveedor no encontrado' });
    // Solo activar o desactivar.
    if (req.body && Object.keys(req.body).length === 1 && 'is_active' in req.body) {
      runSql('UPDATE suppliers SET is_active = ? WHERE id = ?', [req.body.is_active ? 1 : 0, id]);
      return res.json(queryOne('SELECT * FROM suppliers WHERE id = ?', [id]));
    }
    const data = cleanSupplierInput(req.body);
    const error = validateSupplier(data, id);
    if (error) return res.status(400).json({ error });
    runSql(
      `UPDATE suppliers SET name = ?, legal_name = ?, tax_id = ?, contact_name = ?, phone = ?, email = ?, address = ?,
              payment_term = ?, credit_days = ?, notes = ?, is_active = ?
       WHERE id = ?`,
      [data.name, data.legal_name, data.tax_id, data.contact_name, data.phone, data.email, data.address,
        data.payment_term, data.credit_days, data.notes, req.body?.is_active === false ? 0 : 1, id]
    );
    // Las compras guardan el nombre del proveedor: se actualiza para que el historial siga coincidiendo.
    if (current.name !== data.name) {
      runSql('UPDATE inventory_requirements SET supplier_name = ? WHERE supplier_id = ?', [data.name, id]);
    }
    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'supplier.update',
      resourceType: 'supplier',
      resourceId: id,
      details: { name: data.name },
    });
    res.json(queryOne('SELECT * FROM suppliers WHERE id = ?', [id]));
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo guardar el proveedor' });
  }
});

/** Compras (recepciones) de un proveedor con sus pagos. */
router.get('/suppliers/:id/purchases', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const id = String(req.params.id || '').trim();
    const purchases = queryAll(
      `SELECT id, document_number, received_at, total_amount, paid_amount, pay_method, notes
       FROM inventory_requirements
       WHERE status = 'received' AND supplier_id = ?
       ORDER BY received_at DESC
       LIMIT 200`,
      [id]
    );
    const payments = purchases.length
      ? queryAll(
        `SELECT requirement_id, amount, method, created_at
         FROM inventory_supplier_payments
         WHERE requirement_id IN (${purchases.map(() => '?').join(',')})
         ORDER BY created_at ASC`,
        purchases.map((p) => p.id)
      )
      : [];
    res.json(purchases.map((p) => ({
      ...p,
      total_amount: roundMoney(p.total_amount),
      paid_amount: roundMoney(p.paid_amount),
      debt: roundMoney(Math.max(0, Number(p.total_amount || 0) - Number(p.paid_amount || 0))),
      items: queryOne('SELECT COUNT(*) AS n FROM inventory_requirement_items WHERE requirement_id = ? AND COALESCE(received_qty, 0) > 0', [p.id])?.n || 0,
      payments: payments
        .filter((pay) => pay.requirement_id === p.id)
        .map((pay) => ({ ...pay, method_label: PAY_METHOD_LABELS[pay.method] || pay.method })),
    })));
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo listar las compras del proveedor' });
  }
});

/** Pago pendiente: lo que se debe a proveedores, por proveedor y por compra. */
router.get('/payables', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const rows = queryAll(
      `SELECT ir.id, ir.supplier_id, ir.supplier_name, ir.document_number, ir.received_at,
              ir.total_amount, ir.paid_amount, s.payment_term, s.credit_days,
              CAST(julianday('now') - julianday(ir.received_at) AS INTEGER) AS days
       FROM inventory_requirements ir
       LEFT JOIN suppliers s ON s.id = ir.supplier_id
       WHERE ir.status = 'received' AND COALESCE(ir.total_amount, 0) - COALESCE(ir.paid_amount, 0) > 0.004
       ORDER BY ir.received_at ASC`
    ).map((r) => {
      const debt = roundMoney(Number(r.total_amount || 0) - Number(r.paid_amount || 0));
      const creditDays = Number(r.credit_days) || 0;
      return {
        ...r,
        supplier_name: r.supplier_name || 'Sin proveedor',
        total_amount: roundMoney(r.total_amount),
        paid_amount: roundMoney(r.paid_amount),
        debt,
        days: Math.max(0, Number(r.days) || 0),
        due_in: creditDays > 0 ? creditDays - Math.max(0, Number(r.days) || 0) : null,
      };
    });
    const bySupplier = new Map();
    rows.forEach((r) => {
      const key = r.supplier_id || '__none__';
      const cur = bySupplier.get(key) || { supplier_id: r.supplier_id || '', name: r.supplier_name, debt: 0, count: 0, oldest: r.received_at, overdue: 0 };
      cur.debt = roundMoney(cur.debt + r.debt);
      cur.count += 1;
      if (r.due_in != null && r.due_in < 0) cur.overdue = roundMoney(cur.overdue + r.debt);
      bySupplier.set(key, cur);
    });
    const totalDebt = roundMoney(rows.reduce((sum, r) => sum + r.debt, 0));
    const overdue = roundMoney(rows.filter((r) => r.due_in != null && r.due_in < 0).reduce((sum, r) => sum + r.debt, 0));
    res.json({
      total_debt: totalDebt,
      overdue,
      suppliers: [...bySupplier.values()].sort((a, b) => b.debt - a.debt),
      payables: rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo calcular el pago pendiente' });
  }
});

/** Paga (todo o una parte) el saldo de una compra. El efectivo sale de la caja abierta. */
router.post('/payables/:id/pay', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const id = String(req.params.id || '').trim();
    const purchase = queryOne("SELECT * FROM inventory_requirements WHERE id = ? AND status = 'received'", [id]);
    if (!purchase) return res.status(404).json({ error: 'Compra no encontrada' });
    const debt = roundMoney(Number(purchase.total_amount || 0) - Number(purchase.paid_amount || 0));
    if (debt <= 0) return res.status(409).json({ error: 'Esta compra ya está pagada' });
    const amount = roundMoney(String(req.body?.amount ?? '').replace(',', '.'));
    if (!(amount > 0)) return res.status(400).json({ error: 'Indica el monto a pagar' });
    if (amount - debt > 0.004) return res.status(400).json({ error: `El monto supera el saldo (${debt.toFixed(2)})` });
    const method = Object.prototype.hasOwnProperty.call(PAY_METHOD_LABELS, req.body?.method) ? req.body.method : 'cash';
    const label = [purchase.supplier_name, purchase.document_number].filter(Boolean).join(' · ');

    let cashMovementId = '';
    const openRegister = method === 'cash' ? getOpenRegisterForUser(req.user) : null;
    withTransaction((tx) => {
      tx.run('UPDATE inventory_requirements SET paid_amount = ?, pay_method = ? WHERE id = ?',
        [roundMoney(Number(purchase.paid_amount || 0) + amount), method, id]);
      if (openRegister) {
        cashMovementId = uuidv4();
        tx.run(
          'INSERT INTO cash_movements (id, register_id, user_id, type, amount, concept) VALUES (?, ?, ?, ?, ?, ?)',
          [cashMovementId, openRegister.id, req.user.id, 'expense', amount, `Pago a proveedor${label ? ` ${label}` : ''}`.slice(0, 200)]
        );
      }
      tx.run(
        `INSERT INTO inventory_supplier_payments (id, requirement_id, supplier_id, amount, method, notes, cash_movement_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), id, purchase.supplier_id || '', amount, method, String(req.body?.notes || '').slice(0, 200), cashMovementId, req.user.id]
      );
    });
    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'supplier.payable.pay',
      resourceType: 'inventory_requirement',
      resourceId: id,
      details: { amount, method, supplier: purchase.supplier_name || '' },
    });
    res.json({
      success: true,
      paid: amount,
      debt: roundMoney(debt - amount),
      cash_registered: Boolean(cashMovementId),
      no_open_register: method === 'cash' && !openRegister,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo registrar el pago' });
  }
});

router.get('/warehouses', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    res.json(queryAll('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name ASC'));
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo listar almacenes' });
  }
});

router.post('/warehouses', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { name, description, linked_insumos: linkedRaw } = req.body || {};
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Nombre de almacén es requerido' });
    }
    const exists = getWarehouseByName(name.trim());
    if (exists) return res.status(400).json({ error: 'Ya existe un almacén con ese nombre' });
    const linked =
      linkedRaw === true ||
      linkedRaw === 1 ||
      linkedRaw === '1' ||
      linkedRaw === 'true';
    const descLinked = 'Almacén vinculado a Inventario y Kardex';
    const desc = linked
      ? (String(description || '').trim() || descLinked)
      : String(description || '').trim();
    const id = uuidv4();
    runSql(
      'INSERT INTO warehouse_locations (id, name, description, is_active, linked_insumos) VALUES (?, ?, ?, 1, ?)',
      [id, name.trim(), desc, linked ? 1 : 0]
    );
    res.status(201).json(queryOne('SELECT * FROM warehouse_locations WHERE id = ?', [id]));
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo crear almacén' });
  }
});

router.delete('/warehouses/:id', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const warehouse = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [req.params.id]);
    if (!warehouse) return res.status(404).json({ error: 'Almacén no encontrado' });

    const usedCount = queryOne(
      `SELECT COUNT(*) as c
       FROM inventory_warehouse_stocks iws
       JOIN products p ON p.id = iws.product_id
       WHERE iws.warehouse_id = ?
         AND iws.quantity > 0
         AND p.is_active = 1`,
      [req.params.id]
    );
    if (Number(usedCount?.c || 0) > 0) {
      return res.status(400).json({ error: 'No se puede eliminar: el almacén tiene productos con stock' });
    }

    runSql('UPDATE products SET stock_warehouse_id = \'\' WHERE stock_warehouse_id = ?', [req.params.id]);
    runSql('DELETE FROM inventory_warehouse_stocks WHERE warehouse_id = ?', [req.params.id]);
    runSql('UPDATE warehouse_locations SET is_active = 0 WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo eliminar el almacén' });
  }
});

router.get('/warehouse-stock', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { category_type } = req.query;
    let productsQuery = `
      SELECT p.id, p.name, p.description, p.price, p.purchase_price, p.stock, p.min_stock, p.max_stock, p.category_id, p.process_type, p.stock_warehouse_id, c.name as category_name
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = 1
    `;
    const params = [];
    if (category_type && WAREHOUSE_CATEGORY_NAMES[category_type]) {
      productsQuery += ' AND c.name = ?';
      params.push(WAREHOUSE_CATEGORY_NAMES[category_type]);
    }
    productsQuery += ' ORDER BY p.name ASC';

    const products = queryAll(productsQuery, params);
    const warehouses = queryAll('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name ASC');
    const stockRows = queryAll(
      `SELECT iws.product_id, iws.warehouse_id, iws.quantity, wl.name as warehouse_name
       FROM inventory_warehouse_stocks iws
       JOIN warehouse_locations wl ON wl.id = iws.warehouse_id
       WHERE wl.is_active = 1`
    );

    const stockMap = {};
    stockRows.forEach(row => {
      if (!stockMap[row.product_id]) stockMap[row.product_id] = [];
      stockMap[row.product_id].push({
        warehouse_id: row.warehouse_id,
        warehouse_name: row.warehouse_name,
        quantity: Number(row.quantity || 0),
      });
    });

    const principal = getWarehouseByName('Almacen Principal') || warehouses[0];
    const result = products.map(product => {
      const warehouseStocks = stockMap[product.id] || [];
      if (warehouseStocks.length > 0) {
        const total = warehouseStocks.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
        return { ...product, warehouse_stocks: warehouseStocks, total_stock: total };
      }
      const fallbackRows = principal
        ? [{ warehouse_id: principal.id, warehouse_name: principal.name, quantity: Number(product.stock || 0) }]
        : [];
      return { ...product, warehouse_stocks: fallbackRows, total_stock: Number(product.stock || 0) };
    });

    res.json({ warehouses, products: result });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo obtener stock por almacén' });
  }
});

router.post('/requirements/low-stock', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const selectedProductIds = Array.isArray(req.body?.product_ids) ? req.body.product_ids : null;
    const selectedInsumoIds = Array.isArray(req.body?.insumo_ids) ? req.body.insumo_ids : null;
    const categoryId = String(req.body?.category_id || '').trim();
    const filterByCategory = Boolean(categoryId);
    const source = String(req.body?.source || 'non_transformed').trim() === 'insumos' ? 'insumos' : 'non_transformed';
    const insumoClase = String(req.body?.insumo_clase || '').trim().toLowerCase();
    const claseFiltro = insumoClase === 'doble' || insumoClase === 'directo' ? insumoClase : '';

    let lowStockProducts = [];
    let insumosBajo = [];
    if (source === 'non_transformed') {
      lowStockProducts = queryAll(
        `SELECT p.id, p.name, p.stock, p.min_stock, p.max_stock, p.stock_warehouse_id, p.price, p.category_id,
                c.name as category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.is_active = 1
           AND p.process_type = 'non_transformed'
         ORDER BY p.name ASC`
      );
      if (filterByCategory) {
        lowStockProducts = lowStockProducts.filter((p) => {
          if (categoryId === '__none__') return !String(p.category_id || '').trim();
          return String(p.category_id || '') === categoryId;
        });
      }
      lowStockProducts = lowStockProducts.filter((p) => !selectedProductIds || selectedProductIds.includes(p.id));
    } else {
      insumosBajo = queryAll(
        `SELECT id, nombre, stock_unidades, minimo_unidades, stock_actual, stock_minimo, unidad_medida, costo_promedio, kg_por_unidad,
                COALESCE(insumo_area, 'cocina') as insumo_area,
                CASE WHEN LOWER(TRIM(COALESCE(insumo_clase, 'directo'))) = 'doble' THEN 'doble' ELSE 'directo' END as insumo_clase
         FROM insumos
         WHERE activo = 1
         ORDER BY nombre`
      ).filter((i) => !claseFiltro || String(i.insumo_clase) === claseFiltro)
        .filter((i) => !selectedInsumoIds || selectedInsumoIds.includes(i.id));
    }

    if (!lowStockProducts.length && !insumosBajo.length) {
      return res.status(400).json({
        error: source === 'insumos'
          ? (claseFiltro
            ? `No hay insumos ${claseFiltro === 'doble' ? 'dobles' : 'directos'} activos`
            : 'No hay insumos activos para requerimiento')
          : (filterByCategory
            ? 'No hay productos no transformables en la categoría seleccionada'
            : 'No hay productos no transformables activos para requerimiento'),
      });
    }

    const principal = getWarehouseByName('Almacen Principal')
      || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
    const requirementId = uuidv4();
    runSql(
      'INSERT INTO inventory_requirements (id, created_by, status) VALUES (?, ?, ?)',
      [requirementId, req.user.id, 'pending']
    );

    const insertItem = (it) => {
      runSql(
        `INSERT INTO inventory_requirement_items
        (id, requirement_id, product_id, product_name, warehouse_id, warehouse_name, current_stock, suggested_qty, selected, received_qty, unit_cost, total_cost, item_type, insumo_id, category_name, price)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          it.id,
          it.requirement_id,
          it.product_id,
          it.product_name,
          it.warehouse_id,
          it.warehouse_name,
          it.current_stock,
          it.suggested_qty,
          it.selected,
          it.received_qty,
          it.unit_cost,
          it.total_cost,
          it.item_type || 'product',
          it.insumo_id != null ? it.insumo_id : null,
          it.category_name != null ? it.category_name : '',
          it.price != null ? it.price : 0,
        ]
      );
    };

    const outItems = [];

    lowStockProducts.forEach((product) => {
      const warehouse = (product.stock_warehouse_id
        ? queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [product.stock_warehouse_id])
        : null) || principal;
      const suggestedQty = suggestedReplenishmentQty(product.stock, product.min_stock, product.max_stock);
      const item = {
        id: uuidv4(),
        requirement_id: requirementId,
        product_id: product.id,
        product_name: product.name,
        warehouse_id: warehouse?.id || '',
        warehouse_name: warehouse?.name || '',
        current_stock: Number(product.stock || 0),
        suggested_qty: suggestedQty,
        selected: 1,
        received_qty: 0,
        unit_cost: 0,
        total_cost: 0,
        item_type: 'product',
        insumo_id: null,
        category_name: product.category_name || 'Sin categoría',
        price: Number(product.price || 0),
      };
      insertItem(item);
      outItems.push(item);
    });

    insumosBajo.forEach((inm) => {
      const porUnidad = isUnidadUm(inm.unidad_medida);
      const uAct = insumoStockEnUnidades(inm);
      const uMin = Number(inm.minimo_unidades) || 0;
      const sAct = Number(inm.stock_actual) || 0;
      const sMin = Number(inm.stock_minimo) || 0;
      const kpu = Number(inm.kg_por_unidad) || 0;
      const umc = String(inm.unidad_medida || 'kg')
        .replace(/[0-9]/g, '')
        .trim() || 'kg';

      let product_name;
      let suggestedQtyKg;
      let current_stock;
      const base = {
        id: uuidv4(),
        requirement_id: requirementId,
        product_id: inm.id,
        warehouse_id: principal?.id || '',
        warehouse_name: principal?.name || '—',
        selected: 1,
        received_qty: 0,
        unit_cost: 0,
        total_cost: 0,
        item_type: 'insumo',
        insumo_id: inm.id,
        category_name: String(inm.insumo_clase) === 'doble' ? 'Insumos dobles' : 'Insumos directos',
        price: Number(inm.costo_promedio || 0),
      };

      const bajoPorU = uMin > 0 && uAct + 0.0001 < uMin;
      const bajoPorM = !porUnidad && sMin > 0 && sAct + 0.0001 < sMin;
      if (bajoPorU) {
        const faltU = Math.max(0, uMin - uAct);
        const suggestedU = faltU < 0.5 ? 1 : Math.max(0.1, faltU);
        suggestedQtyKg = porUnidad ? suggestedU : (kpu > 0 ? Math.round(suggestedU * kpu * 100) / 100 : suggestedU);
        product_name = `[Kardex] ${inm.nombre} · faltan ≈${suggestedU.toFixed(2)} U (mín. ${uMin} U)`;
        current_stock = uAct;
        const item = {
          ...base,
          product_name,
          current_stock,
          suggested_qty: suggestedQtyKg,
          uom: umc,
          faltan_unidades: faltU,
          sugerir_unidades: suggestedU,
        };
        const row = { ...item };
        delete row.uom;
        delete row.faltan_unidades;
        delete row.sugerir_unidades;
        insertItem(row);
        outItems.push({ ...row, faltan_unidades: faltU, uom: umc });
      } else if (bajoPorM) {
        const faltKg = Math.max(0, sMin - sAct);
        suggestedQtyKg = faltKg < 0.01 ? 1 : Math.round(faltKg * 100) / 100;
        product_name = `[Kardex] ${inm.nombre} · faltan ≈${suggestedQtyKg.toFixed(2)} ${umc} (mín. ${sMin} ${umc})`;
        current_stock = sAct;
        const item = { ...base, product_name, current_stock, suggested_qty: suggestedQtyKg, uom: umc };
        const row = { ...item };
        delete row.uom;
        insertItem(row);
        outItems.push({ ...row, uom: umc });
      } else {
        product_name = `[Kardex] ${inm.nombre}`;
        current_stock = porUnidad ? uAct : sAct;
        const item = { ...base, product_name, current_stock, suggested_qty: 0, uom: umc };
        const row = { ...item };
        delete row.uom;
        insertItem(row);
        outItems.push({ ...row, uom: umc });
      }
    });

    res.status(201).json({
      id: requirementId,
      status: 'pending',
      created_at: new Date().toISOString(),
      items: outItems,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo crear requerimiento' });
  }
});

function insumoUnitLabel(ins) {
  if (isUnidadUm(ins.unidad_medida)) return 'U';
  return String(ins.unidad_medida || 'kg').replace(/[0-9]/g, '').trim() || 'kg';
}

/** Insumo bajo su mínimo: cantidad que falta (en la unidad del kardex) y stock a mostrar. */
function insumoLowStockSuggestion(ins) {
  const porUnidad = isUnidadUm(ins.unidad_medida);
  const uAct = insumoStockEnUnidades(ins);
  const uMin = Number(ins.minimo_unidades) || 0;
  const sAct = Number(ins.stock_actual) || 0;
  const sMin = Number(ins.stock_minimo) || 0;
  const kpu = Number(ins.kg_por_unidad) || 0;
  if (uMin > 0 && uAct + 0.0001 < uMin) {
    const faltU = Math.max(0, uMin - uAct);
    const suggestedU = faltU < 0.5 ? 1 : Math.max(0.1, faltU);
    const qty = porUnidad ? suggestedU : (kpu > 0 ? Math.round(suggestedU * kpu * 100) / 100 : suggestedU);
    return { low: true, qty, stock: porUnidad ? uAct : sAct };
  }
  if (!porUnidad && sMin > 0 && sAct + 0.0001 < sMin) {
    const falt = Math.max(0, sMin - sAct);
    return { low: true, qty: falt < 0.01 ? 1 : Math.round(falt * 100) / 100, stock: sAct };
  }
  return { low: false, qty: 0, stock: porUnidad ? uAct : sAct };
}

function normalizeDateKey(value) {
  const raw = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

/**
 * Sugerencias del requerimiento (como Punto Fadey):
 * - origen «stock»: lo que está en o bajo su mínimo, hasta su máximo.
 * - origen «mermas» (solo insumos): lo que salió por merma en el kardex entre dos fechas.
 */
function buildRequirementSuggestions({ source, categoryId, insumoClase, origins, desde, hasta }) {
  const out = [];
  const principal = getWarehouseByName('Almacen Principal')
    || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
  if (source === 'non_transformed') {
    let rows = queryAll(
      `SELECT p.id, p.name, p.stock, p.min_stock, p.max_stock, p.stock_warehouse_id, p.price, p.purchase_price, p.category_id,
              c.name as category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1 AND p.process_type = 'non_transformed'
       ORDER BY p.name ASC`
    );
    if (categoryId) {
      rows = rows.filter((p) => (categoryId === '__none__'
        ? !String(p.category_id || '').trim()
        : String(p.category_id || '') === categoryId));
    }
    if (origins.includes('stock')) {
      rows.forEach((p) => {
        if (!isProductLowStock(p.stock, p.min_stock)) return;
        const warehouse = (p.stock_warehouse_id
          ? queryOne('SELECT id, name FROM warehouse_locations WHERE id = ? AND is_active = 1', [p.stock_warehouse_id])
          : null) || principal;
        out.push({
          product_id: p.id,
          item_type: 'product',
          name: p.name,
          category_name: p.category_name || 'Sin categoría',
          unit: 'und',
          current_stock: Number(p.stock || 0),
          suggested_qty: suggestedReplenishmentQty(p.stock, p.min_stock, p.max_stock) || 1,
          reason: 'Stock bajo',
          warehouse_id: warehouse?.id || '',
          warehouse_name: warehouse?.name || '',
        });
      });
    }
    return out;
  }

  const claseFiltro = insumoClase === 'doble' || insumoClase === 'directo' ? insumoClase : '';
  const insumos = queryAll(
    `SELECT id, nombre, stock_unidades, minimo_unidades, stock_actual, stock_minimo, unidad_medida, costo_promedio, kg_por_unidad,
            CASE WHEN LOWER(TRIM(COALESCE(insumo_clase, 'directo'))) = 'doble' THEN 'doble' ELSE 'directo' END as insumo_clase
     FROM insumos
     WHERE activo = 1
     ORDER BY nombre`
  ).filter((i) => !claseFiltro || String(i.insumo_clase) === claseFiltro);
  const byId = new Map();
  const base = (ins) => ({
    product_id: ins.id,
    item_type: 'insumo',
    name: ins.nombre,
    category_name: String(ins.insumo_clase) === 'doble' ? 'Insumos dobles' : 'Insumos directos',
    unit: insumoUnitLabel(ins),
    current_stock: insumoLowStockSuggestion(ins).stock,
    suggested_qty: 0,
    reason: '',
    warehouse_id: principal?.id || '',
    warehouse_name: principal?.name || '',
  });
  if (origins.includes('stock')) {
    insumos.forEach((ins) => {
      const sug = insumoLowStockSuggestion(ins);
      if (!sug.low) return;
      byId.set(ins.id, { ...base(ins), suggested_qty: sug.qty, reason: 'Stock bajo' });
    });
  }
  const from = normalizeDateKey(desde);
  const to = normalizeDateKey(hasta);
  if (origins.includes('mermas') && from && to) {
    const day = `date(${sqlBusinessTimestamp('k.fecha', queryOne)})`;
    const losses = queryAll(
      `SELECT k.id_insumo, SUM(k.cantidad) as total
       FROM kardex k
       WHERE k.tipo_movimiento = 'salida' AND k.referencia = 'merma'
         AND ${day} >= ? AND ${day} <= ?
       GROUP BY k.id_insumo`,
      [from, to]
    );
    const insById = new Map(insumos.map((i) => [i.id, i]));
    losses.forEach((row) => {
      const ins = insById.get(row.id_insumo);
      const qty = Math.round((Number(row.total) || 0) * 100) / 100;
      if (!ins || qty <= 0) return;
      const current = byId.get(ins.id);
      if (current) {
        current.suggested_qty = Math.round((current.suggested_qty + qty) * 100) / 100;
        current.reason = 'Stock bajo · Merma';
      } else {
        byId.set(ins.id, { ...base(ins), suggested_qty: qty, reason: 'Merma' });
      }
    });
  }
  return [...byId.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
}

router.get('/requirements/suggestions', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const source = String(req.query.source || '') === 'insumos' ? 'insumos' : 'non_transformed';
    const origins = String(req.query.origen || 'stock').split(',').map((v) => v.trim()).filter(Boolean);
    const items = buildRequirementSuggestions({
      source,
      categoryId: String(req.query.category_id || '').trim(),
      insumoClase: String(req.query.insumo_clase || '').trim().toLowerCase(),
      origins: origins.length ? origins : ['stock'],
      desde: req.query.desde,
      hasta: req.query.hasta,
    });
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudieron calcular las sugerencias' });
  }
});

/**
 * Genera el requerimiento con la lista revisada. Reemplaza el requerimiento pendiente:
 * hay uno solo abierto, que luego se recibe en Recepción.
 */
router.post('/requirements', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const raw = Array.isArray(req.body?.items) ? req.body.items : [];
    const seen = new Set();
    const lines = [];
    raw.forEach((it) => {
      const id = String(it?.product_id || '').trim();
      const qty = Number(String(it?.quantity ?? '').replace(',', '.'));
      if (!id || seen.has(id) || !(qty > 0)) return;
      seen.add(id);
      lines.push({ id, qty, reason: String(it?.reason || '').slice(0, 80) });
    });
    if (!lines.length) return res.status(400).json({ error: 'Indica la cantidad de al menos un producto' });

    const principal = getWarehouseByName('Almacen Principal')
      || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
    const rows = [];
    for (const line of lines) {
      const product = queryOne(
        `SELECT p.id, p.name, p.stock, p.stock_warehouse_id, p.price, c.name as category_name
         FROM products p LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ? AND p.is_active = 1`,
        [line.id]
      );
      if (product) {
        const warehouse = (product.stock_warehouse_id
          ? queryOne('SELECT id, name FROM warehouse_locations WHERE id = ? AND is_active = 1', [product.stock_warehouse_id])
          : null) || principal;
        rows.push({
          product_id: product.id,
          product_name: product.name,
          warehouse_id: warehouse?.id || '',
          warehouse_name: warehouse?.name || '',
          current_stock: Number(product.stock || 0),
          suggested_qty: line.qty,
          item_type: 'product',
          insumo_id: null,
          category_name: product.category_name || 'Sin categoría',
          price: Number(product.price || 0),
          unit: 'und',
          reason: line.reason,
        });
        continue;
      }
      const ins = queryOne('SELECT * FROM insumos WHERE id = ? AND activo = 1', [line.id]);
      if (!ins) return res.status(400).json({ error: 'Hay un producto que no está en el catálogo' });
      rows.push({
        product_id: ins.id,
        product_name: ins.nombre,
        warehouse_id: principal?.id || '',
        warehouse_name: principal?.name || '',
        current_stock: insumoLowStockSuggestion(ins).stock,
        suggested_qty: line.qty,
        item_type: 'insumo',
        insumo_id: ins.id,
        category_name: String(ins.insumo_clase || '').toLowerCase() === 'doble' ? 'Insumos dobles' : 'Insumos directos',
        price: Number(ins.costo_promedio || 0),
        unit: insumoUnitLabel(ins),
        reason: line.reason,
      });
    }

    const requirementId = uuidv4();
    withTransaction((tx) => {
      const previous = tx.queryOne(
        "SELECT id FROM inventory_requirements WHERE status = 'pending' ORDER BY created_at DESC LIMIT 1"
      );
      if (previous?.id) {
        tx.run('DELETE FROM inventory_requirement_items WHERE requirement_id = ?', [previous.id]);
        tx.run('DELETE FROM inventory_requirements WHERE id = ?', [previous.id]);
      }
      tx.run('INSERT INTO inventory_requirements (id, created_by, status) VALUES (?, ?, ?)', [requirementId, req.user.id, 'pending']);
      rows.forEach((r) => {
        tx.run(
          `INSERT INTO inventory_requirement_items
           (id, requirement_id, product_id, product_name, warehouse_id, warehouse_name, current_stock, suggested_qty, selected,
            received_qty, unit_cost, total_cost, item_type, insumo_id, category_name, price, unit, reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, ?, ?, ?, ?, ?, ?)`,
          [uuidv4(), requirementId, r.product_id, r.product_name, r.warehouse_id, r.warehouse_name, r.current_stock,
            r.suggested_qty, r.item_type, r.insumo_id, r.category_name, r.price, r.unit, r.reason]
        );
      });
    });
    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'inventory.requirement.create',
      resourceType: 'inventory_requirement',
      resourceId: requirementId,
      details: { items: rows.length },
    });
    res.status(201).json({ id: requirementId, status: 'pending', items: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo generar el requerimiento' });
  }
});

router.get('/requirements/latest', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { status } = req.query;
    const allowedStatus = ['pending', 'received'].includes(status) ? status : null;
    const whereClause = allowedStatus ? 'WHERE status = ?' : '';
    const params = allowedStatus ? [allowedStatus] : [];
    const requirement = queryOne(
      `SELECT * FROM inventory_requirements
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT 1`
      , params
    );
    if (!requirement) return res.json(null);
    const items = queryAll(
      `SELECT iri.*, p.price,
              COALESCE(p.purchase_price, ins.costo_promedio, 0) AS last_cost,
              COALESCE(p.stock, iri.current_stock) AS live_stock
       FROM inventory_requirement_items iri
       LEFT JOIN products p ON p.id = iri.product_id
       LEFT JOIN insumos ins ON ins.id = iri.product_id
       WHERE iri.requirement_id = ?
       ORDER BY iri.product_name ASC`,
      [requirement.id]
    );
    res.json({ ...requirement, items });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo obtener requerimiento' });
  }
});

router.delete('/requirements/:id', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Requerimiento no válido' });
    const requirement = queryOne('SELECT * FROM inventory_requirements WHERE id = ?', [id]);
    if (!requirement) return res.status(404).json({ error: 'Requerimiento no encontrado' });
    if (requirement.status !== 'pending') {
      return res.status(409).json({ error: 'Solo se puede eliminar un requerimiento pendiente' });
    }
    runSql('DELETE FROM inventory_requirement_items WHERE requirement_id = ?', [id]);
    runSql('DELETE FROM inventory_requirements WHERE id = ?', [id]);
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo eliminar requerimiento' });
  }
});

router.post('/receptions/receive', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { requirement_id, items, notes, purchase_date } = req.body;
    if (!requirement_id) return res.status(400).json({ error: 'Requerimiento es requerido' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Debes enviar items a recepcionar' });
    const purchaseDate = resolvePurchaseDate(purchase_date);
    // Pago al proveedor. Sin datos se comporta como antes: pagado en efectivo, sale de la caja abierta.
    const payMode = ['full', 'partial', 'credit'].includes(req.body?.pay_mode) ? req.body.pay_mode : 'full';
    const payMethod = ['cash', 'transfer', 'yape', 'plin', 'card', 'other'].includes(req.body?.pay_method)
      ? req.body.pay_method
      : 'cash';
    const payAmountInput = Number(String(req.body?.pay_amount ?? '').replace(',', '.')) || 0;
    if (payMode === 'partial' && payAmountInput <= 0) {
      return res.status(400).json({ error: 'Indica el monto del adelanto' });
    }
    const documentNumber = String(req.body?.document_number || '').trim().slice(0, 60);

    const requirement = queryOne('SELECT * FROM inventory_requirements WHERE id = ?', [requirement_id]);
    if (!requirement) return res.status(404).json({ error: 'Requerimiento no encontrado' });
    if (requirement.status === 'received') {
      // Idempotente: evita error si el usuario hace doble clic tras registrar.
      return res.json({
        success: true,
        already_received: true,
        requirement_id,
        processed_items: 0,
        total_expense: 0,
      });
    }

    let supplier = null;
    const supplierId = String(req.body?.supplier_id || '').trim();
    const newSupplierName = String(req.body?.supplier_name || '').trim().slice(0, 120);
    if (supplierId) {
      supplier = queryOne('SELECT id, name FROM suppliers WHERE id = ?', [supplierId]);
      if (!supplier) return res.status(400).json({ error: 'Proveedor no encontrado' });
    } else if (newSupplierName) {
      supplier = queryOne('SELECT id, name FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(?) AND is_active = 1', [newSupplierName]);
      if (!supplier) {
        const restaurant = queryOne('SELECT id FROM restaurants LIMIT 1');
        const sid = uuidv4();
        runSql('INSERT INTO suppliers (id, name, restaurant_id) VALUES (?, ?, ?)', [sid, newSupplierName, restaurant?.id || null]);
        supplier = { id: sid, name: newSupplierName };
      }
    }
    const purchaseLabel = [supplier?.name, documentNumber].filter(Boolean).join(' · ');
    const lineNote = (fallback) => notes || (purchaseLabel ? `${fallback} · ${purchaseLabel}` : fallback);
    let pricesUpdated = 0;

    let totalExpense = 0;
    let processed = 0;
    const principal = getWarehouseByName('Almacen Principal')
      || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');

    items.forEach(item => {
      const qty = Number(item.quantity || 0);
      const unitCost = Number(item.unit_cost || 0);
      if (qty <= 0) return;
      if (unitCost <= 0) {
        throw new Error('Debes ingresar costo de compra mayor a 0 para todos los items recepcionados');
      }
      const product = queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
      if (!product) {
        const ins = queryOne('SELECT * FROM insumos WHERE id = ?', [item.product_id]);
        if (!ins) return;
        withTransaction((tx) => {
          kardexInventory.registrarCompraInsumos(
            tx,
            [{ insumo_id: ins.id, cantidad: qty, costo_unitario: unitCost, unidades: 0 }],
            req.user.id
          );
        });
        const totalCost = qty * unitCost;
        totalExpense += totalCost;
        processed += 1;
        runSql(
          `UPDATE inventory_requirement_items
             SET received_qty = COALESCE(received_qty, 0) + ?, unit_cost = ?, total_cost = COALESCE(total_cost, 0) + ?
             WHERE requirement_id = ? AND (product_id = ? OR insumo_id = ?)`,
          [qty, unitCost, totalCost, requirement_id, ins.id, ins.id]
        );
        runSql(
          `INSERT INTO inventory_expenses (id, requirement_id, product_id, warehouse_id, quantity, unit_cost, total_cost, notes, created_by, purchase_date)
             VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
          [uuidv4(), requirement_id, ins.id, qty, unitCost, totalCost, lineNote('Recepción kardex (insumo)'), req.user.id, purchaseDate]
        );
        return;
      }

      const chosenWarehouseId = item.warehouse_id || product.stock_warehouse_id || principal?.id || '';
      const warehouse = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [chosenWarehouseId]) || principal;
      if (!warehouse) return;

      ensureLegacyStockDistribution(product.id, warehouse.id);
      let stockRow = getWarehouseStockRow(product.id, warehouse.id);
      if (!stockRow) {
        runSql(
          'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, 0, datetime(\'now\'))',
          [uuidv4(), product.id, warehouse.id]
        );
        stockRow = getWarehouseStockRow(product.id, warehouse.id);
      }

      const previousWarehouseStock = Number(stockRow.quantity || 0);
      const newWarehouseStock = previousWarehouseStock + qty;
      runSql(
        'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
        [newWarehouseStock, stockRow.id]
      );

      const previousTotalStock = Number(product.stock || 0);
      const newTotalStock = recalculateProductStock(product.id);
      runSql(
        'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [uuidv4(), product.id, qty, previousTotalStock, newTotalStock, `Recepción de compra [${warehouse.name}]`, req.user.id]
      );

      const totalCost = qty * unitCost;
      totalExpense += totalCost;
      processed += 1;

      runSql(
        `UPDATE inventory_requirement_items
         SET received_qty = COALESCE(received_qty, 0) + ?, unit_cost = ?, total_cost = COALESCE(total_cost, 0) + ?
         WHERE requirement_id = ? AND product_id = ?`,
        [qty, unitCost, totalCost, requirement_id, product.id]
      );

      runSql(
        `INSERT INTO inventory_expenses (id, requirement_id, product_id, warehouse_id, quantity, unit_cost, total_cost, notes, created_by, purchase_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), requirement_id, product.id, warehouse.id, qty, unitCost, totalCost, lineNote('Recepción de compra'), req.user.id, purchaseDate]
      );

      // Como en Punto Fadey: el costo de compra pasa a ser el costo del producto y el precio de venta se corrige aquí.
      const salePrice = Number(String(item.sale_price ?? '').replace(',', '.'));
      const priceChanged = Number.isFinite(salePrice) && salePrice > 0 && Math.abs(salePrice - Number(product.price || 0)) > 0.0001;
      runSql(
        `UPDATE products SET purchase_price = ?${priceChanged ? ', price = ?' : ''}, updated_at = datetime('now') WHERE id = ?`,
        priceChanged ? [unitCost, salePrice, product.id] : [unitCost, product.id]
      );
      if (priceChanged) pricesUpdated += 1;
    });

    if (processed === 0) {
      return res.status(400).json({ error: 'No se procesaron items válidos' });
    }

    const totalRounded = Math.round(totalExpense * 100) / 100;
    const paidAmount = payMode === 'full'
      ? totalRounded
      : payMode === 'partial' ? Math.min(totalRounded, Math.round(payAmountInput * 100) / 100) : 0;
    runSql(
      `UPDATE inventory_requirements
         SET status = ?, notes = COALESCE(?, notes), received_at = datetime('now'),
             supplier_id = ?, supplier_name = ?, document_number = ?, total_amount = ?, paid_amount = ?, pay_method = ?
       WHERE id = ?`,
      ['received', notes || '', supplier?.id || '', supplier?.name || '', documentNumber, totalRounded, paidAmount,
        paidAmount > 0 ? payMethod : '', requirement_id]
    );

    // Solo lo pagado en efectivo sale de la caja abierta.
    const openRegister = getOpenRegisterForUser(req.user);
    let receptionCashMovementId = '';
    if (openRegister && paidAmount > 0 && payMethod === 'cash') {
      const concept = purchaseLabel
        ? `Compra a ${purchaseLabel}`
        : `Compra por recepción (${requirement_id.slice(0, 8)})`;
      receptionCashMovementId = uuidv4();
      runSql(
        'INSERT INTO cash_movements (id, register_id, user_id, type, amount, concept) VALUES (?, ?, ?, ?, ?, ?)',
        [receptionCashMovementId, openRegister.id, req.user.id, 'expense', paidAmount, concept.slice(0, 200)]
      );
    }
    if (paidAmount > 0) {
      runSql(
        `INSERT INTO inventory_supplier_payments (id, requirement_id, supplier_id, amount, method, notes, cash_movement_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [uuidv4(), requirement_id, supplier?.id || '', paidAmount, payMethod, 'Pago al recibir', receptionCashMovementId, req.user.id]
      );
    }
    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'inventory.reception.receive',
      resourceType: 'inventory_requirement',
      resourceId: requirement_id,
      details: {
        processed_items: processed,
        total_expense: totalExpense,
        supplier: supplier?.name || '',
        document_number: documentNumber,
        paid_amount: paidAmount,
        pay_method: payMethod,
        prices_updated: pricesUpdated,
      },
    });

    emitInventoryUpdate({});
    res.json({
      success: true,
      requirement_id,
      processed_items: processed,
      total_expense: totalExpense,
      paid_amount: paidAmount,
      pending_amount: Math.max(0, Math.round((totalRounded - paidAmount) * 100) / 100),
      prices_updated: pricesUpdated,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo registrar recepción' });
  }
});

function verifyAdminPassword(password) {
  const pwd = String(password || '');
  if (!pwd) return false;
  const admins = queryAll(
    `SELECT password_hash FROM users
     WHERE lower(trim(coalesce(role, ''))) IN ('admin', 'master_admin')
       AND coalesce(is_active, 1) = 1`,
  );
  return admins.some((row) => row.password_hash && bcrypt.compareSync(pwd, row.password_hash));
}

router.get('/expenses', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const expenses = queryAll(
      `SELECT ie.*,
              COALESCE(p.name, ins.nombre, 'Producto') as product_name,
              wl.name as warehouse_name,
              ir.supplier_name, ir.document_number, ir.total_amount AS purchase_total,
              ir.paid_amount AS purchase_paid, ir.pay_method AS purchase_pay_method
       FROM inventory_expenses ie
       LEFT JOIN inventory_requirements ir ON ir.id = ie.requirement_id
       LEFT JOIN products p ON p.id = ie.product_id
       LEFT JOIN insumos ins ON ins.id = ie.product_id
       LEFT JOIN warehouse_locations wl ON wl.id = ie.warehouse_id
       ORDER BY COALESCE(NULLIF(trim(ie.purchase_date), ''), ie.created_at) DESC, ie.created_at DESC`
    );
    res.json(expenses);
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo listar gastos' });
  }
});

router.get('/expenses-dashboard', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    res.set('Cache-Control', 'no-store');
    res.json(buildExpenseDashboard(req.query || {}));
  } catch (err) {
    res.status(err.statusCode || 500).json({
      error: err.message || 'No se pudo cargar el panel de gastos',
    });
  }
});

router.put('/expenses', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { admin_password, updates, notes, requirement_id, purchase_date } = req.body || {};
    if (!verifyAdminPassword(admin_password)) {
      return res.status(403).json({ error: 'Contraseña de administrador incorrecta' });
    }
    const rows = Array.isArray(updates) ? updates : [];
    const hasPurchaseDate = purchase_date !== undefined && purchase_date !== null && String(purchase_date).trim() !== '';
    const hasNotes = notes !== undefined;
    if (!rows.length && !hasNotes && !hasPurchaseDate) {
      return res.status(400).json({ error: 'No hay cambios para guardar' });
    }

    let changed = 0;
    if (hasPurchaseDate) {
      const pd = parsePurchaseDateInput(purchase_date);
      if (!pd) {
        return res.status(400).json({ error: 'Fecha de compra inválida (use AAAA-MM-DD)' });
      }
      if (requirement_id) {
        runSql('UPDATE inventory_expenses SET purchase_date = ? WHERE requirement_id = ?', [pd, String(requirement_id)]);
        changed += 1;
      } else {
        rows.forEach((row) => {
          const id = String(row?.id || '').trim();
          if (!id) return;
          runSql('UPDATE inventory_expenses SET purchase_date = ? WHERE id = ?', [pd, id]);
          changed += 1;
        });
      }
    }
    rows.forEach((row) => {
      const id = String(row?.id || '').trim();
      if (!id) return;
      const existing = queryOne('SELECT * FROM inventory_expenses WHERE id = ?', [id]);
      if (!existing) return;

      const qty = row.quantity != null ? Number(row.quantity) : Number(existing.quantity || 0);
      const unitCost = row.unit_cost != null ? Number(row.unit_cost) : Number(existing.unit_cost || 0);
      if (!Number.isFinite(qty) || qty < 0) {
        throw new Error('Cantidad inválida en uno de los ítems');
      }
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        throw new Error('Precio unitario inválido en uno de los ítems');
      }
      const totalCost = Math.round(qty * unitCost * 100) / 100;

      runSql(
        `UPDATE inventory_expenses
         SET quantity = ?, unit_cost = ?, total_cost = ?
         WHERE id = ?`,
        [qty, unitCost, totalCost, id],
      );
      changed += 1;

      if (existing.requirement_id && existing.product_id) {
        runSql(
          `UPDATE inventory_requirement_items
           SET received_qty = ?, unit_cost = ?, total_cost = ?
           WHERE requirement_id = ? AND (product_id = ? OR insumo_id = ?)`,
          [qty, unitCost, totalCost, existing.requirement_id, existing.product_id, existing.product_id],
        );
      }
    });

    if (notes !== undefined) {
      if (requirement_id) {
        runSql(
          'UPDATE inventory_expenses SET notes = ? WHERE requirement_id = ?',
          [String(notes || ''), String(requirement_id)],
        );
      } else {
        rows.forEach((row) => {
          const id = String(row?.id || '').trim();
          if (id) runSql('UPDATE inventory_expenses SET notes = ? WHERE id = ?', [String(notes || ''), id]);
        });
      }
    }

    if (changed === 0 && !hasNotes && !hasPurchaseDate) {
      return res.status(400).json({ error: 'No se encontraron registros para actualizar' });
    }

    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'inventory.expenses.update',
      resourceType: 'inventory_expense',
      resourceId: requirement_id || rows[0]?.id || '',
      details: { updated_rows: changed },
    });

    emitInventoryUpdate({});
    res.json({ success: true, updated: changed });
  } catch (err) {
    res.status(err.message?.includes('inválid') ? 400 : 500).json({
      error: err.message || 'No se pudo actualizar el gasto',
    });
  }
});

router.post('/reconciliations', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { warehouse_id, notes, items } = req.body || {};
    if (!warehouse_id) return res.status(400).json({ error: 'Almacén es requerido para guardar el cuadre' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'No hay items para guardar en el cuadre' });

    const warehouse = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [warehouse_id]);
    if (!warehouse) return res.status(404).json({ error: 'Almacén no encontrado' });

    const parsedItems = [];
    items.forEach(rawItem => {
      if (!rawItem?.product_id) return;
      const countedStock = Number(rawItem.counted_stock);
      if (Number.isNaN(countedStock) || countedStock < 0) return;

      const product = queryOne('SELECT * FROM products WHERE id = ?', [rawItem.product_id]);
      if (!product) return;

      ensureLegacyStockDistribution(product.id, warehouse.id);
      let stockRow = getWarehouseStockRow(product.id, warehouse.id);
      if (!stockRow) {
        runSql(
          'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, 0, datetime(\'now\'))',
          [uuidv4(), product.id, warehouse.id]
        );
        stockRow = getWarehouseStockRow(product.id, warehouse.id);
      }
      if (!stockRow) return;

      const currentStock = Number(stockRow.quantity || 0);
      const difference = countedStock - currentStock;
      const unitCost = Number(rawItem.unit_cost || product.price || 0);
      const valuation = unitCost * countedStock;

      if (difference !== 0) {
        runSql(
          'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
          [countedStock, stockRow.id]
        );
        const previousTotalStock = Number(product.stock || 0);
        const newTotalStock = recalculateProductStock(product.id);
        runSql(
          'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [uuidv4(), product.id, difference, previousTotalStock, newTotalStock, `Cuadre de inventario [${warehouse.name}]`, req.user.id]
        );
      }

      parsedItems.push({
        product_id: product.id,
        product_name: product.name || rawItem.product_name || '',
        current_stock: currentStock,
        counted_stock: countedStock,
        difference,
        unit_cost: unitCost,
        valuation,
      });
    });

    if (parsedItems.length === 0) return res.status(400).json({ error: 'No hay items válidos para guardar en el cuadre' });

    const totalShortage = parsedItems
      .filter(item => item.difference < 0)
      .reduce((sum, item) => sum + Math.abs(item.difference), 0);
    const totalSurplus = parsedItems
      .filter(item => item.difference > 0)
      .reduce((sum, item) => sum + item.difference, 0);

    const reconciliationId = uuidv4();
    runSql(
      `INSERT INTO inventory_reconciliations
      (id, warehouse_id, warehouse_name, notes, total_items, total_shortage, total_surplus, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reconciliationId,
        warehouse.id,
        warehouse.name,
        notes || '',
        parsedItems.length,
        totalShortage,
        totalSurplus,
        req.user.id,
      ]
    );

    parsedItems.forEach(item => {
      runSql(
        `INSERT INTO inventory_reconciliation_items
        (id, reconciliation_id, product_id, product_name, current_stock, counted_stock, difference, unit_cost, valuation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          reconciliationId,
          item.product_id,
          item.product_name,
          item.current_stock,
          item.counted_stock,
          item.difference,
          item.unit_cost,
          item.valuation,
        ]
      );
    });

    res.status(201).json({
      id: reconciliationId,
      warehouse_id: warehouse.id,
      warehouse_name: warehouse.name,
      total_items: parsedItems.length,
      total_shortage: totalShortage,
      total_surplus: totalSurplus,
      created_at: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo guardar el cuadre de almacén' });
  }
});

router.get('/reconciliations', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { warehouse_id } = req.query;
    let sql = `
      SELECT *
      FROM inventory_reconciliations
      WHERE 1=1
    `;
    const params = [];
    if (warehouse_id) {
      sql += ' AND warehouse_id = ?';
      params.push(warehouse_id);
    }
    sql += ' ORDER BY created_at DESC LIMIT 50';
    const reconciliations = queryAll(sql, params);

    const enriched = reconciliations.map(rec => {
      const items = queryAll(
        `SELECT *
         FROM inventory_reconciliation_items
         WHERE reconciliation_id = ?
         ORDER BY product_name ASC`,
        [rec.id]
      );
      return { ...rec, items };
    });

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo listar los cuadres' });
  }
});

router.put('/warehouse-adjust/:product_id', authenticateToken, requireRole('admin'), (req, res) => {
  ensureWarehouseTables();
  const { warehouse_id, quantity_change, reason } = req.body;
  if (!warehouse_id) return res.status(400).json({ error: 'Almacén es requerido' });
  if (quantity_change === undefined || Number.isNaN(Number(quantity_change))) {
    return res.status(400).json({ error: 'Cantidad inválida' });
  }
  const delta = Number(quantity_change);
  if (delta === 0) return res.status(400).json({ error: 'Cantidad inválida' });

  const product = queryOne('SELECT * FROM products WHERE id = ?', [req.params.product_id]);
  if (!product) return res.status(404).json({ error: 'Producto no encontrado' });

  const warehouse = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [warehouse_id]);
  if (!warehouse) return res.status(404).json({ error: 'Almacén no encontrado' });

  ensureLegacyStockDistribution(req.params.product_id, warehouse_id);
  let stockRow = getWarehouseStockRow(req.params.product_id, warehouse_id);
  if (!stockRow) {
    runSql(
      'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, 0, datetime(\'now\'))',
      [uuidv4(), req.params.product_id, warehouse_id]
    );
    stockRow = getWarehouseStockRow(req.params.product_id, warehouse_id);
  }

  const previousWarehouseStock = Number(stockRow.quantity || 0);
  const newWarehouseStock = previousWarehouseStock + delta;
  if (newWarehouseStock < 0) return res.status(400).json({ error: 'Stock insuficiente en el almacén seleccionado' });

  runSql(
    'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
    [newWarehouseStock, stockRow.id]
  );

  const previousTotalStock = Number(product.stock || 0);
  const newTotalStock = recalculateProductStock(req.params.product_id);

  const movementReason = `${reason || 'Ajuste de almacén'} [${warehouse.name}]`;
  runSql(
    'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [uuidv4(), req.params.product_id, delta, previousTotalStock, newTotalStock, movementReason, req.user.id]
  );

  res.json({
    product_id: req.params.product_id,
    warehouse_id,
    warehouse_name: warehouse.name,
    previous_warehouse_stock: previousWarehouseStock,
    new_warehouse_stock: newWarehouseStock,
    previous_total_stock: previousTotalStock,
    new_total_stock: newTotalStock,
  });
});

router.post('/warehouse-move', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const { product_id, from_warehouse_id, to_warehouse_id, quantity } = req.body || {};
    const qtyRaw = Number(quantity);
    const qty = Math.floor(qtyRaw);
    if (!product_id || !from_warehouse_id || !to_warehouse_id) {
      return res.status(400).json({ error: 'Producto, origen y destino son requeridos' });
    }
    if (!Number.isFinite(qtyRaw) || qtyRaw !== qty || qty <= 0) {
      return res.status(400).json({ error: 'La cantidad debe ser un entero mayor a 0' });
    }
    if (String(from_warehouse_id) === String(to_warehouse_id)) {
      return res.status(400).json({ error: 'El almacén de destino debe ser distinto al de origen' });
    }

    const product = queryOne('SELECT * FROM products WHERE id = ? AND is_active = 1', [product_id]);
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });

    const fromWh = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [from_warehouse_id]);
    const toWh = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [to_warehouse_id]);
    if (!fromWh || !toWh) return res.status(404).json({ error: 'Almacén no encontrado' });
    if (warehouseIsInsumos(fromWh) || warehouseIsInsumos(toWh)) {
      return res.status(400).json({ error: 'El traslado de productos es entre almacenes de productos' });
    }

    const result = withTransaction((tx) => {
      const rows = tx.queryAll('SELECT * FROM inventory_warehouse_stocks WHERE product_id = ?', [product_id]);
      if (rows.length === 0) {
        const legacy = Number(product.stock || 0);
        if (legacy > 0) {
          tx.run(
            'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime(\'now\'))',
            [uuidv4(), product_id, from_warehouse_id, legacy]
          );
        }
      }
      const source = tx.queryOne(
        'SELECT * FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?',
        [product_id, from_warehouse_id]
      );
      const available = Number(source?.quantity || 0);
      if (!source || available < qty) {
        const err = new Error('Stock insuficiente en el almacén de origen');
        err.status = 400;
        throw err;
      }
      const left = available - qty;
      tx.run(
        'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
        [left, source.id]
      );
      const dest = tx.queryOne(
        'SELECT * FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?',
        [product_id, to_warehouse_id]
      );
      if (dest) {
        tx.run(
          'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
          [Number(dest.quantity || 0) + qty, dest.id]
        );
      } else {
        tx.run(
          'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime(\'now\'))',
          [uuidv4(), product_id, to_warehouse_id, qty]
        );
      }
      if (left <= 0 && String(product.stock_warehouse_id || '') === String(from_warehouse_id)) {
        tx.run('UPDATE products SET stock_warehouse_id = ? WHERE id = ?', [to_warehouse_id, product_id]);
      }
      const sum = tx.queryOne(
        'SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_warehouse_stocks WHERE product_id = ?',
        [product_id]
      );
      const total = Number(sum?.total || 0);
      const previousTotal = Number(product.stock || 0);
      tx.run("UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ?", [total, product_id]);
      tx.run(
        'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          uuidv4(),
          product_id,
          0,
          previousTotal,
          total,
          `Traslado ${qty} de ${fromWh.name} a ${toWh.name}`,
          req.user.id,
        ]
      );
      return {
        moved: qty,
        from_remaining: left,
        previous_total: previousTotal,
        new_total: total,
      };
    });

    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'inventory.warehouse_move',
      resourceType: 'product',
      resourceId: product_id,
      details: {
        from_warehouse_id,
        to_warehouse_id,
        from_name: fromWh.name,
        to_name: toWh.name,
        quantity: qty,
      },
    });
    emitInventoryUpdate({ productId: product_id });
    res.json({
      success: true,
      product_id,
      from_warehouse_id,
      to_warehouse_id,
      from_name: fromWh.name,
      to_name: toWh.name,
      quantity: qty,
      ...result,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'No se pudo mover el producto' });
  }
});

router.post('/warehouse-stock', authenticateToken, requireRole('admin'), (req, res) => {
  ensureWarehouseTables();
  const { product_id, warehouse_id, quantity } = req.body;
  if (!product_id || !warehouse_id) return res.status(400).json({ error: 'Producto y almacén son requeridos' });
  if (quantity === undefined || Number.isNaN(Number(quantity)) || Number(quantity) < 0) {
    return res.status(400).json({ error: 'Cantidad inválida' });
  }
  const product = queryOne('SELECT * FROM products WHERE id = ?', [product_id]);
  if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
  const warehouse = queryOne('SELECT * FROM warehouse_locations WHERE id = ? AND is_active = 1', [warehouse_id]);
  if (!warehouse) return res.status(404).json({ error: 'Almacén no encontrado' });

  ensureLegacyStockDistribution(product_id, warehouse_id);
  const existing = getWarehouseStockRow(product_id, warehouse_id);
  if (existing) {
    runSql(
      'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
      [Number(quantity), existing.id]
    );
  } else {
    runSql(
      'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?, datetime(\'now\'))',
      [uuidv4(), product_id, warehouse_id, Number(quantity)]
    );
  }
  const total = recalculateProductStock(product_id);
  res.json({ success: true, product_id, warehouse_id, quantity: Number(quantity), total_stock: total });
});

router.post('/suppliers', authenticateToken, requireRole('admin'), (req, res) => {
  try {
    ensureWarehouseTables();
    const data = cleanSupplierInput(req.body);
    const error = validateSupplier(data);
    if (error) return res.status(400).json({ error });
    const restaurant = queryOne('SELECT id FROM restaurants LIMIT 1');
    const id = uuidv4();
    runSql(
      `INSERT INTO suppliers (id, name, legal_name, tax_id, contact_name, phone, email, address, payment_term, credit_days, notes, restaurant_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, data.name, data.legal_name, data.tax_id, data.contact_name, data.phone, data.email, data.address,
        data.payment_term, data.credit_days, data.notes, restaurant?.id]
    );
    logAudit({
      actorUserId: req.user.id,
      actorName: req.user.full_name || req.user.username || '',
      action: 'supplier.create',
      resourceType: 'supplier',
      resourceId: id,
      details: { name: data.name },
    });
    res.status(201).json(queryOne('SELECT * FROM suppliers WHERE id = ?', [id]));
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo crear el proveedor' });
  }
});

router.post('/purchase-orders', authenticateToken, requireRole('admin'), (req, res) => {
  const { supplier_id, items, notes } = req.body;
  if (!items || items.length === 0) return res.status(400).json({ error: 'Debe incluir al menos un producto' });

  const restaurant = queryOne('SELECT id FROM restaurants LIMIT 1');
  const id = uuidv4();
  let total = 0;
  const orderItems = items.map(item => { const subtotal = item.quantity * item.unit_cost; total += subtotal; return { id: uuidv4(), purchase_order_id: id, ...item, subtotal }; });

  runSql('INSERT INTO purchase_orders (id, supplier_id, restaurant_id, total, notes) VALUES (?, ?, ?, ?, ?)', [id, supplier_id, restaurant?.id, total, notes || '']);
  orderItems.forEach(item => runSql('INSERT INTO purchase_order_items (id, purchase_order_id, product_id, product_name, quantity, unit_cost, subtotal) VALUES (?, ?, ?, ?, ?, ?, ?)', [item.id, item.purchase_order_id, item.product_id, item.product_name, item.quantity, item.unit_cost, item.subtotal]));
  res.status(201).json({ id, total, items: orderItems });
});

router.put('/purchase-orders/:id/receive', authenticateToken, requireRole('admin'), (req, res) => {
  ensureWarehouseTables();
  const po = queryOne('SELECT * FROM purchase_orders WHERE id = ?', [req.params.id]);
  if (!po) return res.status(404).json({ error: 'Orden de compra no encontrada' });
  if (po.status === 'received') return res.status(409).json({ error: 'La orden de compra ya fue recepcionada' });
  if (po.status === 'cancelled') return res.status(400).json({ error: 'No puedes recepcionar una orden cancelada' });

  const items = queryAll('SELECT * FROM purchase_order_items WHERE purchase_order_id = ?', [req.params.id]);
  const principal = getWarehouseByName('Almacen Principal')
    || queryOne('SELECT * FROM warehouse_locations WHERE is_active = 1 ORDER BY name LIMIT 1');
  if (!principal) return res.status(400).json({ error: 'No hay almacenes activos para recepcionar la compra' });
  const purchaseDate = resolvePurchaseDate(req.body?.purchase_date);
  try {
    withTransaction((tx) => {
      items.forEach((item) => {
        if (!item.product_id) return;
        const qty = Number(item.quantity || 0);
        const unitCost = Number(item.unit_cost || 0);
        if (qty <= 0) return;
        const product = tx.queryOne('SELECT * FROM products WHERE id = ?', [item.product_id]);
        if (!product) return;

        const stockRows = tx.queryAll('SELECT * FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?', [item.product_id, principal.id]);
        if (!stockRows.length) {
          tx.run(
            'INSERT INTO inventory_warehouse_stocks (id, product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, 0, datetime(\'now\'))',
            [uuidv4(), item.product_id, principal.id]
          );
        }
        const row = tx.queryOne('SELECT * FROM inventory_warehouse_stocks WHERE product_id = ? AND warehouse_id = ?', [item.product_id, principal.id]);
        const previousWarehouseStock = Number(row?.quantity || 0);
        const newWarehouseStock = previousWarehouseStock + qty;
        tx.run(
          'UPDATE inventory_warehouse_stocks SET quantity = ?, updated_at = datetime(\'now\') WHERE id = ?',
          [newWarehouseStock, row.id]
        );
        const sum = tx.queryOne('SELECT COALESCE(SUM(quantity), 0) as total FROM inventory_warehouse_stocks WHERE product_id = ?', [item.product_id]);
        const previousTotal = Number(product.stock || 0);
        const newTotal = Number(sum?.total || 0);
        tx.run('UPDATE products SET stock = ?, updated_at = datetime(\'now\') WHERE id = ?', [newTotal, item.product_id]);
        tx.run(
          'INSERT INTO inventory_logs (id, product_id, quantity_change, previous_stock, new_stock, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [uuidv4(), item.product_id, qty, previousTotal, newTotal, `Recepción OC ${req.params.id.slice(0, 8)} [${principal.name}]`, req.user.id]
        );
        tx.run(
          `INSERT INTO inventory_expenses (id, requirement_id, product_id, warehouse_id, quantity, unit_cost, total_cost, notes, created_by, purchase_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [uuidv4(), '', item.product_id, principal.id, qty, unitCost, qty * unitCost, `Recepción de orden de compra ${req.params.id}`, req.user.id, purchaseDate]
        );
      });
      tx.run("UPDATE purchase_orders SET status = 'received' WHERE id = ? AND status = 'pending'", [req.params.id]);
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'No se pudo recepcionar la orden de compra' });
  }
  const updated = queryOne('SELECT status FROM purchase_orders WHERE id = ?', [req.params.id]);
  if (updated?.status !== 'received') return res.status(409).json({ error: 'No se pudo marcar la recepción de forma idempotente' });
  logAudit({
    actorUserId: req.user.id,
    actorName: req.user.full_name || req.user.username || '',
    action: 'purchase_order.receive',
    resourceType: 'purchase_order',
    resourceId: req.params.id,
    details: { item_count: items.length },
  });
  emitInventoryUpdate({});
  res.json({ success: true, status: 'received' });
});

module.exports = router;
