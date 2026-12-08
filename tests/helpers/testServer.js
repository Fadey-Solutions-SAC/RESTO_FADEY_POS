/**
 * Servidor real del POS sobre una base temporal, para pruebas de flujos de dinero.
 * Prepara la base en este proceso (admin y productos de prueba), luego arranca `server/index.js`
 * en otro proceso con DB_PATH propio y habla con él por HTTP. Nunca toca restaurant.db.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
/** Solo para la base temporal de estas pruebas. */
const TEST_PASSWORD = 'prueba-local-1';

function randomPort() {
  return 39000 + Math.floor(Math.random() * 2000);
}

/** Crea la base con esquema, un admin y dos productos. Corre en un proceso aparte para no cargar el servidor aquí. */
function seedDatabase(dbPath) {
  const script = `
    const path = require('path');
    const bcrypt = require(path.join(process.cwd(), 'node_modules', 'bcryptjs'));
    const db = require(path.join(process.cwd(), 'server', 'database.js'));
    (async () => {
      await db.initDatabase();
      let restaurant = db.queryOne('SELECT id FROM restaurants LIMIT 1');
      if (!restaurant) {
        db.runSql("INSERT INTO restaurants (id, name) VALUES ('rest-test', 'Prueba')");
        restaurant = { id: 'rest-test' };
      }
      db.runSql(
        "INSERT INTO users (id, username, email, password_hash, full_name, role, restaurant_id, is_active) VALUES (?, ?, ?, ?, ?, 'admin', ?, 1)",
        ['u-admin-test', 'admintest', 'admintest@prueba.local', bcrypt.hashSync(process.env.TEST_PASSWORD, 8), 'Admin Prueba', restaurant.id]
      );
      const cat = db.queryOne('SELECT id FROM categories LIMIT 1');
      const catId = cat ? cat.id : 'cat-test';
      if (!cat) db.runSql("INSERT INTO categories (id, name, restaurant_id) VALUES ('cat-test', 'Prueba', ?)", [restaurant.id]);
      db.runSql(
        "INSERT INTO products (id, name, price, stock, category_id, restaurant_id, is_active) VALUES ('p-gaseosa', 'Gaseosa prueba', 5, 10, ?, ?, 1)",
        [catId, restaurant.id]
      );
      db.runSql(
        "INSERT INTO products (id, name, price, stock, category_id, restaurant_id, is_active) VALUES ('p-agua', 'Agua prueba', 3, 0, ?, ?, 1)",
        [catId, restaurant.id]
      );
      if (db.flushSaveDb) await db.flushSaveDb();
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  execFileSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    env: { ...process.env, DB_PATH: dbPath, JWT_SECRET: 'jwt-solo-pruebas', TEST_PASSWORD },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

async function waitForHealth(base, child, logs) {
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    if (child.exitCode != null) throw new Error(`El servidor se cerró al arrancar:\n${logs.join('').slice(-3000)}`);
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return;
    } catch (_) {
      /* todavía arrancando */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`El servidor no respondió a tiempo:\n${logs.join('').slice(-3000)}`);
}

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resto-pos-test-'));
  const dbPath = path.join(dir, 'test.db');
  seedDatabase(dbPath);
  const port = randomPort();
  const logs = [];
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      JWT_SECRET: 'jwt-solo-pruebas',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));
  const base = `http://127.0.0.1:${port}/api`;
  await waitForHealth(base, child, logs);

  let token = '';
  async function api(method, endpoint, body) {
    const res = await fetch(`${base}${endpoint}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const refreshed = res.headers.get('x-refreshed-token');
    if (refreshed) token = refreshed;
    let data = null;
    try { data = await res.json(); } catch (_) { data = null; }
    return { status: res.status, data };
  }

  const login = await api('POST', '/auth/login', { username: 'admintest', password: TEST_PASSWORD });
  if (login.status !== 200 || !login.data?.token) {
    throw new Error(`No se pudo iniciar sesión de prueba (${login.status}): ${JSON.stringify(login.data)}`);
  }
  token = login.data.token;

  async function stop() {
    if (child.exitCode == null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* Windows puede retener el archivo */ }
  }

  return { api, stop, logs, dbPath };
}

module.exports = { startTestServer, seedDatabase };
