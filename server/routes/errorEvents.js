/**
 * /api/error-events — registro central de errores (Fase 4, punto 18).
 * POST /client: el navegador o la app de escritorio avisan un error de pantalla (sin sesión, con límite por IP).
 * GET /: lista para soporte (master_admin).
 */
const express = require('express');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { reportError, listErrorEvents } = require('../services/errorReportService');

const router = express.Router();

const PER_IP_PER_MINUTE = 20;
const hitsByIp = new Map();

function allowIp(ip) {
  const now = Date.now();
  const entry = hitsByIp.get(ip);
  if (!entry || now - entry.start > 60 * 1000) {
    hitsByIp.set(ip, { start: now, n: 1 });
    if (hitsByIp.size > 5000) hitsByIp.clear();
    return true;
  }
  entry.n += 1;
  return entry.n <= PER_IP_PER_MINUTE;
}

router.post('/client', (req, res) => {
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  if (!allowIp(ip)) return res.status(429).json({ error: 'Demasiados avisos de error' });
  const body = req.body || {};
  const message = String(body.message || '').slice(0, 500);
  if (!message.trim()) return res.status(400).json({ error: 'Falta el mensaje' });
  reportError({
    source: 'client',
    message,
    stack: String(body.stack || '').slice(0, 4000),
    route: String(body.route || '').slice(0, 300),
  });
  res.status(204).end();
});

router.get('/', authenticateToken, requireRole('master_admin'), (req, res) => {
  try {
    res.json({ events: listErrorEvents({ limit: req.query.limit }) });
  } catch (err) {
    res.status(500).json({ error: err.message || 'No se pudo leer el registro de errores' });
  }
});

module.exports = router;
