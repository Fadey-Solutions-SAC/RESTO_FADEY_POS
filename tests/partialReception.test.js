/**
 * Pedidos por recibir y recepción parcial (Fase 4, punto 13) contra el servidor real con base temporal.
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

function money(n) {
  return Math.round(Number(n) * 100) / 100;
}

async function stockOf(id) {
  const res = await api('GET', '/products?include_inactive=1');
  const list = Array.isArray(res.data) ? res.data : (res.data?.products || []);
  return Number(list.find((p) => p.id === id)?.stock);
}

async function openList() {
  const res = await api('GET', '/inventory/requirements/open');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

let orderA = '';
let orderB = '';

test('varios pedidos quedan abiertos a la vez', async () => {
  const a = await api('POST', '/inventory/requirements', {
    items: [{ product_id: 'p-gaseosa', quantity: 10 }, { product_id: 'p-agua', quantity: 5 }],
  });
  const b = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-agua', quantity: 8 }] });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  orderA = a.data.id;
  orderB = b.data.id;
  const data = await openList();
  const ids = data.requirements.map((r) => r.id);
  assert.ok(ids.includes(orderA) && ids.includes(orderB), 'generar uno nuevo no borra el anterior');
  assert.equal(data.open_count, 2);
  assert.equal(data.partial_count, 0);
});

test('primera entrega parcial: el pedido queda Parcial y la deuda es solo lo recibido', async () => {
  const before = await stockOf('p-gaseosa');
  const body = {
    requirement_id: orderA,
    supplier_name: 'Proveedor Parcial',
    pay_mode: 'credit',
    delivery_key: 'entrega-a-1',
    items: [{ product_id: 'p-gaseosa', quantity: 4, unit_cost: 2 }],
  };
  const first = await api('POST', '/inventory/receptions/receive', body);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.status, 'partial');
  assert.equal(first.data.missing_lines, 2, 'faltan 6 gaseosas y las 5 aguas');
  assert.equal(money(first.data.pending_amount), 8);

  const retry = await api('POST', '/inventory/receptions/receive', body);
  assert.equal(retry.data.already_received, true, 'reintentar la misma entrega no suma dos veces');
  assert.equal(await stockOf('p-gaseosa'), before + 4);

  const data = await openList();
  const row = data.requirements.find((r) => r.id === orderA);
  assert.equal(row.status, 'partial');
  assert.equal(row.deliveries, 1);
  assert.equal(row.progress, 27, '4 de 15 unidades');
  assert.equal(data.partial_count, 1);

  const detail = await api('GET', `/inventory/requirements/latest?id=${orderA}`);
  const gaseosa = detail.data.items.find((i) => i.product_id === 'p-gaseosa');
  assert.equal(Number(gaseosa.received_qty), 4);
  assert.equal(detail.data.supplier_name, 'Proveedor Parcial');
});

test('segunda entrega completa el pedido y la deuda se acumula', async () => {
  const second = await api('POST', '/inventory/receptions/receive', {
    requirement_id: orderA,
    pay_mode: 'credit',
    delivery_key: 'entrega-a-2',
    items: [
      { product_id: 'p-gaseosa', quantity: 6, unit_cost: 2 },
      { product_id: 'p-agua', quantity: 5, unit_cost: 1 },
    ],
  });
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.equal(second.data.status, 'received');
  assert.equal(second.data.missing_lines, 0);

  const data = await openList();
  assert.ok(!data.requirements.some((r) => r.id === orderA), 'un pedido completo sale de la lista');

  const payables = await api('GET', '/inventory/payables');
  const row = payables.data.payables.find((p) => p.id === orderA);
  assert.equal(money(row.debt), 25, '8 de la primera entrega + 17 de la segunda');
  assert.equal(row.supplier_name, 'Proveedor Parcial', 'conserva el proveedor de la primera entrega');
});

test('cerrar sin el resto: solo para pedidos parciales; lo recibido se queda', async () => {
  const pendingClose = await api('POST', `/inventory/requirements/${orderB}/close`, {});
  assert.equal(pendingClose.status, 409, 'un pedido sin entregas se elimina, no se cierra');

  const part = await api('POST', '/inventory/receptions/receive', {
    requirement_id: orderB,
    pay_mode: 'full',
    pay_method: 'transfer',
    delivery_key: 'entrega-b-1',
    items: [{ product_id: 'p-agua', quantity: 3, unit_cost: 1.5 }],
  });
  assert.equal(part.data.status, 'partial');

  const closed = await api('POST', `/inventory/requirements/${orderB}/close`, {});
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  const data = await openList();
  assert.ok(!data.requirements.some((r) => r.id === orderB));

  const late = await api('POST', '/inventory/receptions/receive', {
    requirement_id: orderB,
    delivery_key: 'entrega-b-2',
    items: [{ product_id: 'p-agua', quantity: 5, unit_cost: 1.5 }],
  });
  assert.equal(late.data.already_received, true, 'un pedido cerrado no recibe más');
});

test('Modificar reemplaza solo el pedido editado', async () => {
  const c = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-agua', quantity: 2 }] });
  const keep = await api('POST', '/inventory/requirements', { items: [{ product_id: 'p-gaseosa', quantity: 1 }] });
  const d = await api('POST', '/inventory/requirements', {
    replace_id: c.data.id,
    items: [{ product_id: 'p-agua', quantity: 4 }],
  });
  assert.equal(d.status, 201);
  const ids = (await openList()).requirements.map((r) => r.id);
  assert.ok(!ids.includes(c.data.id), 'el pedido editado se reemplaza');
  assert.ok(ids.includes(keep.data.id), 'los demás pedidos siguen');
  assert.ok(ids.includes(d.data.id));
});
