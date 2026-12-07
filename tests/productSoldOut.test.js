/**
 * Producto «Agotado»: no se puede agregar a una cuenta; lo ya pedido se queda.
 * Correr: npm run test:unit
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');

let server;
let api;
let orderId;

before(async () => {
  server = await startTestServer();
  api = server.api;
});

after(async () => {
  if (server) await server.stop();
});

test('pedido con el producto antes de agotarse', async () => {
  const order = await api('POST', '/orders', { type: 'takeaway', items: [{ product_id: 'p-gaseosa', quantity: 1 }] });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  orderId = order.data.id;
});

test('marcar agotado lo lista y frena pedidos nuevos', async () => {
  const mark = await api('POST', '/products/p-gaseosa/sold-out', { sold_out: true });
  assert.equal(mark.status, 200, JSON.stringify(mark.data));
  assert.ok(mark.data.sold_out_at);
  assert.equal(mark.data.sold_out_by, 'Admin Prueba');

  const list = await api('GET', '/products/sold-out');
  assert.deepEqual(list.data.map((p) => p.id), ['p-gaseosa']);

  const blocked = await api('POST', '/orders', { type: 'takeaway', items: [{ product_id: 'p-gaseosa', quantity: 1 }] });
  assert.equal(blocked.status >= 400, true);
  assert.match(JSON.stringify(blocked.data), /agotado/i);
});

test('modificar pedido: se mantiene lo pedido, pero no se puede subir', async () => {
  const keep = await api('PUT', `/orders/${orderId}/lines`, { items: [{ product_id: 'p-gaseosa', quantity: 1 }] });
  assert.equal(keep.status, 200, JSON.stringify(keep.data));
  const more = await api('PUT', `/orders/${orderId}/lines`, { items: [{ product_id: 'p-gaseosa', quantity: 2 }] });
  assert.equal(more.status >= 400, true);
  assert.match(JSON.stringify(more.data), /agotado/i);
});

test('quitar agotado vuelve a permitir pedirlo', async () => {
  const clear = await api('POST', '/products/p-gaseosa/sold-out', { sold_out: false });
  assert.equal(clear.status, 200);
  assert.equal(clear.data.sold_out_at, '');
  const list = await api('GET', '/products/sold-out');
  assert.equal(list.data.length, 0);
  const ok = await api('POST', '/orders', { type: 'takeaway', items: [{ product_id: 'p-gaseosa', quantity: 1 }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
});
