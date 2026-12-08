/**
 * Registro central de errores (Fase 4, punto 18).
 * Guarda cada error una sola vez por huella (mismo origen, mensaje, ruta y primera línea de la pila)
 * con su número de repeticiones, y lo envía al panel central cada pocos minutos.
 * Nunca lanza: un fallo aquí no debe tapar el error original ni frenar el POS.
 * No guarda cuerpos de petición; borra correos y números largos (DNI, RUC, teléfonos, tarjetas).
 */
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne, runSql } = require('../database');
const { runSchemaOnce } = require('../utils/schemaOnce');

const SOURCES = new Set(['server', 'process', 'client']);
const KEEP_DAYS = 30;
const MAX_WRITES_PER_MINUTE = 120;
const SEND_BATCH = 50;

let appVersion = '';
try {
  appVersion = String(require('../../package.json').version || '');
} catch {
  appVersion = '';
}

let writesWindowStart = 0;
let writesInWindow = 0;
/** Si el panel central responde 404 (aún sin recibidor), se espera antes de volver a intentar. */
let pauseSendUntil = 0;

function ensureErrorTable() {
  runSchemaOnce('error_events', () => {
    runSql(`
      CREATE TABLE IF NOT EXISTS error_events (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL DEFAULT 'server',
        message TEXT NOT NULL DEFAULT '',
        stack TEXT DEFAULT '',
        route TEXT DEFAULT '',
        method TEXT DEFAULT '',
        status INTEGER DEFAULT NULL,
        app_version TEXT DEFAULT '',
        count INTEGER NOT NULL DEFAULT 1,
        sent_count INTEGER NOT NULL DEFAULT 0,
        first_at TEXT DEFAULT (datetime('now')),
        last_at TEXT DEFAULT (datetime('now')),
        sent_at TEXT DEFAULT NULL
      )
    `);
    runSql('CREATE INDEX IF NOT EXISTS idx_error_events_last ON error_events(last_at)');
  });
}

/** Quita datos personales que podrían venir en un mensaje de error. */
function scrub(text) {
  return String(text || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[correo]')
    .replace(/(?:Bearer\s+)[\w.-]+/gi, 'Bearer [token]')
    .replace(/\b\d{7,}\b/g, '[número]');
}

/** Ruta sin consulta y con ids reemplazados, para agrupar el mismo fallo en distintos registros. */
function normalizeRoute(route) {
  return String(route || '')
    .split('?')[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n')
    .slice(0, 200);
}

function trimStack(stack) {
  return scrub(String(stack || '').split('\n').slice(0, 10).join('\n')).slice(0, 2000);
}

function firstFrame(stack) {
  const line = String(stack || '').split('\n').find((l) => /^\s*at\s/.test(l) || /@/.test(l));
  return String(line || '').trim().replace(/:\d+:\d+\)?$/, '');
}

function canWrite() {
  const now = Date.now();
  if (now - writesWindowStart > 60 * 1000) {
    writesWindowStart = now;
    writesInWindow = 0;
  }
  writesInWindow += 1;
  return writesInWindow <= MAX_WRITES_PER_MINUTE;
}

/**
 * Anota un error. `source`: server (respuesta 5xx o error de Express), process (excepción sin capturar)
 * o client (navegador o app de escritorio).
 */
function reportError({ source = 'server', message, stack, route, method, status } = {}) {
  try {
    if (!canWrite()) return null;
    const src = SOURCES.has(source) ? source : 'server';
    const msg = scrub(message || 'Error sin mensaje').trim().slice(0, 300) || 'Error sin mensaje';
    const cleanRoute = normalizeRoute(route);
    const fingerprint = crypto
      .createHash('sha1')
      .update([src, msg.replace(/\d+/g, '#'), cleanRoute, firstFrame(stack)].join('|'))
      .digest('hex');
    ensureErrorTable();
    const existing = queryOne('SELECT id FROM error_events WHERE fingerprint = ?', [fingerprint]);
    if (existing) {
      runSql(
        `UPDATE error_events
            SET count = count + 1, last_at = datetime('now'), message = ?,
                stack = CASE WHEN ? <> '' THEN ? ELSE stack END, app_version = ?
          WHERE id = ?`,
        [msg, stack ? 'x' : '', trimStack(stack), appVersion, existing.id]
      );
      return existing.id;
    }
    const id = uuidv4();
    runSql(
      `INSERT INTO error_events (id, fingerprint, source, message, stack, route, method, status, app_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, fingerprint, src, msg, trimStack(stack), cleanRoute, String(method || '').slice(0, 10),
        Number.isFinite(Number(status)) && status ? Number(status) : null, appVersion]
    );
    return id;
  } catch (err) {
    try {
      console.warn('[error-report] no se pudo anotar:', err.message || err);
    } catch {
      /* ignore */
    }
    return null;
  }
}

function listErrorEvents({ limit = 100 } = {}) {
  ensureErrorTable();
  return queryAll(
    `SELECT id, source, message, stack, route, method, status, app_version, count, sent_count, first_at, last_at, sent_at
       FROM error_events ORDER BY last_at DESC LIMIT ?`,
    [Math.max(1, Math.min(500, Number(limit) || 100))]
  );
}

/**
 * Envía al panel central los errores nuevos o que se repitieron desde el último envío
 * y borra los que no se repiten hace más de 30 días.
 */
async function flushErrorReports({ client } = {}) {
  try {
    ensureErrorTable();
    runSql(`DELETE FROM error_events WHERE last_at < datetime('now', ?)`, [`-${KEEP_DAYS} days`]);
    if (Date.now() < pauseSendUntil) return { skipped: true, reason: 'paused' };
    const rows = queryAll(
      `SELECT * FROM error_events WHERE count > sent_count ORDER BY last_at DESC LIMIT ?`,
      [SEND_BATCH]
    );
    if (!rows.length) return { ok: true, sent: 0 };
    const central = client || require('../../packages/shared-api').createCentralSyncClient();
    if (!central.isConfigured()) return { skipped: true, reason: 'central_not_configured' };
    const res = await central.syncErrorReports({
      appVersion,
      errors: rows.map((r) => ({
        fingerprint: r.fingerprint,
        source: r.source,
        message: r.message,
        stack: r.stack,
        route: r.route,
        method: r.method,
        status: r.status,
        appVersion: r.app_version,
        count: r.count,
        newCount: r.count - r.sent_count,
        firstAt: r.first_at,
        lastAt: r.last_at,
      })),
    });
    if (res?.ok) {
      rows.forEach((r) => {
        runSql('UPDATE error_events SET sent_count = ?, sent_at = datetime(\'now\') WHERE id = ?', [r.count, r.id]);
      });
      return { ok: true, sent: rows.length };
    }
    if (res?.status === 404) pauseSendUntil = Date.now() + 6 * 60 * 60 * 1000;
    return { ok: false, status: res?.status || null };
  } catch (err) {
    console.warn('[error-report] envío al panel central:', err.message || err);
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = {
  reportError,
  listErrorEvents,
  flushErrorReports,
  ensureErrorTable,
  scrub,
  normalizeRoute,
};
