/**
 * Flujos de dinero de punta a punta contra el servidor real (base temporal):
 * caja (apertura, egreso, cierre), recepción con pago al proveedor, pago de la deuda y cobro de una venta.
 * Correr: npm run test:unit
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');

let server;
let api;
let stationId = '';

before(async () => {
  server = await startTestServer();
  api = server.api;
});

after(async () => {
  if (server) await server.stop();
});

function money(n) {
  return Math.round(Number(n) * 100) / 100;
}

test('caja: abre con monto inicial y no permite monto negativo', async () => {
  const stations = await api('GET', '/pos/caja-stations');
  assert.equal(stations.status, 200, JSON.stringify(stations.data));
  const station = stations.data.stations[0];
  assert.ok(station, 'hay al menos una caja activa');
  stationId = station.id;

  const bad = await api('POST', '/pos/open-register', { opening_amount: -5, caja_station_id: stationId });
  assert.equal(bad.status, 400);

  const opened = await api('POST', '/pos/open-register', { opening_amount: 100, caja_station_id: stationId });
  assert.ok([200, 201].includes(opened.status), JSON.stringify(opened.data));
  assert.equal(money(opened.data.opening_amount), 100);

  const again = await api('POST', '/pos/open-register', { opening_amount: 50, caja_station_id: stationId });
  assert.equal(again.data.already_open, true, 'una segunda apertura devuelve la caja ya abierta');
});

test('caja: egreso manual queda registrado y rechaza montos inválidos', async () => {
  const bad = await api('POST', '/pos/movements', { type: 'expense', amount: 0, concept: 'x' });
  assert.equal(bad.status, 400);
  const ok = await api('POST', '/pos/movements', { type: 'expense', amount: 12.5, concept: 'Hielo' });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(money(ok.data.amount), 12.5);
});

let receivedRequirementId = '';

test('recepción: genera requerimiento, recibe con adelanto en efectivo y suma stock', async () => {
  const created = await api('POST', '/inventory/requirements', {
    items: [
      { product_id: 'p-gaseosa', quantity: 6, reason: 'Stock bajo' },
      { product_id: 'p-agua', quantity: 12 },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const requirementId = created.data.id;

  const noCost = await api('POST', '/inventory/receptions/receive', {
    requirement_id: requirementId,
    items: [{ product_id: 'p-gaseosa', quantity: 6, unit_cost: 0 }],
  });
  assert.equal(noCost.status, 500);
  assert.match(noCost.data.error, /costo de compra mayor a 0/);

  const received = await api('POST', '/inventory/receptions/receive', {
    requirement_id: requirementId,
    supplier_name: 'Distribuidora Prueba',
    document_number: 'F001-123',
    pay_mode: 'partial',
    pay_amount: 20,
    pay_method: 'cash',
    items: [
      { product_id: 'p-gaseosa', quantity: 6, unit_cost: 2.5, sale_price: 6 },
      { product_id: 'p-agua', quantity: 12, unit_cost: 1.2 },
    ],
  });
  assert.equal(received.status, 200, JSON.stringify(received.data));
  assert.equal(money(received.data.total_expense), 29.4);

  const again = await api('POST', '/inventory/receptions/receive', {
    requirement_id: requirementId,
    items: [{ product_id: 'p-gaseosa', quantity: 6, unit_cost: 2.5 }],
  });
  assert.equal(again.data.already_received, true, 'doble clic no vuelve a sumar stock');

  const products = await api('GET', '/products?include_inactive=1');
  const list = Array.isArray(products.data) ? products.data : (products.data?.products || []);
  const gaseosa = list.find((p) => p.id === 'p-gaseosa');
  const agua = list.find((p) => p.id === 'p-agua');
  assert.ok(gaseosa && agua, 'los productos de prueba existen');
  assert.equal(Number(gaseosa.stock), 16);
  assert.equal(Number(agua.stock), 12);
  assert.equal(money(gaseosa.price), 6, 'el precio de venta se corrige en la recepción');

  receivedRequirementId = requirementId;
});

test('pago a proveedor: la deuda es el total menos el adelanto y no se puede pagar de más', async () => {
  const payables = await api('GET', '/inventory/payables');
  assert.equal(payables.status, 200, JSON.stringify(payables.data));
  const row = payables.data.payables.find((p) => p.id === receivedRequirementId);
  assert.ok(row, 'la compra con saldo aparece en pagos pendientes');
  assert.equal(money(row.debt), 9.4);
  assert.equal(money(payables.data.total_debt), 9.4);

  const over = await api('POST', `/inventory/payables/${receivedRequirementId}/pay`, { amount: 10, method: 'cash' });
  assert.equal(over.status, 400);

  const part = await api('POST', `/inventory/payables/${receivedRequirementId}/pay`, { amount: 4.4, method: 'transfer' });
  assert.equal(part.status, 200, JSON.stringify(part.data));
  assert.equal(money(part.data.debt), 5);
  assert.equal(part.data.cash_registered, false, 'una transferencia no sale de la caja');

  const rest = await api('POST', `/inventory/payables/${receivedRequirementId}/pay`, { amount: 5, method: 'cash' });
  assert.equal(rest.status, 200, JSON.stringify(rest.data));
  assert.equal(money(rest.data.debt), 0);
  assert.equal(rest.data.cash_registered, true, 'el efectivo sale de la caja abierta');

  const paid = await api('POST', `/inventory/payables/${receivedRequirementId}/pay`, { amount: 1, method: 'cash' });
  assert.equal(paid.status, 409, 'una compra pagada no acepta más pagos');

  const after = await api('GET', '/inventory/payables');
  assert.ok(!after.data.payables.some((p) => p.id === receivedRequirementId));
});

test('venta: cobro en efectivo con el precio nuevo y sin cobrar dos veces', async () => {
  const order = await api('POST', '/orders', { type: 'takeaway', items: [{ product_id: 'p-gaseosa', quantity: 2 }] });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(money(order.data.total), 12, 'usa el precio de venta corregido en la recepción (6 × 2)');

  const paid = await api('POST', '/pos/checkout-table', { order_ids: [order.data.id], payment_method: 'efectivo' });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  const row = paid.data.orders.find((o) => o.id === order.data.id);
  assert.equal(row.payment_status, 'paid');
  assert.ok(row.sale_document_number, 'queda con número de nota de venta');

  // Doble clic en Cobrar: responde igual, con el mismo comprobante, y la caja lo cuenta una sola vez (ver cierre).
  const twice = await api('POST', '/pos/checkout-table', { order_ids: [order.data.id], payment_method: 'efectivo' });
  assert.equal(twice.status, 200, JSON.stringify(twice.data));
  const again = twice.data.orders.find((o) => o.id === order.data.id);
  assert.equal(again.sale_document_number, row.sale_document_number, 'no genera otro comprobante');

  const register = await api('GET', '/pos/current-register');
  assert.equal(money(register.data.total_cash), 12, 'la venta suma una sola vez en efectivo');
});

test('caja: el cierre suma ventas en efectivo, resta egresos y calcula la diferencia', async () => {
  // 100 inicial + 12 venta − 12,50 hielo − 20 adelanto − 5 pago al proveedor = 74,50
  const closed = await api('POST', '/pos/close-register', { closing_amount: 72 });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  assert.ok(closed.data.closed_at, 'la caja queda cerrada');
  assert.equal(money(closed.data.closing_amount), 72);
  const arqueo = JSON.parse(closed.data.arqueo_data || '{}');
  assert.equal(money(arqueo.expected_cash), 74.5);
  assert.equal(money(arqueo.counted_cash), 72);
  assert.equal(money(arqueo.difference), -2.5);

  const none = await api('POST', '/pos/close-register', { closing_amount: 0 });
  assert.equal(none.status, 400, 'no se cierra una caja que no está abierta');
});
