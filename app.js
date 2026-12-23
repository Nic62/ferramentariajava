'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPE = { entrada: '⬇️ Entrada', saida: '⬆️ Saída', devolucao: '↩️ Devolução', ajuste: '✏️ Ajuste' };
const ROLE = { admin: 'Administrador', operador: 'Operador', consulta: 'Consulta' };
let me = null;
let itemsCache = [];

async function api(path, options = {}) {
  const res = await fetch(path, options);
  if (res.status === 401 && me) { location.reload(); throw new Error('Sessão expirada.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro inesperado.');
  return data;
}
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  setTimeout(() => t.classList.add('hidden'), 3800);
}
const fmtDate = (s) => {
  if (!s) return '';
  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d) ? s : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};
const canWrite = () => me && (me.role === 'admin' || me.role === 'operador');

// ---------------------------------------------------------------- login/boot
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    const { user } = await api('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: fd.get('login'), password: fd.get('password') }),
    });
    start(user);
  } catch (err) {
    const el = $('#login-error');
    el.textContent = err.message;
    el.classList.remove('hidden');
  }
});
async function boot() {
  try {
    const { user } = await api('/api/me');
    start(user);
  } catch {
    $('#login-screen').classList.remove('hidden');
  }
}
function start(user) {
  me = user;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#me-name').textContent = user.name;
  $('#me-role').textContent = ROLE[user.role] || user.role;
  $('#me-photo').src = user.photo || avatarFallback(user.name);
  $('#nav-users').classList.toggle('hidden', user.role !== 'admin');
  document.querySelectorAll('.write-only').forEach((el) =>
    el.classList.toggle('hidden', !canWrite()));
  loadDashboard();
  loadItems();
}
function avatarFallback(name) {
  const initials = name.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84"><rect width="84" height="84" fill="#0f6fde"/><text x="50%" y="58%" font-size="32" fill="#fff" text-anchor="middle" font-family="sans-serif" font-weight="bold">${initials}</text></svg>`);
}
$('#btn-logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.reload();
});

// ---------------------------------------------------------------- navegação
document.querySelectorAll('#nav button').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});
function showView(view) {
  document.querySelectorAll('#nav button').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((s) =>
    s.classList.toggle('hidden', s.id !== `view-${view}`));
  if (view === 'dashboard') loadDashboard();
  if (view === 'items') loadItems();
  if (view === 'movements') loadMovements();
  if (view === 'reports') loadReportFilters().then(() => loadReport());
  if (view === 'users') loadUsers();
}

// ---------------------------------------------------------------- dashboard
async function loadDashboard() {
  const d = await api('/api/dashboard');
  const t = d.totals;
  $('#dash-cards').innerHTML = [
    [t.items, 'Itens cadastrados', ''],
    [t.units, 'Unidades em estoque', 'ok'],
    [t.low, 'Itens com estoque baixo', 'warn'],
    [t.zeroed, 'Itens zerados', 'bad'],
    [d.movementsToday, 'Movimentações hoje', ''],
    [d.users, 'Usuários ativos', ''],
  ].map(([n, l, c]) => `<div class="stat ${c}"><div class="num">${n}</div><div class="lbl">${l}</div></div>`).join('');
  drawChart(d.chart);
  const max = Math.max(1, ...d.byCategory.map((c) => c.units));
  $('#dash-categories').innerHTML = d.byCategory.length
    ? d.byCategory.map((c) => `<div class="bar-row"><span>${esc(c.category)}</span>
        <span class="bar"><i style="width:${Math.round(c.units / max * 100)}%"></i></span>
        <strong>${c.units}</strong></div>`).join('')
    : '<p class="muted">Nenhum item cadastrado ainda.</p>';
  $('#dash-low').innerHTML = d.lowItems.length
    ? d.lowItems.map((i) => `<div class="row"><span>${esc(i.name)}</span>
        <span class="badge ${i.status}">${i.quantity} un. (mín. ${i.min_stock})</span></div>`).join('')
    : '<p class="muted">Nada em falta. 🎉</p>';
  $('#dash-recent').innerHTML = d.recent.length
    ? d.recent.map(movementRow).join('')
    : '<p class="muted">Nenhuma movimentação ainda.</p>';
}
function drawChart(chart) {
  const canvas = $('#chart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width = canvas.offsetWidth * 2;
  const H = canvas.height = 440;
  ctx.clearRect(0, 0, W, H);
  if (!chart.length) {
    ctx.fillStyle = '#66788a'; ctx.font = '28px sans-serif';
    ctx.fillText('Sem movimentações nos últimos 14 dias.', 20, 60);
    return;
  }
  const max = Math.max(1, ...chart.flatMap((c) => [c.entradas, c.saidas]));
  const bw = W / chart.length;
  chart.forEach((c, i) => {
    const x = i * bw;
    const eh = (c.entradas / max) * (H - 90);
    const sh = (c.saidas / max) * (H - 90);
    ctx.fillStyle = '#12805c';
    ctx.fillRect(x + bw * 0.12, H - 50 - eh, bw * 0.32, eh);
    ctx.fillStyle = '#c0392b';
    ctx.fillRect(x + bw * 0.52, H - 50 - sh, bw * 0.32, sh);
    ctx.fillStyle = '#66788a'; ctx.font = '20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(c.day.slice(8, 10) + '/' + c.day.slice(5, 7), x + bw / 2, H - 16);
  });
  ctx.textAlign = 'left'; ctx.font = '24px sans-serif';
  ctx.fillStyle = '#12805c'; ctx.fillRect(10, 8, 26, 18);
  ctx.fillStyle = '#17212b'; ctx.fillText('Entradas', 44, 24);
  ctx.fillStyle = '#c0392b'; ctx.fillRect(190, 8, 26, 18);
  ctx.fillStyle = '#17212b'; ctx.fillText('Saídas', 224, 24);
}
function movementRow(m) {
  const sign = m.delta > 0 ? '+' : '';
  return `<div class="row"><div>
      <span class="tag ${m.type}">${TYPE[m.type] || m.type}</span>
      <strong>${esc(m.item_name)}</strong> <span class="muted">(${sign}${m.delta} · saldo ${m.balance_after})</span>
      <div class="muted">${fmtDate(m.created_at)} · por ${esc(m.user_name)}${m.requester ? ` · retirante: ${esc(m.requester)}` : ''}${m.note ? ` · ${esc(m.note)}` : ''}</div>
    </div></div>`;
}

// ---------------------------------------------------------------- itens
let searchTimer;
['item-search', 'item-category', 'item-availability'].forEach((id) => {
  $('#' + id).addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadItems, 250);
  });
});
async function loadItems() {
  const params = new URLSearchParams({
    q: $('#item-search').value, category: $('#item-category').value,
    availability: $('#item-availability').value,
  });
  const { items, categories } = await api('/api/items?' + params);
  if (!$('#item-search').value && !$('#item-category').value) itemsCache = items;
  const sel = $('#item-category');
  const current = sel.value;
  sel.innerHTML = '<option value="">Todas as categorias</option>' +
    categories.map((c) => `<option ${c === current ? 'selected' : ''}>${esc(c)}</option>`).join('');
  $('#items-empty').classList.toggle('hidden', items.length > 0);
  $('#items-grid').innerHTML = items.map((i) => `
    <article class="item-card">
      ${i.photo ? `<img src="${i.photo}" alt="">` : '<div class="no-photo">🧰</div>'}
      <div class="item-body">
        <h3>${esc(i.name)}</h3>
        <div class="muted">${[i.code && 'Cód. ' + esc(i.code), esc(i.category || ''), i.location && '📍 ' + esc(i.location)].filter(Boolean).join(' · ')}</div>
        <div style="display:flex;justify-content:space-between;align-items:end;margin-top:8px">
          <span><span class="qty">${i.quantity}</span> <span class="muted">un.</span></span>
          <span class="badge ${i.status}">${i.status === 'ok' ? '✅ Disponível' : i.status === 'baixo' ? '⚠️ Estoque baixo' : '⛔ Zerado'}</span>
        </div>
        <div class="muted">Mínimo: ${i.min_stock}${i.description ? ' · ' + esc(i.description) : ''}</div>
      </div>
      ${canWrite() ? `<div class="item-actions">
        <button class="btn small primary" onclick="openMovement('saida', ${i.id})">Retirar</button>
        <button class="btn small" onclick="openMovement('devolucao', ${i.id})">Devolver</button>
        <button class="btn small" onclick="openMovement('entrada', ${i.id})">Entrada</button>
        <button class="btn small" onclick="openItemForm(${i.id})">Editar</button>
        ${me.role === 'admin' ? `<button class="btn small" onclick="deleteItem(${i.id}, '${esc(i.name).replaceAll("'", "\\'")}')">Excluir</button>` : ''}
      </div>` : ''}
    </article>`).join('');
}
$('#btn-new-item').addEventListener('click', () => openItemForm());
async function openItemForm(id) {
  if (!itemsCache.length) await loadItems();
  const item = id ? itemsCache.find((i) => i.id === id) : null;
  openModal(`
    <h3>${item ? 'Editar item' : 'Novo item'}</h3>
    <form id="item-form">
      <div class="form-grid">
        <label class="full">Nome *<input name="name" required value="${esc(item?.name || '')}"></label>
        <label>Código<input name="code" value="${esc(item?.code || '')}" placeholder="ex.: FER-001"></label>
        <label>Categoria<input name="category" value="${esc(item?.category || '')}" placeholder="ex.: Elétrica"></label>
        ${item ? '' : '<label>Quantidade inicial<input name="quantity" type="number" min="0" value="0"></label>'}
        <label>Estoque mínimo<input name="min_stock" type="number" min="0" value="${item?.min_stock ?? 0}"></label>
        <label>Localização<input name="location" value="${esc(item?.location || '')}" placeholder="ex.: Prateleira A2"></label>
        <label class="full">Descrição<textarea name="description" rows="2">${esc(item?.description || '')}</textarea></label>
        <label class="full">Foto do item<input name="photo" type="file" accept="image/*">
          ${item?.photo ? `<img class="photo-preview" src="${item.photo}">` : ''}</label>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Salvar</button>
      </div>
    </form>`);
  $('#item-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(item ? `/api/items/${item.id}` : '/api/items', {
        method: item ? 'PUT' : 'POST', body: new FormData(e.target),
      });
      closeModal(); toast('Item salvo!'); loadItems(); loadDashboard();
    } catch (err) { toast(err.message, true); }
  });
}
async function deleteItem(id, name) {
  if (!confirm(`Excluir "${name}" do estoque? O histórico de movimentações é mantido.`)) return;
  try {
    await api(`/api/items/${id}`, { method: 'DELETE' });
    toast('Item excluído.'); itemsCache = []; loadItems();
  } catch (err) { toast(err.message, true); }
}

// ---------------------------------------------------------------- movimentações
async function loadMovements() {
  const { movements } = await api('/api/movements?limit=100');
  $('#movements-list').innerHTML = movements.length
    ? movements.map(movementRow).join('')
    : '<p class="muted">Nenhuma movimentação registrada ainda.</p>';
}
$('#btn-new-movement').addEventListener('click', () => openMovement('saida'));
document.querySelectorAll('[data-quick]').forEach((b) =>
  b.addEventListener('click', () => openMovement(b.dataset.quick)));
async function openMovement(type = 'saida', itemId) {
  const { items } = await api('/api/items');
  itemsCache = items;
  if (!items.length) return toast('Cadastre um item primeiro.', true);
  openModal(`
    <h3>Nova movimentação</h3>
    <form id="movement-form">
      <label>Tipo<select name="type" id="mov-type">
        ${Object.entries(TYPE).map(([v, l]) => `<option value="${v}" ${v === type ? 'selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <label>Item<select name="item_id" id="mov-item">
        ${items.map((i) => `<option value="${i.id}" ${i.id === itemId ? 'selected' : ''}>${esc(i.name)} — ${i.quantity} un. em estoque</option>`).join('')}
      </select></label>
      <label id="mov-qty-label">Quantidade<input name="quantity" type="number" min="0" value="1" required></label>
      <label id="mov-requester">Quem retirou / devolveu *<input name="requester" placeholder="nome do colaborador"></label>
      <label>Observação<input name="note" placeholder="opcional"></label>
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Registrar</button>
      </div>
    </form>`);
  const sync = () => {
    const t = $('#mov-type').value;
    $('#mov-requester').classList.toggle('hidden', !(t === 'saida' || t === 'devolucao'));
    $('#mov-qty-label').firstChild.textContent =
      t === 'ajuste' ? 'Nova quantidade total contada' : 'Quantidade';
  };
  $('#mov-type').addEventListener('change', sync); sync();
  $('#movement-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { item } = await api('/api/movements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(fd)),
      });
      closeModal();
      toast(`Movimentação registrada. Saldo de "${item.name}": ${item.quantity} un.`);
      loadItems(); loadMovements(); loadDashboard();
    } catch (err) { toast(err.message, true); }
  });
}

// ---------------------------------------------------------------- relatórios
async function loadReportFilters() {
  const [{ items }, { users }] = await Promise.all([api('/api/items'), api('/api/users')]);
  $('#report-item').innerHTML = '<option value="">Todos</option>' +
    items.map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('');
  $('#report-user').innerHTML = '<option value="">Todos</option>' +
    users.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
}
function reportParams() {
  const fd = new FormData($('#report-filters'));
  return new URLSearchParams([...fd.entries()].filter(([, v]) => v));
}
async function loadReport() {
  const { movements, summary } = await api('/api/movements?limit=500&' + reportParams());
  $('#report-summary').innerHTML = summary.length
    ? summary.map((s) => `<div class="stat"><div class="num">${s.units}</div>
        <div class="lbl">${TYPE[s.type]} · ${s.count} registro(s)</div></div>`).join('')
    : '<p class="muted">Nenhuma movimentação no filtro escolhido.</p>';
  $('#report-table').innerHTML = `
    <tr><th>Data/Hora</th><th>Item</th><th>Tipo</th><th>Qtd.</th><th>Saldo</th><th>Responsável</th><th>Retirante</th><th>Obs.</th></tr>
    ${movements.map((m) => `<tr>
      <td>${fmtDate(m.created_at)}</td><td>${esc(m.item_name)}</td>
      <td><span class="tag ${m.type}">${TYPE[m.type]}</span></td>
      <td>${m.delta > 0 ? '+' : ''}${m.delta}</td><td>${m.balance_after}</td>
      <td>${esc(m.user_name)}</td><td>${esc(m.requester || '—')}</td><td>${esc(m.note || '—')}</td>
    </tr>`).join('')}`;
}
$('#report-filters').addEventListener('submit', (e) => { e.preventDefault(); loadReport(); });
$('#btn-csv').addEventListener('click', () => {
  window.location = '/api/movements.csv?' + reportParams();
});

// ---------------------------------------------------------------- usuários
async function loadUsers() {
  const { users } = await api('/api/users');
  $('#users-table').innerHTML = `
    <tr><th></th><th>Nome</th><th>Login</th><th>Nível</th><th>Status</th><th></th></tr>
    ${users.map((u) => `<tr>
      <td><img class="avatar" src="${u.photo || avatarFallback(u.name)}"></td>
      <td><strong>${esc(u.name)}</strong></td><td>${esc(u.login)}</td>
      <td>${ROLE[u.role]}</td>
      <td><span class="badge ${u.active ? 'ok' : 'zerado'}">${u.active ? 'Ativo' : 'Desativado'}</span></td>
      <td style="white-space:nowrap">
        <button class="btn small" onclick="openUserForm(${u.id})">Editar</button>
        <button class="btn small" onclick="deleteUser(${u.id}, '${esc(u.name).replaceAll("'", "\\'")}')">Excluir</button>
      </td></tr>`).join('')}`;
  window._users = users;
}
$('#btn-new-user').addEventListener('click', () => openUserForm());
function openUserForm(id) {
  const user = id ? (window._users || []).find((u) => u.id === id) : null;
  openModal(`
    <h3>${user ? 'Editar usuário' : 'Novo usuário'}</h3>
    <form id="user-form">
      <div class="form-grid">
        <label class="full">Nome *<input name="name" required value="${esc(user?.name || '')}"></label>
        ${user ? '' : '<label>Login *<input name="login" required autocomplete="off"></label>'}
        <label>Nível de acesso<select name="role">
          ${Object.entries(ROLE).map(([v, l]) => `<option value="${v}" ${user?.role === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <label>${user ? 'Nova senha (deixe vazio p/ manter)' : 'Senha * (mín. 8 caracteres)'}
          <input name="password" type="password" autocomplete="new-password" ${user ? '' : 'required'}></label>
        ${user ? `<label>Status<select name="active">
          <option value="1" ${user.active ? 'selected' : ''}>Ativo</option>
          <option value="0" ${!user.active ? 'selected' : ''}>Desativado</option></select></label>` : ''}
        <label class="full">Foto<input name="photo" type="file" accept="image/*">
          ${user?.photo ? `<img class="photo-preview" src="${user.photo}">` : ''}</label>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Salvar</button>
      </div>
    </form>`);
  $('#user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(user ? `/api/users/${user.id}` : '/api/users', {
        method: user ? 'PUT' : 'POST', body: new FormData(e.target),
      });
      closeModal(); toast('Usuário salvo!'); loadUsers();
    } catch (err) { toast(err.message, true); }
  });
}
async function deleteUser(id, name) {
  if (!confirm(`Excluir o usuário "${name}"? Prefira desativar para manter o histórico.`)) return;
  try {
    await api(`/api/users/${id}`, { method: 'DELETE' });
    toast('Usuário excluído.'); loadUsers();
  } catch (err) { toast(err.message, true); }
}

// ---------------------------------------------------------------- senha/modal
$('#btn-password').addEventListener('click', () => {
  openModal(`
    <h3>Trocar minha senha</h3>
    <form id="password-form">
      <label>Senha atual<input name="current" type="password" required></label>
      <label>Nova senha (mín. 8 caracteres)<input name="next" type="password" required></label>
      <div class="modal-actions">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Trocar</button>
      </div>
    </form>`);
  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/me/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(fd)),
      });
      closeModal(); toast('Senha trocada!');
    } catch (err) { toast(err.message, true); }
  });
});
function openModal(html) {
  $('#modal-card').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

boot();
