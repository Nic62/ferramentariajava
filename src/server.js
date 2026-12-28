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
  role TEXT NOT NULL CHECK (role IN ('admin','team_lider','operador','consulta','montador')),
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

// Solicitações e checklist físico: eventos auditáveis e controle transacional.
db.exec(`
CREATE TABLE IF NOT EXISTS requests (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 item_id INTEGER NOT NULL REFERENCES items(id),
 requester_id INTEGER NOT NULL REFERENCES users(id),
 quantity INTEGER NOT NULL CHECK(quantity>0),
 status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','aceita','entregue','recusada','cancelada','devolvida')),
 attendant_id INTEGER REFERENCES users(id),
 note TEXT, refusal_reason TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 attended_at TEXT, delivered_at TEXT, returned_at TEXT
);
CREATE TABLE IF NOT EXISTS checklist_runs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 inspector_id INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 closed_at TEXT
);
CREATE TABLE IF NOT EXISTS checklist_entries (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 run_id INTEGER NOT NULL REFERENCES checklist_runs(id),
 item_id INTEGER NOT NULL REFERENCES items(id),
 expected_location TEXT,
 result TEXT NOT NULL CHECK(result IN ('conforme','local_incorreto','nao_encontrada','danificada','nao_verificada')),
 observed_location TEXT, note TEXT,
 checked_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(run_id,item_id)
);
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
    if (!roles.includes(normalizeRole(req.user.role))) return fail(res, 403, 'Seu nível de acesso não permite esta ação.');
    next();
  };
}
// Team Líder escreve e acompanha como o admin; só gestão de usuários é exclusiva do admin.
const ROLES = ['admin', 'team_lider', 'operador', 'consulta', 'montador'];
const normalizeRole = (r) => {
  const k = String(r || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return { administrador: 'admin', lider: 'team_lider', teamleader: 'team_lider', lider_de_equipe: 'team_lider' }[k] || k;
};
const isLeader = (req) => ['admin', 'team_lider'].includes(normalizeRole(req.user?.role));
const canWrite = requireRole('admin', 'team_lider');
const leaderOnly = requireRole('admin', 'team_lider');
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
app.get('/api/dashboard', requireAuth, (req, res) => {
 if(!isLeader(req))return res.json({totals:{items:0,units:0,low:0,zeroed:0},users:0,movementsToday:0,lowItems:[],recent:[],chart:[],byCategory:[]});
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
  res.json({ items: items.map(i => { const x=publicItem(i); if(!isLeader(req)){delete x.quantity;delete x.min_stock;delete x.status;} return x; }), categories });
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

app.delete('/api/items/:id', requireAuth, leaderOnly, (req, res) => {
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
app.get('/api/movements', requireAuth, leaderOnly, (req, res) => {
  const { where, params } = movementQuery(req.query);
  const limit = Math.min(500, Math.max(1, intOr(req.query.limit, 100)));
  const movements = db.prepare(
    `SELECT m.* FROM movements m ${where} ORDER BY m.id DESC LIMIT ?`).all(...params, limit);
  const summary = db.prepare(`
    SELECT m.type, COUNT(*) AS count, COALESCE(SUM(ABS(m.delta)),0) AS units
    FROM movements m ${where} GROUP BY m.type`).all(...params);
  res.json({ movements, summary });
});
app.get('/api/movements.csv', requireAuth, leaderOnly, (req, res) => {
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
  const role = normalizeRole(b.role || 'operador');
  if (!name || !login) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe nome e login.'); }
  if (!ROLES.includes(role)) { removePhoto(req.file?.filename); return fail(res, 400, 'Nível de acesso inválido.'); }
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
  const role = normalizeRole(b.role || user.role);
  const active = b.active === undefined ? user.active : (b.active === '1' || b.active === 'true' ? 1 : 0);
  if (!name) { removePhoto(req.file?.filename); return fail(res, 400, 'Informe o nome.'); }
  if (!ROLES.includes(role)) { removePhoto(req.file?.filename); return fail(res, 400, 'Nível de acesso inválido.'); }
  if (b.password && String(b.password).length < 8) { removePhoto(req.file?.filename); return fail(res, 400, 'A senha precisa ter pelo menos 8 caracteres.'); }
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

// ---------------------------------------------------------------- solicitações e atendimento
const attendantOnly = requireRole('admin','team_lider');
const validQty = (v) => Number.isSafeInteger(Number(v)) && Number(v) > 0 && Number(v) <= 100000;
const requestSelect = `SELECT r.*,i.name AS item_name,i.code AS item_code,i.location AS expected_location,
 u.name AS requester_name,a.name AS attendant_name
 FROM requests r JOIN items i ON i.id=r.item_id JOIN users u ON u.id=r.requester_id
 LEFT JOIN users a ON a.id=r.attendant_id`;
app.get('/api/requests',requireAuth,(req,res)=>{
 const own=!isLeader(req);
 const rows=db.prepare(requestSelect+(own?' WHERE r.requester_id=?':'')+' ORDER BY r.id DESC LIMIT 500').all(...(own?[req.user.id]:[]));
 res.json({requests:rows});
});
app.post('/api/requests',requireAuth,(req,res)=>{
 const {item_id,quantity,note}=req.body||{};
 if(!validQty(quantity))return fail(res,400,'Quantidade inválida.');
 if(!String(note||'').trim())return fail(res,400,'Justifique o motivo da solicitação.');
 const item=db.prepare('SELECT id FROM items WHERE id=? AND active=1').get(intOr(item_id));
 if(!item)return fail(res,404,'Ferramenta não encontrada.');
 const info=db.prepare('INSERT INTO requests(item_id,requester_id,quantity,note) VALUES(?,?,?,?)').run(item.id,req.user.id,Number(quantity),String(note||'').slice(0,500));
 res.status(201).json({request:db.prepare(requestSelect+' WHERE r.id=?').get(info.lastInsertRowid)});
});
app.post('/api/requests/:id/cancel',requireAuth,(req,res)=>{
 const r=db.prepare('SELECT * FROM requests WHERE id=?').get(intOr(req.params.id));
 if(!r)return fail(res,404,'Solicitação não encontrada.');
 if(r.requester_id!==req.user.id && !isLeader(req))return fail(res,403,'Sem permissão.');
 if(r.status!=='pendente')return fail(res,409,'Só é possível cancelar solicitações pendentes.');
 db.prepare("UPDATE requests SET status='cancelada' WHERE id=?").run(r.id);
 res.json({ok:true});
});
app.post('/api/requests/:id/action',requireAuth,attendantOnly,(req,res)=>{
 const action=String(req.body?.action||'');
 if(!['aceitar','recusar','entregar','devolver'].includes(action))return fail(res,400,'Ação inválida.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const r=db.prepare('SELECT * FROM requests WHERE id=?').get(intOr(req.params.id));
  if(!r){db.exec('ROLLBACK');return fail(res,404,'Solicitação não encontrada.');}
  const next={aceitar:'aceita',recusar:'recusada',entregar:'entregue',devolver:'devolvida'}[action];
  const expected=action==='devolver'?'entregue':action==='entregar'?'aceita':'pendente';
  if(r.status!==expected){db.exec('ROLLBACK');return fail(res,409,'A solicitação mudou de status. Atualize a tela.');}
  if(action==='recusar'&&!String(req.body?.reason||'').trim()){db.exec('ROLLBACK');return fail(res,400,'Informe o motivo da recusa.');}
  if(action==='entregar'||action==='devolver'){
   const item=db.prepare('SELECT * FROM items WHERE id=? AND active=1').get(r.item_id);
   if(!item){db.exec('ROLLBACK');return fail(res,404,'Ferramenta indisponível.');}
   const delta=action==='entregar'?-r.quantity:r.quantity;
   if(item.quantity+delta<0){db.exec('ROLLBACK');return fail(res,409,'Estoque insuficiente para atender.');}
   db.prepare("UPDATE items SET quantity=?,updated_at=datetime('now','localtime') WHERE id=?").run(item.quantity+delta,item.id);
   db.prepare(`INSERT INTO movements(item_id,item_name,type,quantity,delta,balance_after,user_id,user_name,requester,note)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(item.id,item.name,action==='entregar'?'saida':'devolucao',r.quantity,delta,item.quantity+delta,req.user.id,req.user.name,
    db.prepare('SELECT name FROM users WHERE id=?').get(r.requester_id).name,'Solicitação #'+r.id);
  }
  db.prepare(`UPDATE requests SET status=?, attendant_id=?, refusal_reason=CASE WHEN ?='recusar' THEN ? ELSE refusal_reason END,
   attended_at=CASE WHEN ? IN ('aceitar','recusar') THEN datetime('now','localtime') ELSE attended_at END,
   delivered_at=CASE WHEN ?='entregar' THEN datetime('now','localtime') ELSE delivered_at END,
   returned_at=CASE WHEN ?='devolver' THEN datetime('now','localtime') ELSE returned_at END WHERE id=?`).run(next,req.user.id,action,String(req.body?.reason||''),action,action,action,r.id);
  db.exec('COMMIT');res.json({ok:true});
 }catch(e){try{db.exec('ROLLBACK')}catch{}throw e;}
});
// ---------------------------------------------------------------- checklist de localização
app.get('/api/checklists',requireAuth,leaderOnly,(req,res)=>{
 const runs=db.prepare(`SELECT c.*,u.name AS inspector_name,
 (SELECT COUNT(*) FROM checklist_entries e WHERE e.run_id=c.id) AS checked,
 (SELECT COUNT(*) FROM checklist_entries e WHERE e.run_id=c.id AND e.result NOT IN ('conforme','nao_verificada')) AS divergent
 FROM checklist_runs c JOIN users u ON u.id=c.inspector_id ORDER BY c.id DESC LIMIT 100`).all();
 res.json({runs});
});
app.post('/api/checklists',requireAuth,attendantOnly,(req,res)=>{
 const info=db.prepare('INSERT INTO checklist_runs(inspector_id) VALUES(?)').run(req.user.id);
 res.status(201).json({id:Number(info.lastInsertRowid)});
});
app.get('/api/checklists/:id',requireAuth,leaderOnly,(req,res)=>{
 const run=db.prepare('SELECT c.*,u.name AS inspector_name FROM checklist_runs c JOIN users u ON u.id=c.inspector_id WHERE c.id=?').get(intOr(req.params.id));
 if(!run)return fail(res,404,'Checklist não encontrado.');
 const items=db.prepare(`SELECT i.id,i.code,i.name,i.location,i.quantity,
 COALESCE((SELECT SUM(r.quantity) FROM requests r WHERE r.item_id=i.id AND r.status='entregue'),0) AS on_loan,
 COALESCE((SELECT SUM(x.quantity) FROM external_loans x WHERE x.item_id=i.id AND x.active=1),0) AS external_loaned,
 e.result,e.observed_location,e.note,e.checked_at
 FROM items i LEFT JOIN checklist_entries e ON e.item_id=i.id AND e.run_id=? WHERE i.active=1 ORDER BY i.name`).all(run.id);
 res.json({run,items});
});
app.post('/api/checklists/:id/check',requireAuth,attendantOnly,(req,res)=>{
 const run=db.prepare('SELECT * FROM checklist_runs WHERE id=?').get(intOr(req.params.id));
 if(!run)return fail(res,404,'Checklist não encontrado.');
 if(run.closed_at)return fail(res,409,'Checklist encerrado.');
 const {item_id,result,observed_location,note}=req.body||{};
 if(!['conforme','local_incorreto','nao_encontrada','danificada','nao_verificada'].includes(result))return fail(res,400,'Resultado inválido.');
 const item=db.prepare('SELECT * FROM items WHERE id=? AND active=1').get(intOr(item_id));
 if(!item)return fail(res,404,'Ferramenta não encontrada.');
 db.prepare(`INSERT INTO checklist_entries(run_id,item_id,expected_location,result,observed_location,note)
 VALUES(?,?,?,?,?,?) ON CONFLICT(run_id,item_id) DO UPDATE SET result=excluded.result,observed_location=excluded.observed_location,
 note=excluded.note,checked_at=datetime('now','localtime')`).run(run.id,item.id,item.location,result,String(observed_location||'').slice(0,120),String(note||'').slice(0,500));
 res.json({ok:true});
});
app.post('/api/checklists/:id/close',requireAuth,attendantOnly,(req,res)=>{
 const info=db.prepare("UPDATE checklist_runs SET closed_at=datetime('now','localtime') WHERE id=? AND closed_at IS NULL").run(intOr(req.params.id));
 if(!info.changes)return fail(res,409,'Checklist não encontrado ou já encerrado.');
 res.json({ok:true});
});
db.exec(`CREATE TABLE IF NOT EXISTS external_loans(
 id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES items(id),
 borrower TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
 location TEXT, note TEXT, active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);`);
app.get('/api/external-loans',requireAuth,leaderOnly,(req,res)=>{
 const loans=db.prepare(`SELECT e.*,i.name AS item_name,i.code AS item_code,i.quantity AS available
 FROM external_loans e JOIN items i ON i.id=e.item_id ORDER BY e.id DESC`).all();
 const alerts=db.prepare(`SELECT i.id,i.name,i.code,i.quantity AS available,
 COALESCE((SELECT SUM(e.quantity) FROM external_loans e WHERE e.item_id=i.id AND e.active=1),0) AS external_loaned,
 COALESCE((SELECT SUM(r.quantity) FROM requests r WHERE r.item_id=i.id AND r.status='entregue'),0) AS system_loaned
 FROM items i WHERE i.active=1`).all().filter(x=>x.available===0||x.external_loaned+x.system_loaned>0);
 const pending=db.prepare(`SELECT r.id,i.name,r.quantity,i.quantity AS available FROM requests r JOIN items i ON i.id=r.item_id WHERE r.status IN ('pendente','aceita') AND r.quantity>i.quantity`).all();
 res.json({loans,alerts,pending});
});
app.post('/api/external-loans',requireAuth,leaderOnly,(req,res)=>{
 const b=req.body||{};const item=db.prepare('SELECT id FROM items WHERE id=? AND active=1').get(intOr(b.item_id));
 if(!item)return fail(res,404,'Ferramenta não encontrada.');
 if(!validQty(b.quantity)||!String(b.borrower||'').trim())return fail(res,400,'Informe responsável e quantidade.');
 const info=db.prepare('INSERT INTO external_loans(item_id,borrower,quantity,location,note) VALUES(?,?,?,?,?)').run(item.id,String(b.borrower).slice(0,100),Number(b.quantity),String(b.location||'').slice(0,120),String(b.note||'').slice(0,500));
 res.status(201).json({id:Number(info.lastInsertRowid)});
});
app.post('/api/external-loans/:id/return',requireAuth,leaderOnly,(req,res)=>{
 const info=db.prepare('UPDATE external_loans SET active=0 WHERE id=? AND active=1').run(intOr(req.params.id));
 if(!info.changes)return fail(res,409,'Registro inexistente ou já encerrado.');res.json({ok:true});
});
app.get('/health', (_req,res)=>res.status(200).send('ok'));
// Backup do banco inteiro (só admin): baixe antes de qualquer deploy.
app.get('/api/backup', requireAuth, adminOnly, (_req, res) => {
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
  res.download(path.join(DATA_DIR, 'controle.db'), `controle-backup-${new Date().toISOString().slice(0,10)}.db`);
});
console.log('Banco de dados em:', path.join(DATA_DIR, 'controle.db'));
// ---------------------------------------------------------------- estáticos/erros

// Checklist por celula: configuracao admin, leitura por montador e alertas persistentes.
db.exec(`
CREATE TABLE IF NOT EXISTS cells(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS cell_tools(cell_id INTEGER NOT NULL REFERENCES cells(id), item_id INTEGER NOT NULL REFERENCES items(id), expected INTEGER NOT NULL CHECK(expected>0), PRIMARY KEY(cell_id,item_id));
CREATE TABLE IF NOT EXISTS cell_checks(id INTEGER PRIMARY KEY, cell_id INTEGER NOT NULL REFERENCES cells(id), user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at TEXT);
CREATE TABLE IF NOT EXISTS cell_scans(check_id INTEGER NOT NULL REFERENCES cell_checks(id), item_id INTEGER NOT NULL REFERENCES items(id), observed INTEGER NOT NULL CHECK(observed>=0), PRIMARY KEY(check_id,item_id));
`);
// Migra bancos antigos sem apagar usuarios, senhas ou historico.
const oldUserSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql||'';
if (!oldUserSchema.includes("'team_lider'")) {
 db.exec(`PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;
 CREATE TABLE users_new (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
 login TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','team_lider','operador','consulta','montador')),
 photo TEXT, active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
 INSERT INTO users_new(id,name,login,password_hash,role,photo,active,created_at)
 SELECT id,name,login,password_hash,
 CASE lower(trim(replace(role,' ','_')))
  WHEN 'administrador' THEN 'admin'
  WHEN 'lider' THEN 'team_lider'
  WHEN 'teamleader' THEN 'team_lider'
  WHEN 'lider_de_equipe' THEN 'team_lider'
  ELSE lower(trim(replace(role,' ','_'))) END,
 photo,active,created_at FROM users;
 DROP TABLE users;
 ALTER TABLE users_new RENAME TO users;
 COMMIT; PRAGMA foreign_keys=ON;`);
 const issues=db.prepare('PRAGMA foreign_key_check').all();
 if(issues.length)throw new Error('Falha na integridade da migracao de usuarios.');
}
const cellAccess=requireRole('admin','team_lider','montador','consulta');
// Histórico de checklists por célula: administradores veem todos; demais usuários, apenas os próprios.
app.get('/api/cell-checks',requireAuth,leaderOnly,(req,res)=>{
 const ownOnly='';
 const args=[];
 const history=db.prepare(`
  SELECT r.id,r.cell_id,c.name AS cell,u.name AS inspector,r.created_at,r.closed_at,
   (SELECT COUNT(*) FROM cell_tools t LEFT JOIN cell_scans s ON s.check_id=r.id AND s.item_id=t.item_id
     WHERE t.cell_id=r.cell_id AND COALESCE(s.observed,0)<>t.expected)
   +
   (SELECT COUNT(*) FROM cell_scans s WHERE s.check_id=r.id AND NOT EXISTS
     (SELECT 1 FROM cell_tools t WHERE t.cell_id=r.cell_id AND t.item_id=s.item_id)) AS divergences
  FROM cell_checks r JOIN cells c ON c.id=r.cell_id JOIN users u ON u.id=r.user_id
  ${ownOnly} ORDER BY r.id DESC LIMIT 300
 `).all(...args);
 res.json({history});
});
app.get('/api/cells',requireAuth,cellAccess,(req,res)=>{
 const cells=db.prepare('SELECT id,name FROM cells WHERE active=1 ORDER BY name').all();
 res.json({cells});
});
app.post('/api/cells',requireAuth,leaderOnly,(req,res)=>{
 const name=String(req.body.name||'').trim().slice(0,100);
 if(!name)return fail(res,400,'Informe o nome da celula.');
 try{res.json({id:Number(db.prepare('INSERT INTO cells(name) VALUES(?)').run(name).lastInsertRowid)});}catch{return fail(res,409,'Celula ja cadastrada.');}
});
app.get('/api/cells/:id/tools',requireAuth,cellAccess,(req,res)=>{
 const cell=db.prepare('SELECT * FROM cells WHERE id=? AND active=1').get(intOr(req.params.id));
 if(!cell)return fail(res,404,'Celula inexistente.');
 const tools=req.user.role==='montador'
  ? db.prepare('SELECT i.id,i.name FROM cell_tools t JOIN items i ON i.id=t.item_id WHERE t.cell_id=? ORDER BY i.name').all(cell.id)
  : db.prepare('SELECT i.id,i.name,i.code,t.expected FROM cell_tools t JOIN items i ON i.id=t.item_id WHERE t.cell_id=? ORDER BY i.name').all(cell.id);
 res.json({cell,tools});
});
app.post('/api/cells/:id/tools',requireAuth,leaderOnly,(req,res)=>{
 const cell=db.prepare('SELECT id FROM cells WHERE id=? AND active=1').get(intOr(req.params.id));
 const item=db.prepare('SELECT id FROM items WHERE code=? COLLATE NOCASE AND active=1').get(String(req.body.code||'').trim());
 const expected=Number(req.body.expected);
 if(!cell||!item||!Number.isSafeInteger(expected)||expected<1||expected>100000)return fail(res,400,'Celula, codigo ou quantidade invalidos.');
 db.prepare('INSERT INTO cell_tools(cell_id,item_id,expected) VALUES(?,?,?) ON CONFLICT(cell_id,item_id) DO UPDATE SET expected=excluded.expected').run(cell.id,item.id,expected);
 res.json({ok:true});
});
app.delete('/api/cells/:id/tools/:item',requireAuth,leaderOnly,(req,res)=>{
 db.prepare('DELETE FROM cell_tools WHERE cell_id=? AND item_id=?').run(intOr(req.params.id),intOr(req.params.item));res.json({ok:true});
});
app.post('/api/cell-checks',requireAuth,cellAccess,(req,res)=>{
 const id=intOr(req.body.cell_id);
 if(!db.prepare('SELECT id FROM cells WHERE id=? AND active=1').get(id))return fail(res,404,'Celula inexistente.');
 if(!db.prepare('SELECT 1 FROM cell_tools WHERE cell_id=?').get(id))return fail(res,400,'Celula sem ferramentas configuradas.');
 const run=db.prepare('INSERT INTO cell_checks(cell_id,user_id) VALUES(?,?)').run(id,req.user.id);
 res.json({id:Number(run.lastInsertRowid)});
});
function checkOwned(req,res){const run=db.prepare('SELECT * FROM cell_checks WHERE id=?').get(intOr(req.params.id));if(!run){fail(res,404,'Checklist nao encontrado.');return null;}if(!isLeader(req)&&run.user_id!==req.user.id){fail(res,403,'Checklist de outro colaborador.');return null;}return run;}
app.get('/api/cell-checks/:id',requireAuth,leaderOnly,(req,res)=>{
 const run=checkOwned(req,res);if(!run)return;
 const tools=db.prepare(`SELECT i.id,i.name,i.code,t.expected,s.observed FROM cell_tools t JOIN items i ON i.id=t.item_id LEFT JOIN cell_scans s ON s.item_id=i.id AND s.check_id=? WHERE t.cell_id=? ORDER BY i.name`).all(run.id,run.cell_id);
 const extra=db.prepare(`SELECT i.id,i.name,i.code,0 AS expected,s.observed FROM cell_scans s JOIN items i ON i.id=s.item_id WHERE s.check_id=? AND NOT EXISTS(SELECT 1 FROM cell_tools t WHERE t.cell_id=? AND t.item_id=s.item_id)`).all(run.id,run.cell_id);
 const who=db.prepare('SELECT u.name AS inspector,c.name AS cell FROM cell_checks r JOIN users u ON u.id=r.user_id JOIN cells c ON c.id=r.cell_id WHERE r.id=?').get(run.id);
 res.json({run:{...run,...who},tools:[...tools,...extra]});
});
app.get('/api/cell-checks/:id/current',requireAuth,cellAccess,(req,res)=>{
 const run=checkOwned(req,res);if(!run)return;
 const total=db.prepare('SELECT COUNT(*) AS n FROM cell_tools WHERE cell_id=?').get(run.cell_id).n;
 const completed=db.prepare('SELECT COUNT(*) AS n FROM cell_scans WHERE check_id=?').get(run.id).n;
 const current=db.prepare(`SELECT i.id,i.name,i.photo FROM cell_tools t JOIN items i ON i.id=t.item_id
  LEFT JOIN cell_scans s ON s.check_id=? AND s.item_id=i.id WHERE t.cell_id=? AND s.item_id IS NULL ORDER BY i.name LIMIT 1`).get(run.id,run.cell_id);
 res.json({run:{id:run.id,closed_at:run.closed_at},current:current?{...current,photo:current.photo?'/uploads/'+current.photo:null}:null,completed,total});
});
app.post('/api/cell-checks/:id/scan',requireAuth,cellAccess,(req,res)=>{
 const run=checkOwned(req,res);if(!run)return;
 if(run.closed_at)return fail(res,409,'Checklist encerrado.');
 const code=String(req.body.code||'').trim();
 const quantity=Number(req.body.quantity);
 if(!code)return fail(res,400,'Bipe o código da peça.');
 if(!Number.isSafeInteger(quantity)||quantity<0||quantity>100000)return fail(res,400,'Quantidade inválida.');
 const current=db.prepare(`SELECT i.id,i.code,t.expected FROM cell_tools t JOIN items i ON i.id=t.item_id
  LEFT JOIN cell_scans s ON s.check_id=? AND s.item_id=i.id WHERE t.cell_id=? AND s.item_id IS NULL ORDER BY i.name LIMIT 1`).get(run.id,run.cell_id);
 if(!current)return fail(res,409,'Todas as peças desta célula já foram conferidas.');
 if(String(current.code||'').toLowerCase()!==code.toLowerCase())return fail(res,409,'Código divergente. Confira a etiqueta da peça exibida e tente novamente.');
 db.prepare('INSERT INTO cell_scans(check_id,item_id,observed) VALUES(?,?,?)').run(run.id,current.id,quantity);
 const divergence=quantity===current.expected?null:`Quantidade divergente: foi informado ${quantity}.`;
 res.json({ok:true,divergence});
});
app.post('/api/cell-checks/:id/close',requireAuth,cellAccess,(req,res)=>{
 const run=checkOwned(req,res);if(!run)return;
 // Pendentes ao finalizar entram como divergência no histórico/alertas.
 db.prepare('UPDATE cell_checks SET closed_at=CURRENT_TIMESTAMP WHERE id=? AND closed_at IS NULL').run(run.id);
 res.json({ok:true});
});
app.get('/api/cell-alerts',requireAuth,leaderOnly,(req,res)=>{
 const rows=db.prepare(`SELECT r.id,c.name AS cell,u.name AS inspector,r.closed_at,i.name AS tool,i.code,t.expected,COALESCE(s.observed,0) AS observed FROM cell_checks r JOIN cells c ON c.id=r.cell_id JOIN users u ON u.id=r.user_id JOIN cell_tools t ON t.cell_id=r.cell_id JOIN items i ON i.id=t.item_id LEFT JOIN cell_scans s ON s.check_id=r.id AND s.item_id=t.item_id WHERE r.closed_at IS NOT NULL AND COALESCE(s.observed,0)<>t.expected ORDER BY r.id DESC LIMIT 200`).all();
 const extras=db.prepare(`SELECT r.id,c.name AS cell,u.name AS inspector,r.closed_at,i.name AS tool,i.code,0 AS expected,s.observed FROM cell_checks r JOIN cells c ON c.id=r.cell_id JOIN users u ON u.id=r.user_id JOIN cell_scans s ON s.check_id=r.id JOIN items i ON i.id=s.item_id WHERE r.closed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cell_tools t WHERE t.cell_id=r.cell_id AND t.item_id=s.item_id) ORDER BY r.id DESC LIMIT 100`).all();
 res.json({alerts:[...rows,...extras]});
});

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
