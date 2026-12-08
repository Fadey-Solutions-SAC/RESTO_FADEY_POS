/**
 * Vencimientos y lotes (Fase 4, punto 15): fecha de vencimiento en Recepción, avisos a 30/15 días y baja de lo vencido.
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

async function receive(lines, key) {
  const created = await api('POST', '/inventory/requirements', {
    items: lines.map((l) => ({ product_id: l.id, quantity: l.qty })),
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const res = await api('POST', '/inventory/receptions/receive', {
    requirement_id: created.data.id,
    supplier_name: 'Distribuidora',
    pay_mode: 'credit',
    delivery_key: key,
    items: lines.map((l) => ({ product_id: l.id, quantity: l.qty, unit_cost: l.cost, expires_on: l.expires || '', lot_code: l.lot || '' })),
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
}

async function stockOf(productId) {
  const res = await api('GET', `/products/${productId}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return Number(res.data.stock);
}

const findLot = (data, name) => data.lots.find((l) => l.lot_code === name);

test('recepción con vencimiento: avisos a 15 días, vencidos y valor en riesgo', async () => {
  await receive([{ id: 'p-gaseosa', qty: 10, cost: 2, expires: dayKey(10), lot: 'G-10' }], 'k-exp-1');
  await receive([{ id: 'p-agua', qty: 5, cost: 1, expires: dayKey(-2), lot: 'A-VENC' }], 'k-exp-2');
  await receive([{ id: 'p-gaseosa', qty: 6, cost: 2, expires: '2026-02-30', lot: 'G-MALA' }], 'k-exp-3');

  const res = await api('GET', '/inventory/expirations');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { summary } = res.data;
  assert.equal(summary.expired, 1);
  assert.equal(summary.within15, 1);
  assert.equal(summary.within30, 0);
  assert.equal(summary.value_at_risk, 25, '10 × 2,00 de gaseosa + 5 × 1,00 de agua');

  const g = findLot(res.data, 'G-10');
  assert.equal(g.status, 'd15');
  assert.equal(g.days_left, 10);
  assert.equal(g.remaining, 10, 'la compra sin fecha es la más nueva y se lleva su parte del stock');
  const a = findLot(res.data, 'A-VENC');
  assert.equal(a.status, 'expired');
  assert.equal(a.remaining, 5);
  assert.equal(findLot(res.data, 'G-MALA'), undefined, 'una fecha inválida no activa el control');

  const short = await api('GET', '/inventory/expirations?summary=1');
  assert.equal(short.data.summary.expired, 1);
  assert.equal(short.data.lots, undefined);
});

test('lo que queda se estima en orden de llegada: un lote viejo queda consumido', async () => {
  // Gaseosa: stock = 10 de semilla + 10 (G-10) + 6. Un lote nuevo de 4 a 40 días deja lugar solo para 22 de lo anterior.
  await receive([{ id: 'p-gaseosa', qty: 4, cost: 2, expires: dayKey(40), lot: 'G-40' }], 'k-exp-4');
  const before40 = await api('GET', '/inventory/expirations');
  assert.equal(findLot(before40.data, 'G-40').status, 'ok');
  assert.equal(findLot(before40.data, 'G-40').remaining, 4);
  assert.equal(findLot(before40.data, 'G-10').remaining, 10);

  // Se venden 25: quedan 5 (4 de G-40 y 1 de la compra sin fecha) y G-10 se da por consumido.
  assert.equal(await stockOf('p-gaseosa'), 30);
  const sold = await api('PUT', '/inventory/adjust/p-gaseosa', { quantity_change: -25, reason: 'Venta simulada' });
  assert.equal(sold.status, 200, JSON.stringify(sold.data));
  const res = await api('GET', '/inventory/expirations');
  assert.equal(findLot(res.data, 'G-40').remaining, 4);
  assert.equal(findLot(res.data, 'G-10').status, 'consumed');
  assert.equal(findLot(res.data, 'G-10').remaining, 0);
  assert.equal(res.data.summary.within15, 0, 'lo consumido no cuenta como aviso');
});

test('dar de baja un lote vencido lo saca del stock una sola vez', async () => {
  const list = await api('GET', '/inventory/expirations');
  const lot = findLot(list.data, 'A-VENC');
  assert.equal(await stockOf('p-agua'), 5);

  const res = await api('POST', `/inventory/expirations/${lot.id}/dispose`, {});
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.disposed_qty, 5);
  assert.equal(await stockOf('p-agua'), 0);

  const again = await api('POST', `/inventory/expirations/${lot.id}/dispose`, {});
  assert.equal(again.status, 409);

  const after = await api('GET', '/inventory/expirations');
  assert.equal(after.data.summary.expired, 0);
  assert.equal(findLot(after.data, 'A-VENC').status, 'disposed');
  assert.equal(after.data.summary.value_at_risk, 0, 'G-10 ya se consumió y A-VENC se dio de baja');

  const missing = await api('POST', '/inventory/expirations/no-existe/dispose', {});
  assert.equal(missing.status, 404);
});
