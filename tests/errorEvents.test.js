/**
 * Registro central de errores (Fase 4, punto 18): agrupa por huella, borra datos personales y envía al panel.
 * Correr: npm run test:unit
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startTestServer } = require('./helpers/testServer');
const { scrub, normalizeRoute } = require('../server/services/errorReportService');

let server;
let api;

before(async () => {
  server = await startTestServer();
  api = server.api;
});

after(async () => {
  if (server) await server.stop();
});

function readEvents() {
  const db = new DatabaseSync(server.dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT * FROM error_events ORDER BY first_at').all();
  } finally {
    db.close();
  }
}

async function postClientError(body) {
  return api('POST', '/error-events/client', body);
}

test('limpieza: sin correos, números largos ni ids en la ruta', () => {
  assert.equal(scrub('fallo de ana@correo.pe con DNI 45678912'), 'fallo de [correo] con DNI [número]');
  assert.equal(normalizeRoute('/api/orders/12/items/0b7f6a2e-1111-2222-3333-444455556666?mesa=3'), '/api/orders/:n/items/:id');
});

test('un error de pantalla se guarda una vez y cuenta sus repeticiones', async () => {
  const body = {
    message: 'Cannot read properties of undefined (reading total) cliente ana@correo.pe',
    stack: 'TypeError: x\n    at Caja (https://pos/assets/index.js:10:20)',
    route: '/admin/caja',
  };
  const first = await postClientError(body);
  assert.equal(first.status, 204);
  const second = await postClientError(body);
  assert.equal(second.status, 204);

  const rows = readEvents().filter((r) => r.source === 'client');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].sent_count, 0, 'aún no se envió al panel');
  assert.equal(rows[0].route, '/admin/caja');
  assert.ok(!rows[0].message.includes('ana@correo.pe'), 'el correo no se guarda');
  assert.ok(rows[0].app_version, 'guarda la versión del POS');
});

test('sin mensaje se rechaza y la lista es solo para soporte', async () => {
  const empty = await postClientError({ message: '  ' });
  assert.equal(empty.status, 400);
  const list = await api('GET', '/error-events');
  assert.equal(list.status, 403, 'un administrador del local no ve el registro técnico');
});

test('el límite por IP corta una ráfaga de avisos', async () => {
  let limited = false;
  for (let i = 0; i < 25; i += 1) {
    const res = await postClientError({ message: `ráfaga ${i}` });
    if (res.status === 429) { limited = true; break; }
  }
  assert.ok(limited);
});
