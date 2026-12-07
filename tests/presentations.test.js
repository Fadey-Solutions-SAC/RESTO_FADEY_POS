/**
 * Presentaciones de compra (Fase 4, punto 14): se compra en caja/saco y el inventario sigue en su unidad.
 * Correr: npm run test:unit
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');

let server;
let api;
let cajaId;

before(async () => {
  server = await startTestServer();
  api = server.api;
});

after(async () => {
  if (server) await server.stop();
});

async function stockOf(productId) {
  const res = await api('GET', `/products/${productId}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return Number(res.data.stock);
}

test('crear presentación y rechazar nombre repetido o contenido inválido', async () => {
  const created = await api('POST', '/inventory/presentations', { item_id: 'p-gaseosa', name: 'Caja', factor: 12 });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.factor, 12);
  cajaId = created.data.id;

  const dup = await api('POST', '/inventory/presentations', { item_id: 'p-gaseosa', name: 'caja', factor: 6 });
  assert.equal(dup.status, 409);

  const bad = await api('POST', '/inventory/presentations', { item_id: 'p-gaseosa', name: 'Pack', factor: 0 });
  assert.equal(bad.status, 400);

  const missing = await api('POST', '/inventory/presentations', { item_id: 'no-existe', name: 'Caja', factor: 12 });
  assert.equal(missing.status, 404);

  const list = await api('GET', '/inventory/presentations?item_ids=p-gaseosa,p-agua');
  assert.equal(list.status, 200);
  assert.equal(list.data.items['p-gaseosa'].presentations.length, 1);
  assert.equal(list.data.items['p-gaseosa'].default_presentation_id, '', 'aún no se compró en caja');
  assert.deepEqual(list.data.items['p-agua'].presentations, []);
});

test('recibir 3 cajas ×12 a 25,20 suma 36 und a 2,10 y recuerda la presentación', async () => {
  const stockBefore = await stockOf('p-gaseosa');
  const req = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-gaseosa', quantity: 36 }] });
  assert.equal(req.status, 201, JSON.stringify(req.data));

  const received = await api('POST', '/inventory/receptions/receive', {
    requirement_id: req.data.id,
    supplier_name: 'Distribuidora',
    pay_mode: 'credit',
    delivery_key: 'k-presentacion-1',
    items: [{
      product_id: 'p-gaseosa',
      // El cliente manda la base, pero el servidor recalcula desde la presentación.
      quantity: 1,
      unit_cost: 1,
      presentation_id: cajaId,
      presentation_qty: 3,
      presentation_cost: 25.2,
    }],
  });
  assert.equal(received.status, 200, JSON.stringify(received.data));

  assert.equal(await stockOf('p-gaseosa'), stockBefore + 36);

  const latest = await api('GET', `/inventory/requirements/latest?id=${encodeURIComponent(req.data.id)}`);
  assert.equal(latest.data.status, 'received', 'llegaron las 36 und pedidas');

  const hist = await api('GET', '/inventory/purchases/cost-history/p-gaseosa');
  assert.equal(hist.status, 200);
  const row = hist.data.rows[0];
  assert.equal(row.quantity, 36);
  assert.equal(row.unit_cost, 2.1);
  assert.equal(row.total, 75.6);
  assert.equal(row.presentation_name, 'Caja');
  assert.equal(row.presentation_qty, 3);

  const list = await api('GET', '/inventory/presentations?item_ids=p-gaseosa');
  assert.equal(list.data.items['p-gaseosa'].default_presentation_id, cajaId);
});

test('una presentación de otro producto o inexistente se rechaza', async () => {
  const req = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-agua', quantity: 5 }] });
  assert.equal(req.status, 201, JSON.stringify(req.data));
  const stockBefore = await stockOf('p-agua');
  const res = await api('POST', '/inventory/receptions/receive', {
    requirement_id: req.data.id,
    supplier_name: 'Distribuidora',
    pay_mode: 'credit',
    delivery_key: 'k-presentacion-2',
    items: [{ product_id: 'p-agua', quantity: 5, unit_cost: 1, presentation_id: cajaId, presentation_qty: 1, presentation_cost: 12 }],
  });
  assert.notEqual(res.status, 200);
  assert.equal(await stockOf('p-agua'), stockBefore, 'no entró nada al stock');
});

test('borrar la presentación la quita de la lista y deja de ser la predeterminada', async () => {
  const del = await api('DELETE', `/inventory/presentations/${cajaId}`);
  assert.equal(del.status, 200, JSON.stringify(del.data));
  const list = await api('GET', '/inventory/presentations?item_ids=p-gaseosa');
  assert.deepEqual(list.data.items['p-gaseosa'].presentations, []);
  assert.equal(list.data.items['p-gaseosa'].default_presentation_id, '');
});
