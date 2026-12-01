/**
 * Academia: videos de YouTube que se reproducen dentro del sistema.
 * Todo el personal los ve; solo admin y maestro los agregan, editan, ordenan o quitan.
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { queryAll, queryOne, runSql } = require('../database');
const { ACADEMY_SEED_KEY, ACADEMY_DEFAULT_VIDEOS } = require('../academyDefaultVideos');

const router = express.Router();

/** Grupos del menú lateral (más Pix y equipo, y lo que ve el cliente). */
const MODULE_KEYS = [
  'primeros_pasos', 'operacion', 'comercial', 'control', 'administracion', 'equipo', 'cliente', 'otros',
];

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function sendError(res, err) {
  return res.status(err.status || 400).json({ error: err.message || 'No se pudo completar la operación' });
}

/** Enlace de YouTube (watch, youtu.be, embed, shorts, live) o el ID de 11 caracteres. */
function parseYoutubeId(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (YT_ID.test(text)) return text;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch (_) {
    return '';
  }
  const host = url.hostname.replace(/^www\.|^m\./i, '').toLowerCase();
  let candidate = '';
  if (host === 'youtu.be') {
    candidate = url.pathname.split('/')[1] || '';
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const v = url.searchParams.get('v');
    if (v) candidate = v;
    else {
      const parts = url.pathname.split('/').filter(Boolean);
      if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) candidate = parts[1] || '';
    }
  }
  return YT_ID.test(candidate) ? candidate : '';
}

function cleanText(value, max) {
  return String(value || '').trim().slice(0, max);
}

function readPayload(body) {
  const youtubeId = parseYoutubeId(body?.url ?? body?.youtube_id);
  if (!youtubeId) throw httpError('El enlace no es un video de YouTube válido');
  const title = cleanText(body?.title, 160);
  if (!title) throw httpError('Escriba el título del video');
  const moduleKey = MODULE_KEYS.includes(body?.module_key) ? body.module_key : 'otros';
  return {
    youtube_id: youtubeId,
    title,
    description: cleanText(body?.description, 600),
    module_key: moduleKey,
  };
}

function listVideos() {
  return queryAll(
    `SELECT id, youtube_id, title, description, module_key, sort_order, created_at, updated_at
       FROM academy_videos
      WHERE active = 1
      ORDER BY sort_order ASC, created_at ASC`,
  );
}

/** Carga los tutoriales de fábrica una vez por versión de la lista; no repone los que el admin quitó. */
function ensureDefaultVideos() {
  const done = queryOne('SELECT key FROM app_settings WHERE key = ?', [ACADEMY_SEED_KEY]);
  if (done) return;
  const existing = new Set(queryAll('SELECT youtube_id FROM academy_videos').map((r) => r.youtube_id));
  const last = queryOne('SELECT MAX(sort_order) AS max_order FROM academy_videos WHERE active = 1');
  let order = Number(last?.max_order || 0);
  ACADEMY_DEFAULT_VIDEOS.forEach((video) => {
    if (existing.has(video.youtube_id)) return;
    order += 1;
    runSql(
      `INSERT INTO academy_videos (id, youtube_id, title, description, module_key, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'fadey')`,
      [uuidv4(), video.youtube_id, video.title, video.description || '', video.module_key, order],
    );
  });
  runSql(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))",
    [ACADEMY_SEED_KEY, JSON.stringify({ count: ACADEMY_DEFAULT_VIDEOS.length })],
  );
}

function getVideo(id) {
  const row = queryOne('SELECT * FROM academy_videos WHERE id = ? AND active = 1', [id]);
  if (!row) throw httpError('El video no existe', 404);
  return row;
}

router.use(authenticateToken);

router.get('/videos', requireRole('admin', 'cajero', 'mozo', 'recepcionista', 'produccion', 'cocina', 'bar', 'delivery', 'master_admin'), (req, res) => {
  try {
    ensureDefaultVideos();
    res.json({ videos: listVideos(), modules: MODULE_KEYS });
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/videos', requireRole('admin', 'master_admin'), (req, res) => {
  try {
    const data = readPayload(req.body || {});
    const last = queryOne('SELECT MAX(sort_order) AS max_order FROM academy_videos WHERE active = 1');
    const id = uuidv4();
    runSql(
      `INSERT INTO academy_videos (id, youtube_id, title, description, module_key, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, data.youtube_id, data.title, data.description, data.module_key, Number(last?.max_order || 0) + 1, String(req.user?.id || '')],
    );
    res.status(201).json(getVideo(id));
  } catch (err) {
    sendError(res, err);
  }
});

router.put('/videos/:id', requireRole('admin', 'master_admin'), (req, res) => {
  try {
    getVideo(req.params.id);
    const data = readPayload(req.body || {});
    runSql(
      `UPDATE academy_videos
          SET youtube_id = ?, title = ?, description = ?, module_key = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [data.youtube_id, data.title, data.description, data.module_key, req.params.id],
    );
    res.json(getVideo(req.params.id));
  } catch (err) {
    sendError(res, err);
  }
});

/** Sube o baja un lugar en la lista. */
router.post('/videos/:id/move', requireRole('admin', 'master_admin'), (req, res) => {
  try {
    getVideo(req.params.id);
    const direction = req.body?.direction === 'up' ? -1 : 1;
    const list = listVideos();
    const index = list.findIndex((v) => v.id === req.params.id);
    const target = index + direction;
    if (index >= 0 && target >= 0 && target < list.length) {
      [list[index], list[target]] = [list[target], list[index]];
      list.forEach((video, i) => {
        runSql('UPDATE academy_videos SET sort_order = ? WHERE id = ?', [i + 1, video.id]);
      });
    }
    res.json({ videos: listVideos() });
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/videos/:id', requireRole('admin', 'master_admin'), (req, res) => {
  try {
    getVideo(req.params.id);
    runSql('DELETE FROM academy_videos WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
module.exports.parseYoutubeId = parseYoutubeId;
