/**
 * Altas por producto de una comanda (`order_items.added_log`): hora de cada alta.
 * Correr: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseAddedLog, newAddedLog, adjustAddedLog, splitAddedLog,
} = require('../server/utils/orderLineAddedLog');
const { attachExistingLineIdentity } = require('../server/utils/orderLineRemoval');

const OLD = '2026-12-07T17:40:00.000Z';
const MID = '2026-12-07T17:52:00.000Z';

test('línea nueva: una alta con la hora actual', () => {
  const log = parseAddedLog(newAddedLog(2));
  assert.equal(log.length, 1);
  assert.equal(log[0].qty, 2);
  assert.ok(Math.abs(Date.parse(log[0].at) - Date.now()) < 5000);
});

test('subir cantidad agrega un alta; bajar quita primero lo más reciente', () => {
  const base = JSON.stringify([{ at: OLD, qty: 1 }, { at: MID, qty: 2 }]);
  const up = parseAddedLog(adjustAddedLog(base, 3, 4));
  assert.equal(up.length, 3);
  assert.deepEqual(up.slice(0, 2), [{ at: OLD, qty: 1 }, { at: MID, qty: 2 }]);
  assert.equal(up[2].qty, 1);
  const down = parseAddedLog(adjustAddedLog(base, 3, 2));
  assert.deepEqual(down, [{ at: OLD, qty: 1 }, { at: MID, qty: 1 }]);
  assert.equal(adjustAddedLog(base, 3, 3), base);
  assert.equal(adjustAddedLog('', 2, 1), '');
});

test('dividir cantidad reparte las altas (las más antiguas primero)', () => {
  const base = JSON.stringify([{ at: OLD, qty: 1 }, { at: MID, qty: 2 }]);
  const { taken, rest } = splitAddedLog(base, 2);
  assert.deepEqual(parseAddedLog(taken), [{ at: OLD, qty: 1 }, { at: MID, qty: 1 }]);
  assert.deepEqual(parseAddedLog(rest), [{ at: MID, qty: 1 }]);
});

test('modificar pedido: dos líneas iguales juntas en una fila conservan sus horas', () => {
  const existing = [
    { id: 'a', product_id: 'p1', notes: '', variant_name: '', quantity: 1, added_log: JSON.stringify([{ at: OLD, qty: 1 }]) },
    { id: 'b', product_id: 'p1', notes: '', variant_name: '', quantity: 1, added_log: JSON.stringify([{ at: MID, qty: 1 }]) },
  ];
  const built = [{ product_id: 'p1', notes: '', variant_name: '', quantity: 2 }];
  const { addedLines } = attachExistingLineIdentity(existing, built);
  assert.equal(addedLines.length, 0);
  assert.equal(built[0].id, 'a');
  assert.deepEqual(parseAddedLog(built[0].added_log), [{ at: OLD, qty: 1 }, { at: MID, qty: 1 }]);
});
