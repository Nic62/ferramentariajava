'use strict';
/**
 * Controle de Ferramentas — servidor
 * Stack: Node.js + Express + SQLite embutido (node:sqlite). Sem build.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
const PORT = Number(process.env.PORT || 3000);
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7);
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------------------------------------------------------------- banco
const db = new DatabaseSync(path.join(DATA_DIR, 'controle.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operador','consulta')),
  photo TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT UNIQUE COLLATE NOCASE,
  category TEXT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  location TEXT,
  description TEXT,
  photo TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id),
  item_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('entrada','saida','devolucao','ajuste')),
  quantity INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT NOT NULL,
  requester TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mov_created ON movements(created_at);
CREATE INDEX IF NOT EXISTS idx_mov_item ON movements(item_id);
`);

// ---------------------------------------------------------------- senhas/sessão
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
    .run(sha256(token), userId, expires.toISOString());
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `sessao=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).sessao;
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.login, u.role, u.photo, u.active
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), new Date().toISOString());
  return row && row.active ? row : null;
}

// ---------------------------------------------------------------- admin inicial
(function ensureAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;
  const login = process.env.ADMIN_LOGIN || 'admin';
  const name = process.env.ADMIN_NAME || 'Administrador';
  let password = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!password) {
    password = crypto.randomBytes(9).toString('base64url');
    generated = true;
  }
  db.prepare('INSERT INTO users (name, login, password_hash, role) VALUES (?,?,?,?)')
    .run(name, login, hashPassword(password), 'admin');
  console.log('==============================================================');
  console.log(' Usuário administrador criado (primeiro uso):');
  console.log(`   login: ${login}`);
  if (generated) {
    console.log(`   senha temporária gerada: ${password}`);
    console.log('   >>> Anote agora e troque a senha no primeiro acesso.');
    console.log('   >>> Para definir a sua: ADMIN_PASSWORD=... npm start');
  } else {
    console.log('   senha: a definida em ADMIN_PASSWORD');
  }
  console.log('==============================================================');
})();

// ---------------------------------------------------------------- app
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 8);
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Envie uma imagem PNG, JPG, GIF ou WEBP.'));
  },
});

const fail = (res, status, message) => res.status(status).json({ error: message });
function requireAuth(req, res, next) {
  req.user = currentUser(req);
  if (!req.user) return fail(res, 401, 'Sessão expirada. Faça login novamente.');
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return fail(res, 403, 'Seu nível de acesso não permite esta ação.');
    next();
  };
}
const canWrite = requireRole('admin', 'operador');
const adminOnly = requireRole('admin');
const intOr = (v, d = 0) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};
function removePhoto(filename) {
  if (!filename) return;
  fs.unlink(path.join(UPLOAD_DIR, path.basename(filename)), () => {});
}
const publicUser = (u) => u && ({
  id: u.id, name: u.name, login: u.login, role: u.role,
  photo: u.photo ? `/uploads/${u.photo}` : null, active: !!u.active,
});
const publicItem = (i) => i && ({
  ...i, photo: i.photo ? `/uploads/${i.photo}` : null, active: !!i.active,
  status: i.quantity === 0 ? 'zerado' : (i.quantity <= i.min_stock ? 'baixo' : 'ok'),
});

// ---------------------------------------------------------------- autenticação
app.post('/api/login', (req, res) => {
  const { login, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE login = ?').get(String(login || '').trim());
  if (!user || !user.active || !verifyPassword(String(password || ''), user.password_hash)) {
    return fail(res, 401, 'Login ou senha inválidos.');
  }
  createSession(res, user.id);
  res.json({ user: publicUser(user) });
});
app.post('/api/logout', requireAuth, (req, res) => {
  const token = parseCookies(req).sessao;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', 'sessao=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
app.post('/api/me/password', requireAuth, (req, res) => {
  const { current, next } = req.body || {};
  if (!next || String(next).length < 8) return fail(res, 400, 'A nova senha precisa ter pelo menos 8 caracteres.');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(String(current || ''), user.password_hash)) return fail(res, 400, 'Senha atual incorreta.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(next)), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  createSession(res, user.id);
  res.json({ ok: true });
});

// fotos só para quem está logado
app.get('/uploads/:file', requireAuth, (req, res) => {
  const file = path.basename(req.params.file);
  res.sendFile(path.join(UPLOAD_DIR, file), (err) => { if (err) res.status(404).end(); });
});

// ---------------------------------------------------------------- dashboard
app.get('/api/dashboard', requireAuth, (_req, res) => {
  const totals = db.prepare(`
    SELECT COUNT(*) AS items, COALESCE(SUM(quantity),0) AS units,
      SUM(CASE WHEN quantity = 0 THEN 1 ELSE 0 END) AS zeroed,
      SUM(CASE WHEN quantity > 0 AND quantity <= min_stock THEN 1 ELSE 0 END) AS low
    FROM items WHERE active = 1`).get();
  const users = db.prepare('SELECT COUNT(*) AS c FROM users WHERE active = 1').get().c;
  const movementsToday = db.prepare(
    "SELECT COUNT(*) AS c FROM movements WHERE date(created_at) = date('now','localtime')").get().c;
  const lowItems = db.prepare(`
    SELECT * FROM items WHERE active = 1 AND quantity <= min_stock
    ORDER BY quantity ASC, name ASC LIMIT 10`).all().map(publicItem);
  const recent = db.prepare('SELECT * FROM movements ORDER BY id DESC LIMIT 10').all();
  const chart = db.prepare(`
    SELECT date(created_at) AS day,
      SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END) AS entradas,
      SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS saidas
    FROM movements WHERE created_at >= datetime('now','localtime','-13 days')
    GROUP BY day ORDER BY day`).all();
  const byCategory = db.prepare(`
    SELECT COALESCE(NULLIF(category,''),'Sem categoria') AS category, COUNT(*) AS items,
      COALESCE(SUM(quantity),0) AS units
    FROM items WHERE active = 1 GROUP BY category ORDER BY units DESC`).all();
  res.json({ totals, users, movementsToday, lowItems, recent, chart, byCategory });
});

// ---------------------------------------------------------------- itens
app.get('/api/items', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const availability = String(req.query.availability || '');
  const where = ['active = 1'];
  const params = [];
  if (q) {
    where.push('(name LIKE ? OR code LIKE ? OR category LIKE ? OR location LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category) { where.push('category = ?'); params.push(category); }
  if (availability === 'disponivel') where.push('quantity > 0');
  if (availability === 'zerado') where.push('quantity = 0');
  if (availability === 'baixo') where.push('quantity > 0 AND quantity <= min_stock');
  const items = db.prepare(
    `SELECT * FROM items WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE`).all(...params);
  const categories = db.prepare(
    "SELECT DISTINCT category FROM items WHERE active = 1 AND category IS NOT NULL AND category <> '' ORDER BY category").all()
    .map((r) => r.category);
  res.json({ items: items.map(publicItem), categories });
});

app.post('/api/items', requireAuth, canWrite, upload.single('photo'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe o nome do item.'); }
  const quantity = Math.max(0, intOr(b.quantity));
  try {
    const info = db.prepare(`
      INSERT INTO items (name, code, category, quantity, min_stock, location, description, photo)
      VALUES (?,?,?,?,?,?,?,?)`).run(
      name, String(b.code || '').trim() || null, String(b.category || '').trim() || null,
      quantity, Math.max(0, intOr(b.min_stock)), String(b.location || '').trim() || null,
      String(b.description || '').trim() || null, req.file?.filename || null);
    if (quantity > 0) {
      db.prepare(`INSERT INTO movements (item_id,item_name,type,quantity,delta,balance_after,user_id,user_name,note)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(info.lastInsertRowid, name, 'entrada', quantity, quantity,
        quantity, req.user.id, req.user.name, 'Estoque inicial do cadastro');
    }
    res.status(201).json({ item: publicItem(db.prepare('SELECT * FROM items WHERE id = ?').get(info.lastInsertRowid)) });
  } catch (e) {
    removePhoto(req.file?.filename);
    if (String(e.message).includes('UNIQUE')) return fail(res, 409, 'Já existe um item com este código.');
    throw e;
  }
});

app.put('/api/items/:id', requireAuth, canWrite, upload.single('photo'), (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id = ? AND active = 1').get(req.params.id);
  if (!item) { removePhoto(req.file?.filename); return fail(res, 404, 'Item não encontrado.'); }
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe o nome do item.'); }
  try {
    db.prepare(`UPDATE items SET name=?, code=?, category=?, min_stock=?, location=?, description=?,
      photo=?, updated_at=datetime('now','localtime') WHERE id=?`).run(
      name, String(b.code || '').trim() || null, String(b.category || '').trim() || null,
      Math.max(0, intOr(b.min_stock)), String(b.location || '').trim() || null,
      String(b.description || '').trim() || null,
      req.file?.filename || item.photo, item.id);
    if (req.file) removePhoto(item.photo);
    res.json({ item: publicItem(db.prepare('SELECT * FROM items WHERE id = ?').get(item.id)) });
  } catch (e) {
    removePhoto(req.file?.filename);
    if (String(e.message).includes('UNIQUE')) return fail(res, 409, 'Já existe um item com este código.');
    throw e;
  }
});

app.delete('/api/items/:id', requireAuth, adminOnly, (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!item) return fail(res, 404, 'Item não encontrado.');
  // exclusão lógica: preserva o histórico de movimentações
  db.prepare('UPDATE items SET active = 0 WHERE id = ?').run(item.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- movimentações
app.post('/api/movements', requireAuth, canWrite, (req, res) => {
  const b = req.body || {};
  const type = String(b.type || '');
  if (!['entrada', 'saida', 'devolucao', 'ajuste'].includes(type)) return fail(res, 400, 'Tipo de movimentação inválido.');
  const qty = intOr(b.quantity, -1);
  if (qty < 0 || (type !== 'ajuste' && qty === 0)) return fail(res, 400, 'Informe uma quantidade válida.');
  const requester = String(b.requester || '').trim() || null;
  if ((type === 'saida' || type === 'devolucao') && !requester) {
    return fail(res, 400, 'Informe quem retirou/devolveu a ferramenta.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const item = db.prepare('SELECT * FROM items WHERE id = ? AND active = 1').get(intOr(b.item_id));
    if (!item) { db.exec('ROLLBACK'); return fail(res, 404, 'Item não encontrado.'); }
    let delta;
    if (type === 'entrada' || type === 'devolucao') delta = qty;
    else if (type === 'saida') delta = -qty;
    else delta = qty - item.quantity; // ajuste: quantity = novo total contado
    const balance = item.quantity + delta;
    if (balance < 0) {
      db.exec('ROLLBACK');
      return fail(res, 409, `Estoque insuficiente: há ${item.quantity} unidade(s) de "${item.name}".`);
    }
    db.prepare("UPDATE items SET quantity = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(balance, item.id);
    const info = db.prepare(`INSERT INTO movements
      (item_id,item_name,type,quantity,delta,balance_after,user_id,user_name,requester,note)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(item.id, item.name, type, qty, delta, balance,
      req.user.id, req.user.name, requester, String(b.note || '').trim() || null);
    db.exec('COMMIT');
    res.status(201).json({
      movement: db.prepare('SELECT * FROM movements WHERE id = ?').get(info.lastInsertRowid),
      item: publicItem(db.prepare('SELECT * FROM items WHERE id = ?').get(item.id)),
    });
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
});

function movementQuery(query) {
  const where = [];
  const params = [];
  if (query.from) { where.push('date(m.created_at) >= date(?)'); params.push(query.from); }
  if (query.to) { where.push('date(m.created_at) <= date(?)'); params.push(query.to); }
  if (query.type) { where.push('m.type = ?'); params.push(query.type); }
  if (query.item_id) { where.push('m.item_id = ?'); params.push(intOr(query.item_id)); }
  if (query.user_id) { where.push('m.user_id = ?'); params.push(intOr(query.user_id)); }
  if (query.q) {
    where.push('(m.item_name LIKE ? OR m.requester LIKE ? OR m.user_name LIKE ? OR m.note LIKE ?)');
    params.push(`%${query.q}%`, `%${query.q}%`, `%${query.q}%`, `%${query.q}%`);
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}
app.get('/api/movements', requireAuth, (req, res) => {
  const { where, params } = movementQuery(req.query);
  const limit = Math.min(500, Math.max(1, intOr(req.query.limit, 100)));
  const movements = db.prepare(
    `SELECT m.* FROM movements m ${where} ORDER BY m.id DESC LIMIT ?`).all(...params, limit);
  const summary = db.prepare(`
    SELECT m.type, COUNT(*) AS count, COALESCE(SUM(ABS(m.delta)),0) AS units
    FROM movements m ${where} GROUP BY m.type`).all(...params);
  res.json({ movements, summary });
});
app.get('/api/movements.csv', requireAuth, (req, res) => {
  const { where, params } = movementQuery(req.query);
  const rows = db.prepare(
    `SELECT m.* FROM movements m ${where} ORDER BY m.id DESC LIMIT 10000`).all(...params);
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const typeLabel = { entrada: 'Entrada', saida: 'Saída', devolucao: 'Devolução', ajuste: 'Ajuste' };
  const lines = ['Data/Hora;Item;Tipo;Quantidade;Saldo após;Responsável;Retirante/Solicitante;Observação'];
  for (const m of rows) {
    lines.push([m.created_at, m.item_name, typeLabel[m.type] || m.type, m.delta,
      m.balance_after, m.user_name, m.requester || '', m.note || ''].map(esc).join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="movimentacoes.csv"');
  res.send('\ufeff' + lines.join('\r\n'));
});

// ---------------------------------------------------------------- usuários (admin)
app.get('/api/users', requireAuth, (req, res) => {
  // lista enxuta p/ filtros; gestão completa só admin vê login/papel de todos
  const users = db.prepare('SELECT * FROM users ORDER BY name COLLATE NOCASE').all();
  if (req.user.role === 'admin') return res.json({ users: users.map(publicUser) });
  res.json({ users: users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })) });
});
app.post('/api/users', requireAuth, adminOnly, upload.single('photo'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const login = String(b.login || '').trim();
  const role = String(b.role || 'operador');
  if (!name || !login) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe nome e login.'); }
  if (!['admin', 'operador', 'consulta'].includes(role)) { removePhoto(req.file?.filename); return fail(res, 400, 'Nível de acesso inválido.'); }
  if (!b.password || String(b.password).length < 8) { removePhoto(req.file?.filename); return fail(res, 400, 'A senha precisa ter pelo menos 8 caracteres.'); }
  try {
    const info = db.prepare('INSERT INTO users (name,login,password_hash,role,photo) VALUES (?,?,?,?,?)')
      .run(name, login, hashPassword(String(b.password)), role, req.file?.filename || null);
    res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)) });
  } catch (e) {
    removePhoto(req.file?.filename);
    if (String(e.message).includes('UNIQUE')) return fail(res, 409, 'Já existe um usuário com este login.');
    throw e;
  }
});
app.put('/api/users/:id', requireAuth, adminOnly, upload.single('photo'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) { removePhoto(req.file?.filename); return fail(res, 404, 'Usuário não encontrado.'); }
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const role = String(b.role || user.role);
  const active = b.active === undefined ? user.active : (b.active === '1' || b.active === 'true' ? 1 : 0);
  if (!name) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe o nome.'); }
  if (!['admin', 'operador', 'consulta'].includes(role)) { removePhoto(req.file?.filename); return fail(res, 400, 'Nível de acesso inválido.'); }
  if (user.id === req.user.id && (role !== 'admin' || !active)) {
    removePhoto(req.file?.filename);
    return fail(res, 400, 'Você não pode rebaixar ou desativar o seu próprio usuário.');
  }
  if (user.role === 'admin' && (role !== 'admin' || !active)) {
    const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='admin' AND active=1").get().c;
    if (admins <= 1) { removePhoto(req.file?.filename); return fail(res, 400, 'Precisa restar pelo menos um administrador ativo.'); }
  }
  db.prepare('UPDATE users SET name=?, role=?, active=?, photo=? WHERE id=?')
    .run(name, role, active, req.file?.filename || user.photo, user.id);
  if (req.file) removePhoto(user.photo);
  if (b.password) {
    if (String(b.password).length < 8) return fail(res, 400, 'A senha precisa ter pelo menos 8 caracteres.');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(b.password)), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});
app.delete('/api/users/:id', requireAuth, adminOnly, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return fail(res, 404, 'Usuário não encontrado.');
  if (user.id === req.user.id) return fail(res, 400, 'Você não pode excluir o seu próprio usuário.');
  if (user.role === 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='admin' AND active=1").get().c;
    if (admins <= 1) return fail(res, 400, 'Precisa restar pelo menos um administrador ativo.');
  }
  db.prepare('UPDATE movements SET user_id = NULL WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  removePhoto(user.photo);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- estáticos/erros
app.use(express.static(path.join(ROOT, 'public')));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/')) {
    return res.sendFile(path.join(ROOT, 'public', 'index.html'));
  }
  next();
});
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  fail(res, err.status || 400, err.message || 'Erro inesperado.');
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Controle de Ferramentas rodando em http://localhost:${PORT}`));
}
module.exports = app;
