/**
 * Registro central de errores: envío al panel central con un cliente simulado (sin red).
 * Usa una base temporal propia; nunca restaurant.db.
 * Correr: npm run test:unit
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resto-pos-errors-'));
process.env.DB_PATH = path.join(dir, 'errors.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'jwt-solo-pruebas';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../server/database');
const { reportError, flushErrorReports, listErrorEvents } = require('../server/services/errorReportService');

before(async () => {
  await db.initDatabase();
});

after(() => {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* Windows puede retener el archivo */ }
});

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    isConfigured: () => true,
    async syncErrorReports(report) {
      calls.push(report);
      return responses.shift() || { ok: true, status: 200 };
    },
  };
}

test('envía solo lo nuevo y, si se repite, manda la diferencia', async () => {
  reportError({ source: 'server', message: 'SQLITE_BUSY: database is locked', route: '/api/orders/15', method: 'POST', status: 500 });
  reportError({ source: 'server', message: 'SQLITE_BUSY: database is locked', route: '/api/orders/16', method: 'POST', status: 500 });

  const client = fakeClient([]);
  const first = await flushErrorReports({ client });
  assert.equal(first.sent, 1, 'dos pedidos distintos, mismo fallo: una sola huella');
  assert.equal(client.calls[0].errors[0].count, 2);
  assert.equal(client.calls[0].errors[0].newCount, 2);
  assert.equal(client.calls[0].errors[0].route, '/api/orders/:n');

  const nothing = await flushErrorReports({ client });
  assert.equal(nothing.sent, 0, 'sin repeticiones nuevas no se reenvía');

  reportError({ source: 'server', message: 'SQLITE_BUSY: database is locked', route: '/api/orders/99', method: 'POST', status: 500 });
  await flushErrorReports({ client });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[1].errors[0].newCount, 1);
  assert.equal(client.calls[1].errors[0].count, 3);
});

test('si el panel falla, queda pendiente para el próximo envío', async () => {
  reportError({ source: 'process', message: 'boom', stack: 'Error: boom\n    at x (server/a.js:1:1)' });
  const client = fakeClient([{ ok: false, status: 503 }]);
  const res = await flushErrorReports({ client });
  assert.equal(res.ok, false);
  const row = listErrorEvents().find((r) => r.message === 'boom');
  assert.equal(row.sent_count, 0);
  const retry = await flushErrorReports({ client: fakeClient([]) });
  assert.equal(retry.sent, 1);
});
