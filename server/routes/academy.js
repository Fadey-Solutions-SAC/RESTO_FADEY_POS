/**
 * Academia: videos de YouTube que se reproducen dentro del sistema.
 * Cada persona ve los videos generales y los de las pantallas (módulos) que tiene habilitadas;
 * admin y maestro ven todos y son los únicos que los agregan, editan, ordenan o quitan.
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { queryAll, queryOne, runSql } = require('../database');
const { ACADEMY_SEED_KEY, ACADEMY_SCREEN_SEED_KEY, ACADEMY_DEFAULT_VIDEOS } = require('../academyDefaultVideos');
const { userHasModule } = require('../services/staffModuleAccessService');
const { getRawUserPermissionsJson } = require('../lib/cajaPermissions');

const router = express.Router();

/** Grupos del menú lateral (más Pix y equipo, y lo que ve el cliente). */
const MODULE_KEYS = [
  'primeros_pasos', 'operacion', 'comercial', 'control', 'administracion', 'equipo', 'cliente', 'otros',
];

/** Pantallas a las que se puede atar un video (moduleId del menú). '' = general. */
const SCREEN_MODULES = [
  'escritorio', 'caja', 'mesas', 'produccion', 'cocina', 'bar', 'delivery', 'hoteleria', 'reservas', 'auto_pedido',
  'ventas', 'productos', 'clientes', 'fidelizacion', 'creditos', 'ofertas',
  'almacen', 'indicadores', 'informes', 'mi_restaurant', 'tiempo_trabajado', 'configuracion',
];

/** Roles que abren la pantalla sin permiso guardado (como `ADMIN_MODULE_PATHS` del cliente). */
const SCREEN_DEFAULT_ROLES = {
  caja: ['cajero'],
  mesas: ['mozo'],
  produccion: ['produccion', 'cocina', 'bar'],
  cocina: ['produccion', 'cocina'],
  bar: ['produccion', 'bar'],
  delivery: ['delivery'],
  hoteleria: ['cajero', 'recepcionista'],
};

function isDenied(value) {
  return value === false || value === 0 || value === '0' || value === 'false';
}

/** Filtro de pantallas que la persona puede ver; null = todas (admin y maestro). */
function buildScreenFilter(user) {
  const role = String(user?.role || '').toLowerCase();
  if (role === 'admin' || role === 'master_admin') return null;
  const raw = getRawUserPermissionsJson(user?.id);
  const cache = new Map();
  return (screen) => {
    if (!screen) return true;
    if (cache.has(screen)) return cache.get(screen);
    let ok = false;
    if (!isDenied(raw[screen])) {
      ok = (SCREEN_DEFAULT_ROLES[screen] || []).includes(role);
      if (!ok) {
        try { ok = userHasModule(user, screen); } catch (_) { ok = false; }
      }
    }
    cache.set(screen, ok);
    return ok;
  };
}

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
  const screen = String(body?.screen_module || '').trim();
  return {
    youtube_id: youtubeId,
    title,
    description: cleanText(body?.description, 600),
    module_key: moduleKey,
    screen_module: SCREEN_MODULES.includes(screen) ? screen : '',
  };
}

function listVideos(user) {
  const rows = queryAll(
    `SELECT id, youtube_id, title, description, module_key, COALESCE(screen_module, '') AS screen_module,
            sort_order, created_at, updated_at
       FROM academy_videos
      WHERE active = 1
      ORDER BY sort_order ASC, created_at ASC`,
  );
  const canSee = user ? buildScreenFilter(user) : null;
  return canSee ? rows.filter((row) => canSee(row.screen_module)) : rows;
}

/** Una vez: pone la pantalla a los videos de fábrica cargados antes de que existiera la columna. */
function ensureDefaultScreens() {
  const done = queryOne('SELECT key FROM app_settings WHERE key = ?', [ACADEMY_SCREEN_SEED_KEY]);
  if (done) return;
  ACADEMY_DEFAULT_VIDEOS.forEach((video) => {
    if (!video.screen_module) return;
    runSql(
      "UPDATE academy_videos SET screen_module = ? WHERE youtube_id = ? AND COALESCE(screen_module, '') = ''",
      [video.screen_module, video.youtube_id],
    );
  });
  runSql(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', datetime('now'))",
    [ACADEMY_SCREEN_SEED_KEY],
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
      `INSERT INTO academy_videos (id, youtube_id, title, description, module_key, screen_module, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'fadey')`,
      [uuidv4(), video.youtube_id, video.title, video.description || '', video.module_key, video.screen_module || '', order],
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
    ensureDefaultScreens();
    res.json({ videos: listVideos(req.user), modules: MODULE_KEYS, screens: SCREEN_MODULES });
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
      `INSERT INTO academy_videos (id, youtube_id, title, description, module_key, screen_module, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, data.youtube_id, data.title, data.description, data.module_key, data.screen_module, Number(last?.max_order || 0) + 1, String(req.user?.id || '')],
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
          SET youtube_id = ?, title = ?, description = ?, module_key = ?, screen_module = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [data.youtube_id, data.title, data.description, data.module_key, data.screen_module, req.params.id],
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
