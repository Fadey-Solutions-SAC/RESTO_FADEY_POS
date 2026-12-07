/**
 * Compras por proveedor y cambios de costo (Fase 4, punto 16) contra el servidor real con base temporal.
 * Correr: npm run test:unit
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');

let server;
let api;

before(async () => {
  server = await startTestServer();
  api = server.api;
});

after(async () => {
  if (server) await server.stop();
});

function dayKey(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

async function buy({ supplier, date, lines }) {
  const created = await api('POST', '/inventory/requirements', {
    items: lines.map((l) => ({ product_id: l.id, quantity: l.qty })),
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const received = await api('POST', '/inventory/receptions/receive', {
    requirement_id: created.data.id,
    supplier_name: supplier,
    purchase_date: date,
    pay_mode: 'credit',
    delivery_key: `k-${created.data.id}`,
    items: lines.map((l) => ({ product_id: l.id, quantity: l.qty, unit_cost: l.cost })),
  });
  assert.equal(received.status, 200, JSON.stringify(received.data));
  return created.data.id;
}

test('informe: total, periodo anterior, proveedores y alza de costo', async () => {
  // Hace 40 días (periodo anterior de 30): gaseosa a 2,00.
  await buy({ supplier: 'Proveedor Viejo', date: dayKey(-40), lines: [{ id: 'p-gaseosa', qty: 10, cost: 2 }] });
  // En el periodo: gaseosa sube a 2,30 con otro proveedor; agua sin cambio.
  await buy({ supplier: 'Proveedor Nuevo', date: dayKey(-3), lines: [{ id: 'p-gaseosa', qty: 10, cost: 2.3 }, { id: 'p-agua', qty: 5, cost: 1 }] });
  await buy({ supplier: 'Proveedor Viejo', date: dayKey(-1), lines: [{ id: 'p-agua', qty: 5, cost: 1 }] });

  const res = await api('GET', `/inventory/purchases/report?from=${dayKey(-29)}&to=${dayKey(0)}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const r = res.data;
  assert.equal(r.total, 33, '23 + 5 + 5');
  assert.equal(r.previous_total, 20);
  assert.equal(r.change_vs_previous, 65);
  assert.equal(r.purchases, 2);
  assert.equal(r.suppliers_count, 2);
  assert.equal(r.period_debt, 33, 'todo quedó a crédito');

  const nuevo = r.suppliers.find((s) => s.name === 'Proveedor Nuevo');
  assert.equal(nuevo.total, 28);
  assert.equal(nuevo.share, 84.8);
  assert.equal(nuevo.purchases, 1);
  assert.equal(r.suppliers[0].name, 'Proveedor Nuevo', 'ordenado de mayor a menor');

  assert.equal(r.cost_changes.length, 1, 'el agua no cambió de costo');
  const g = r.cost_changes[0];
  assert.equal(g.product_id, 'p-gaseosa');
  assert.equal(g.before, 2);
  assert.equal(g.now, 2.3);
  assert.equal(g.change_pct, 15);
  assert.equal(g.supplier_name, 'Proveedor Nuevo');
  assert.equal(r.rises_count, 1);
});

test('una bajada de costo aparece pero no cuenta como alza', async () => {
  await buy({ supplier: 'Proveedor Nuevo', date: dayKey(0), lines: [{ id: 'p-agua', qty: 5, cost: 0.9 }] });
  const res = await api('GET', `/inventory/purchases/report?from=${dayKey(-29)}&to=${dayKey(0)}`);
  const agua = res.data.cost_changes.find((c) => c.product_id === 'p-agua');
  assert.equal(agua.change_pct, -10);
  assert.equal(res.data.rises_count, 1);
  assert.equal(res.data.cost_changes[res.data.cost_changes.length - 1].product_id, 'p-agua', 'las bajadas van al final');
});

test('historial de costos de un producto, del más reciente al más antiguo', async () => {
  const res = await api('GET', '/inventory/purchases/cost-history/p-gaseosa');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.rows.map((r) => r.unit_cost), [2.3, 2]);
  assert.equal(res.data.rows[0].supplier_name, 'Proveedor Nuevo');
  assert.equal(res.data.rows[1].day, dayKey(-40));
});

test('Recepción recibe el costo de la compra anterior para avisar alzas', async () => {
  const created = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-gaseosa', quantity: 3 }] });
  const detail = await api('GET', `/inventory/requirements/latest?id=${created.data.id}`);
  const item = detail.data.items.find((i) => i.product_id === 'p-gaseosa');
  assert.equal(Number(item.prev_cost), 2.3);
});

test('fechas inválidas: inicio después del fin', async () => {
  const res = await api('GET', `/inventory/purchases/report?from=${dayKey(0)}&to=${dayKey(-5)}`);
  assert.equal(res.status, 400);
});
