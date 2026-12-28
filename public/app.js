'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPE = { entrada: '⬇️ Entrada', saida: '⬆️ Saída', devolucao: '↩️ Devolução', ajuste: '✏️ Ajuste' };
const ROLE = { admin: 'Administrador', team_lider: 'Team Líder', operador: 'Operador', consulta: 'Consulta', montador: 'Montador' };
// Normaliza o nível vindo do banco: "Administrador", "ADMIN", "team lider" etc. viram a chave certa.
const normalizeRole=(r)=>{const k=String(r||'').trim().toLocaleLowerCase('pt-BR').replace(/[\s-]+/g,'_');
 return {administrador:'admin',admin:'admin',team_lider:'team_lider',lider:'team_lider',teamleader:'team_lider',lider_de_equipe:'team_lider'}[k]||k;};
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
const canWrite = () => me && ['admin','team_lider'].includes(me.role);
// Nome de quem fez o checklist, aceitando os nomes de campo mais comuns da API.
const whoDid=(o={})=>o.inspector_name||o.inspector||o.user_name||o.username||o.created_by_name||o.responsavel||o.responsible||o.user?.name||o.created_by||o.login||'Usuário não informado';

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
  user.role=normalizeRole(user.role); me = user;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#me-name').textContent = user.name;
  $('#me-role').textContent = ROLE[user.role] || user.role;
  $('#me-photo').src = user.photo || avatarFallback(user.name);
  $('#nav-users').classList.toggle('hidden', user.role !== 'admin');
  // Montador tem acesso exclusivo à conferência por célula e ao histórico.
  const isMontador = user.role === 'montador';
  document.querySelectorAll('#nav button[data-view="search"], #nav button[data-view="requests"]').forEach(el => el.classList.toggle('hidden', isMontador));
  $('#btn-request')?.classList.toggle('hidden', isMontador);
  document.querySelectorAll('.write-only').forEach((el) =>
    el.classList.toggle('hidden', !canWrite()));
  document.querySelectorAll('.admin-only').forEach(el=>el.classList.toggle('hidden',!['admin','team_lider'].includes(user.role)));
  $('#nav-cells').classList.toggle('hidden',!['admin','montador','consulta'].includes(user.role));
  $('#nav-cell-history').classList.toggle('hidden',!['admin','team_lider'].includes(user.role));
  showView(['montador','consulta'].includes(user.role)?'cells':['admin','team_lider'].includes(user.role)?'dashboard':'search');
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
  if(me?.role==='montador' && !['cells'].includes(view)) view='cells';
  document.querySelectorAll('#nav button').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((s) =>
    s.classList.toggle('hidden', s.id !== `view-${view}`));
  if (view === 'cells') loadCells();
  if (view === 'cell-history') loadCellHistory();
  if (view === 'dashboard') loadDashboard();
  if (view === 'items') loadItems();
  if (view === 'movements') loadMovements();
    if (view === 'requests') loadRequests();
    if (view === 'search') quickSearch();
    if (view === 'external') loadExternal();
    if (view === 'checklists') loadChecklists();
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
        ${canWrite() ? `<button class="btn small" onclick="deleteItem(${i.id}, '${esc(i.name).replaceAll("'", "\\'")}')">Excluir</button>` : ''}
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
      <td>${ROLE[normalizeRole(u.role)]||esc(u.role)}</td>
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
          ${Object.entries(ROLE).map(([v, l]) => `<option value="${v}" ${normalizeRole(user?.role) === v ? 'selected' : ''}>${l}</option>`).join('')}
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


// ---------------------------------------------------------------- Solicitações / atendimento
const postJson=(url,obj={})=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});
let requestCache=[];
async function loadRequests(){
 try{
  const {requests}=await api('/api/requests');requestCache=requests;
  $('#requests-table').innerHTML='<tr><th>ID</th><th>Ferramenta</th><th>Solicitante</th><th>Qtd.</th><th>Status</th><th>Atendente</th><th>Data</th><th>Ações</th></tr>'+requests.map(r=>{
   const actions=[];
   if(r.status==='pendente' && (r.requester_id===me.id||me.role==='admin'))actions.push(`<button class="btn small" onclick="requestAction(${r.id},'cancelar')">Cancelar</button>`);
   if(me.role==='admin'){
    if(r.status==='pendente')actions.push(`<button class="btn small primary" onclick="requestAction(${r.id},'aceitar')">Aceitar</button>`,`<button class="btn small" onclick="requestAction(${r.id},'recusar')">Recusar</button>`);
    if(r.status==='aceita')actions.push(`<button class="btn small primary" onclick="requestAction(${r.id},'entregar')">Confirmar entrega</button>`);
    if(r.status==='entregue')actions.push(`<button class="btn small" onclick="requestAction(${r.id},'devolver')">Registrar devolução</button>`);
   }
   return `<tr><td>#${r.id}</td><td>${esc(r.item_name)}<br><small>${esc(r.item_code||'')}</small></td><td>${esc(r.requester_name)}</td><td>${r.quantity}</td><td><span class="badge">${esc(r.status)}</span>${r.refusal_reason?'<br>'+esc(r.refusal_reason):''}</td><td>${esc(r.attendant_name||'—')}</td><td>${fmtDate(r.created_at)}</td><td>${actions.join(' ')}</td></tr>`;
  }).join('');
 }catch(e){toast(e.message,true)}
}
$('#btn-request').addEventListener('click',async()=>{
 try{
  const {items}=await api('/api/items');if(!items.length)return toast('Nenhuma ferramenta cadastrada.',true);
  openModal(`<h3>Solicitar ferramenta</h3><form id="request-form"><label>Ferramenta<select name="item_id">${items.map(i=>`<option value="${i.id}">${esc(i.name)} | ${i.quantity===undefined?'Disponibilidade sob consulta':i.quantity+' disponíveis'} | ${esc(i.location||'Sem localização')}</option>`).join('')}</select></label><label>Quantidade<input name="quantity" type="number" min="1" value="1" required></label><label>Justificativa obrigatória<textarea name="note" rows="2" required placeholder="Explique para qual atividade precisa da ferramenta"></textarea></label><div class="modal-actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Enviar solicitação</button></div></form>`);
  $('#request-form').addEventListener('submit',async e=>{e.preventDefault();try{await postJson('/api/requests',Object.fromEntries(new FormData(e.target)));closeModal();toast('Solicitação enviada.');loadRequests()}catch(err){toast(err.message,true)}});
 }catch(e){toast(e.message,true)}
});
async function requestAction(id,action){
 try{
  if(action==='cancelar'){if(!confirm('Cancelar solicitação?'))return;await postJson(`/api/requests/${id}/cancel`)}
  else{const reason=action==='recusar'?prompt('Informe o motivo da recusa:'):'';if(action==='recusar'&&!reason)return;
   if(['entregar','devolver'].includes(action)&&!confirm('Confirmar '+action+' da ferramenta?'))return;
   await postJson(`/api/requests/${id}/action`,{action,reason});}
  toast('Solicitação atualizada.');loadRequests();loadDashboard();loadItems();
 }catch(e){toast(e.message,true)}
}
// ---------------------------------------------------------------- Checklist de localização
let currentChecklist=null, checklistRuns=[], checklistItems=[], checklistFilter='pendentes', checklistRun=null;
async function loadChecklists(){
 try{const {runs}=await api('/api/checklists');checklistRuns=runs;renderChecklistRuns();}
 catch(e){toast(e.message,true)}
}
function renderChecklistRuns(){
 const q=($('#checklist-search')?.value||'').toLocaleLowerCase('pt-BR');
 const rows=checklistRuns.filter(r=>!q||[r.id,whoDid(r)].join(' ').toLocaleLowerCase('pt-BR').includes(q));
 $('#checklist-runs').innerHTML='<tr><th>ID</th><th>Quem fez</th><th>Iniciado</th><th>Conferidos</th><th>Divergências</th><th>Status</th><th></th></tr>'+(rows.map(r=>`<tr class="hist-row" onclick="openChecklist(${r.id})"><td>#${r.id}</td><td class="who">👤 ${esc(whoDid(r))}</td><td>${fmtDate(r.created_at)}</td><td>${r.checked}</td><td>${r.divergent?`<span class="badge danger">${r.divergent}</span>`:'0'}</td><td>${r.closed_at?'<span class="badge okb">Encerrado</span>':'<span class="badge">Aberto</span>'}</td><td><button class="btn small" onclick="event.stopPropagation();openChecklist(${r.id})">Abrir</button></td></tr>`).join('')||'<tr><td colspan="7">Nenhum checklist encontrado.</td></tr>');
}
$('#checklist-search')?.addEventListener('input',renderChecklistRuns);
$('#btn-checklist').addEventListener('click',async()=>{try{const {id}=await postJson('/api/checklists');toast('Checklist criado. Toque no resultado de cada ferramenta — salva sozinho.');await loadChecklists();openChecklist(id)}catch(e){toast(e.message,true)}});
async function openChecklist(id){
 try{
  const {run,items}=await api('/api/checklists/'+id);currentChecklist=id;checklistRun=run;checklistItems=items;
  renderChecklistDetail();
  $('#checklist-detail').scrollIntoView({behavior:'smooth'});
 }catch(e){toast(e.message,true)}
}
function checklistCounts(){const done=checklistItems.filter(i=>i.result&&i.result!=='nao_verificada');return{total:checklistItems.length,done:done.length,pending:checklistItems.length-done.length,bad:done.filter(i=>i.result!=='conforme').length};}
function renderChecklistDetail(){
  const run=checklistRun,id=currentChecklist,c=checklistCounts(),panel=$('#checklist-detail');
  panel.classList.remove('hidden');
  const pct=c.total?Math.round(c.done/c.total*100):100;
  const visible=checklistItems.filter(i=>checklistFilter==='todos'||(checklistFilter==='pendentes'&&(!i.result||i.result==='nao_verificada'))||(checklistFilter==='divergentes'&&i.result&&i.result!=='nao_verificada'&&i.result!=='conforme')||(checklistFilter==='conformes'&&i.result==='conforme'));
  panel.innerHTML=`<h3>Conferência #${id} ${run.closed_at?'(encerrada)':''}</h3>
  <p class="who">👤 Feita por: ${esc(whoDid(run))}</p>
  <p class="muted">Iniciada em ${fmtDate(run.created_at)}${run.closed_at?' · Encerrada em '+fmtDate(run.closed_at):''}. Toque no resultado de cada ferramenta — salva sozinho, sem botão de salvar.</p>
  <div id="cell-progress-wrap"><div id="cell-progress" style="width:${pct}%"></div></div>
  <p id="cell-progress-label">${c.done} de ${c.total} conferidas (${pct}%) · faltam ${c.pending} · divergências ${c.bad}</p>
  <div class="check-toolbar">${[['pendentes',`⏳ Pendentes (${c.pending})`],['divergentes',`⚠ Divergentes (${c.bad})`],['conformes','✔ Conformes'],['todos','Todas']].map(([v,l])=>`<button class="btn ${checklistFilter===v?'active':''}" onclick="checklistFilter='${v}';renderChecklistDetail()">${l}</button>`).join('')}</div>`
  +(visible.map(i=>`<div class="check-card ${i.result==='conforme'?'done':i.result&&i.result!=='nao_verificada'?'bad':''}">
    <strong style="font-size:20px">${esc(i.name)}</strong><br>
    <small>Código: ${esc(i.code||'—')} | Esperado: ${esc(i.location||'Não definido')} | Disponível: ${i.quantity} | Emprestado: ${i.on_loan} | Externo: ${i.external_loaned||0}</small>
    <select id="result-${i.id}" class="hidden"><option value="nao_verificada">Não verificada</option>${[['conforme','Conforme'],['local_incorreto','Local incorreto'],['nao_encontrada','Não encontrada'],['danificada','Danificada']].map(([v,l])=>`<option value="${v}" ${i.result===v?'selected':''}>${l}</option>`).join('')}</select>
    <div class="result-btns">${[['conforme','✔ Conforme'],['local_incorreto','📍 Local incorreto'],['nao_encontrada','✕ Não encontrada'],['danificada','⚠ Danificada']].map(([v,l])=>`<button type="button" class="${i.result===v?'sel-'+v:''}" ${run.closed_at||!canWrite()?'disabled':''} onclick="setCheckResult(${i.id},'${v}')">${l}</button>`).join('')}</div>
    <div class="form-grid"><label>Local observado<input id="observed-${i.id}" placeholder="Onde ela está de verdade" value="${esc(i.observed_location||'')}" ${run.closed_at?'disabled':''} onchange="saveCheck(${i.id},true)"></label>
    <label>Observação<input id="note-${i.id}" placeholder="Observação (opcional)" value="${esc(i.note||'')}" ${run.closed_at?'disabled':''} onchange="saveCheck(${i.id},true)"></label></div>
  </div>`).join('')||'<p>Nada aqui nesse filtro. 🎉</p>')
  +(!run.closed_at&&canWrite()?`<div class="sticky-actions"><button class="btn primary" onclick="closeChecklist(${id})">Encerrar checklist (${c.pending} pendentes)</button></div>`:'');
}
async function setCheckResult(item_id,value){$('#result-'+item_id).value=value;await saveCheck(item_id);}
async function saveCheck(item_id,silent=false){
 try{await postJson(`/api/checklists/${currentChecklist}/check`,{item_id,result:$('#result-'+item_id).value,observed_location:$('#observed-'+item_id).value,note:$('#note-'+item_id).value});
  const item=checklistItems.find(i=>i.id===item_id);if(item){item.result=$('#result-'+item_id).value;item.observed_location=$('#observed-'+item_id).value;item.note=$('#note-'+item_id).value;}
  if(!silent){toast('✔ Conferência registrada.');scanSignal?.(true);}
  renderChecklistDetail();loadChecklists();
 }catch(e){toast(e.message,true);scanSignal?.(false);}
}
async function closeChecklist(id){const c=checklistCounts();if(!confirm(c.pending?`Ainda faltam ${c.pending} ferramentas sem conferir. Encerrar mesmo assim?`:'Encerrar este checklist?'))return;try{await postJson(`/api/checklists/${id}/close`);await loadChecklists();openChecklist(id)}catch(e){toast(e.message,true)}}

let searchCache=[];
async function quickSearch(){
 try{const {items}=await api('/api/items');searchCache=items;renderQuickSearch()}catch(e){toast(e.message,true)}
}
function renderQuickSearch(){
 const q=($('#quick-search').value||'').toLocaleLowerCase('pt-BR');
 $('#quick-results').innerHTML=searchCache.filter(i=>[i.name,i.code,i.location,i.category].join(' ').toLocaleLowerCase('pt-BR').includes(q)).map(i=>`<div class="row"><div><strong>${esc(i.name)}</strong><br><span class="muted">${esc(i.code||'')} · ${esc(i.category||'')} · ${esc(i.location||'Sem localização')}</span></div><button class="btn primary small" onclick="showView('requests');$('#btn-request').click()">Solicitar</button></div>`).join('')||'<p>Nenhuma ferramenta encontrada.</p>';
}
$('#quick-search').addEventListener('input',renderQuickSearch);
async function loadExternal(){
 try{
 const {loans,alerts,pending}=await api('/api/external-loans');
 $('#external-alerts').innerHTML='<h3>Alertas para o administrador</h3>'+ (pending.length?pending.map(r=>`<div class="row"><strong>Solicitação #${r.id}: ${esc(r.name)}</strong><span>Pedido de ${r.quantity} unidade(s), disponível: ${r.available}. Conferir quantidade total antes de atender.</span></div>`).join(''):'')+ (alerts.length?alerts.map(a=>`<div class="row"><strong>${esc(a.name)}</strong><span>${a.available===0?'Sem unidades disponíveis. ':''}Empréstimos registrados: ${a.external_loaned+a.system_loaned}. Verificar quantidade física total.</span></div>`).join(''):'<p>Sem alertas de empréstimos ou estoque zerado.</p>');
 $('#external-table').innerHTML='<tr><th>Ferramenta</th><th>Responsável</th><th>Quantidade</th><th>Local</th><th>Status</th><th>Ação</th></tr>'+loans.map(l=>`<tr><td>${esc(l.item_name)}</td><td>${esc(l.borrower)}</td><td>${l.quantity}</td><td>${esc(l.location||'')}</td><td>${l.active?'Emprestada':'Devolvida'}</td><td>${l.active?`<button class="btn small" onclick="returnExternal(${l.id})">Marcar devolvida</button>`:''}</td></tr>`).join('');
 }catch(e){toast(e.message,true)}
}
$('#btn-external').addEventListener('click',async()=>{
 try{const {items}=await api('/api/items');openModal(`<h3>Registrar empréstimo externo</h3><form id="external-form"><label>Ferramenta<select name="item_id">${items.map(i=>`<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></label><label>Responsável pela ferramenta<input name="borrower" required></label><label>Quantidade emprestada<input type="number" name="quantity" min="1" value="1" required></label><label>Local informado<input name="location"></label><label>Observação<input name="note"></label><div class="modal-actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);$('#external-form').addEventListener('submit',async e=>{e.preventDefault();try{await postJson('/api/external-loans',Object.fromEntries(new FormData(e.target)));closeModal();loadExternal();toast('Empréstimo registrado.')}catch(err){toast(err.message,true)}})}catch(e){toast(e.message,true)}
});
async function returnExternal(id){if(!confirm('Marcar como devolvida?'))return;try{await postJson(`/api/external-loans/${id}/return`);loadExternal()}catch(e){toast(e.message,true)}}

boot();

let selectedCell=0, selectedCheck=0;

// ===== Coletor Honeywell: foco, feedback e trava anti-bip-duplo =====
let scanBusy=false, wakeLock=null;
function focusScan(){const el=$('#scan-code');if(el&&!el.disabled){el.focus();el.select?.();}}
function clearScan(){$('#scan-code').value='';$('#scan-quantity').value='1';setFeedback('','');focusScan();}
function stepQty(d){const el=$('#scan-quantity');el.value=Math.max(0,(Number(el.value)||0)+d);focusScan();}
function setFeedback(msg,kind='ok'){const el=$('#scan-feedback');if(!el)return;el.textContent=msg;el.className=kind||'';el.id='scan-feedback';}
function beep(ok=true){try{const ctx=beep.ctx||(beep.ctx=new (window.AudioContext||window.webkitAudioContext)());const o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=ok?1320:220;o.connect(g);g.connect(ctx.destination);g.gain.value=.12;o.start();o.stop(ctx.currentTime+(ok?.12:.35));}catch{}}
function scanSignal(ok){beep(ok);try{navigator.vibrate?.(ok?60:[120,60,120]);}catch{}}
function toggleCollectorKeyboard(){const el=$('#scan-code');const hide=el.getAttribute('inputmode')!=='none';el.setAttribute('inputmode',hide?'none':'text');$('#btn-keyboard').textContent=hide?'⌨ Mostrar teclado da tela':'⌨ Esconder teclado da tela';el.blur();setTimeout(focusScan,50);}
async function keepScreenAwake(){try{wakeLock=await navigator.wakeLock?.request('screen');}catch{}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&selectedCheck)keepScreenAwake();});


let currentPieceName='';
function localDone(){try{return JSON.parse(localStorage.getItem('ferr-done-'+selectedCheck)||'[]')}catch{return[]}}
function pushLocalDone(entry){const list=localDone();list.push(entry);localStorage.setItem('ferr-done-'+selectedCheck,JSON.stringify(list));}
function renderQueue(tools,currentName){
 const el=$('#cell-queue');if(!el)return;
 let items=[];
 if(tools&&tools.length){
   let nowMarked=false;
   items=tools.map(t=>{
     const obs=t.observed===null||t.observed===undefined?null:Number(t.observed);
     let cls='',mark='○',label='aguardando';
     if(obs!==null&&obs===Number(t.expected)){cls='done';mark='✔';label=`conferido ${obs}/${t.expected}`;}
     else if(obs!==null){cls='bad';mark='⚠';label=`divergência ${obs}/${t.expected}`;}
     else if(!nowMarked){cls='now';mark='▶';label='bipando agora';nowMarked=true;}
     return `<div class="queue-item ${cls}"><span class="mark">${mark}</span><span><strong>${esc(t.name)}</strong><br><small>${label}</small></span></div>`;
   });
 }else{
   items=localDone().map(d=>`<div class="queue-item ${d.divergence?'bad':'done'}"><span class="mark">${d.divergence?'⚠':'✔'}</span><span><strong>${esc(d.name||d.code)}</strong><br><small>${d.divergence?'divergência registrada':'conferido'}</small></span></div>`);
   if(currentName)items.push(`<div class="queue-item now"><span class="mark">▶</span><span><strong>${esc(currentName)}</strong><br><small>bipando agora</small></span></div>`);
 }
 el.innerHTML=items.length?`<p class="queue-title">Peça por peça</p>`+items.join(''):'';
}

async function loadCells(){
 try{
 const {cells}=await api('/api/cells');
 $('#cell-select').innerHTML='<option value="">Selecione uma célula</option>'+cells.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
 $('#cell-admin').classList.toggle('hidden',me.role!=='admin');
 const savedCell=Number(localStorage.getItem('ferr-cell'))||0;
 if(!selectedCell&&savedCell&&cells.some(c=>c.id===savedCell)){selectedCell=savedCell;$('#cell-select').value=String(savedCell);}
 if(selectedCell&&cells.some(c=>c.id===selectedCell))$('#cell-select').value=selectedCell;
 await loadCellTools();if(me.role==='admin')await loadCellAlerts();
 // Retoma conferência aberta se o coletor fechou o navegador no meio.
 const savedCheck=Number(localStorage.getItem('ferr-check'))||0;
 if(savedCheck&&!selectedCheck&&me.role==='montador'){selectedCheck=savedCheck;try{$('#cell-scan-area').classList.remove('hidden');await refreshCellCheck();keepScreenAwake();focusScan();setFeedback('Conferência retomada de onde parou.','wait');}catch{selectedCheck=0;localStorage.removeItem('ferr-check');$('#cell-scan-area').classList.add('hidden');}}
 }catch(e){toast(e.message,true)}
}
async function createCell(){
 const name=$('#cell-name').value.trim();
 if(!name)return toast('Informe o nome da célula.',true);
 try{
  const created=await postJson('/api/cells',{name});
  selectedCell=Number(created.id)||0;
  $('#cell-name').value='';
  await loadCells();
  $('#cell-select').value=String(selectedCell);
  await loadCellTools();
  toast('Célula criada e selecionada.');
 }catch(e){toast(e.message,true)}
}
$('#cell-select').addEventListener('change',async()=>{
 selectedCell=Number($('#cell-select').value)||0;
 if(selectedCell)localStorage.setItem('ferr-cell',String(selectedCell));
 selectedCheck=0;localStorage.removeItem('ferr-check');
 $('#cell-scan-area').classList.add('hidden');
 $('#cell-check-result').innerHTML='';$('#cell-current-piece').innerHTML='';
 await loadCellTools();
});
async function loadCellTools(){
 selectedCell=Number($('#cell-select').value)||0;
 $('#cell-tools').innerHTML='';$('#cell-summary').textContent='';
 if(!selectedCell)return;
 try{const {tools}=await api(`/api/cells/${selectedCell}/tools`);
 const totalUnits=tools.reduce((a,t)=>a+(Number(t.expected)||0),0);
 $('#cell-summary').textContent=tools.length?`🧰 ${tools.length} ferramentas · ${totalUnits} unidades para conferir nesta célula`:'';
 $('#btn-start-check').disabled=!tools.length;
 $('#btn-start-check').textContent=tools.length?'▶ Iniciar conferência / bipagem':'Cadastre ferramentas nesta célula para iniciar';
 $('#cell-tools').innerHTML=tools.map(t=>`<span class="tool-chip"><strong>${esc(t.name)}</strong>${me.role==='admin'?` <small>${esc(t.code)} · previsto ${t.expected}</small> <button class="btn small" onclick="removeCellTool(${t.id})">Remover</button>`:''}</span>`).join('')||'Nenhuma ferramenta configurada nesta célula.';
 }catch(e){toast(e.message,true)}
}
async function addCellTool(){
 selectedCell=Number($('#cell-select').value)||selectedCell;
 if(!selectedCell)return toast('Selecione a célula.',true);
 const code=$('#cell-tool-code').value.trim();
 const expected=Number($('#cell-expected').value);
 if(!code)return toast('Informe o código cadastrado da ferramenta.',true);
 if(!Number.isSafeInteger(expected)||expected<1)return toast('Informe uma quantidade esperada maior que zero.',true);
 try{await postJson(`/api/cells/${selectedCell}/tools`,{code,expected});$('#cell-tool-code').value='';await loadCellTools();toast('Ferramenta vinculada à célula.')}catch(e){toast(e.message,true)}
}
async function removeCellTool(id){try{await api(`/api/cells/${selectedCell}/tools/${id}`,{method:'DELETE'});await loadCellTools()}catch(e){toast(e.message,true)}}
async function startCellCheck(){
 selectedCell=Number($('#cell-select').value)||0;
 if(!selectedCell)return toast('Selecione uma célula.',true);
 try{const r=await postJson('/api/cell-checks',{cell_id:selectedCell});selectedCheck=r.id;localStorage.removeItem('ferr-done-'+r.id);localStorage.setItem('ferr-check',String(r.id));localStorage.setItem('ferr-cell',String(selectedCell));keepScreenAwake();$('#cell-scan-area').classList.remove('hidden');setFeedback('Conferência iniciada. Bipe a primeira ferramenta.','wait');$('#cell-scan-area').classList.toggle('admin-check-mode',me.role==='admin');await refreshCellCheck();$('#scan-code').focus()}
 catch(e){toast(e.message,true)}
}
async function refreshCellCheck(target='#cell-check-result'){
 if(!selectedCheck)return;
 if(me.role==='montador'){
  const {run,current,completed,total}=await api(`/api/cell-checks/${selectedCheck}/current`);
  $('#cell-current-piece').innerHTML=current?`<div class="check-piece">${current.photo?`<img src="${esc(current.photo)}" alt="Foto da peça">`:'<div class="piece-no-photo">Foto não cadastrada</div>'}<div><h2>${esc(current.name)}</h2><p class="muted">Peça ${completed+1} de ${total}</p></div></div>`:`<h3>Conferência concluída</h3><p>Todas as peças foram verificadas. Finalize o checklist.</p>`;
  $('#scan-code').disabled=!current;$('#scan-quantity').disabled=!current;
  const pct=total?Math.round(completed/total*100):100;
  $('#cell-progress').style.width=pct+'%';
  $('#cell-progress-label').textContent=current?`Faltam ${total-completed} de ${total} ferramentas (${pct}% conferido)`:`Tudo conferido: ${total} de ${total} ✔`;
  currentPieceName=current?current.name:'';
  // Fila peça por peça: tenta a lista completa; se o perfil não tiver acesso, usa o registro local dos bips.
  try{const full=await api(`/api/cell-checks/${selectedCheck}`);renderQueue(full.tools,currentPieceName);}
  catch{renderQueue(null,currentPieceName);}
  return;
 }
 const {run,tools}=await api(`/api/cell-checks/${selectedCheck}`);renderQueue(tools,'');
 $(target).innerHTML=`<h3>Checklist #${run.id}${run.cell?' · '+esc(run.cell):''}</h3><p class="who">👤 Feita por: ${esc(whoDid(run))}</p><p class="muted">Iniciada em ${fmtDate(run.created_at)}${run.closed_at?' · Finalizada em '+fmtDate(run.closed_at):' · Em andamento'} · ${tools.filter(t=>t.observed!==null&&Number(t.observed)===t.expected).length} conformes · ${tools.filter(t=>t.observed!==null&&Number(t.observed)!==t.expected).length} divergências · ${tools.filter(t=>t.observed===null).length} pendentes</p>`+tools.map(t=>{const observed=Number(t.observed||0);const status=run.closed_at?(observed===t.expected?'Conforme':'Divergência'):(t.observed===null?'Pendente':observed===t.expected?'Conforme':'Divergência');return `<p><strong>${esc(t.name)}</strong> <span class="badge ${status==='Divergência'?'danger':''}">${status}</span> <small>Código: ${esc(t.code)} | Esperado: ${t.expected} | Conferido: ${observed}</small></p>`;}).join('')||'<p>Nenhuma ferramenta configurada neste checklist.</p>';
}
async function scanCellTool(){
 if(scanBusy)return; // gatilho apertado 2x não registra 2x
 if(!selectedCheck)return toast('Inicie um checklist antes de registrar a bipagem.',true);
 const code=$('#scan-code').value.trim();const quantity=Number($('#scan-quantity').value);
 if(!code){setFeedback('Bipe a ferramenta primeiro.','err');scanSignal(false);return focusScan();}
 if(!Number.isSafeInteger(quantity)||quantity<0){setFeedback('Quantidade inválida. Use 0 se a ferramenta estiver faltando.','err');scanSignal(false);return;}
 scanBusy=true;$('#btn-scan').disabled=true;setFeedback('Registrando…','wait');
 try{
  const result=await postJson(`/api/cell-checks/${selectedCheck}/scan`,{code,quantity});
  pushLocalDone({name:currentPieceName,code,quantity,divergence:result.divergence||null});
  $('#scan-code').value='';$('#scan-quantity').value='1';
  await refreshCellCheck();
  if(result.divergence){setFeedback('⚠ DIVERGÊNCIA: '+result.divergence,'err');scanSignal(false);}
  else{setFeedback('✔ Peça validada. Bipe a próxima.','ok');scanSignal(true);}
 }catch(e){
  // Não limpa o código: se foi rede, é só apertar Registrar de novo, sem bipar outra vez.
  setFeedback('✕ Não registrou: '+e.message+' Confira e aperte Registrar de novo (sem bipar de novo) ou Limpar código.','err');scanSignal(false);
 }finally{scanBusy=false;$('#btn-scan').disabled=false;focusScan();}
}
async function closeCellCheck(){if(!selectedCheck)return;if(!confirm('Finalizar o checklist agora? Ferramentas não bipadas entram como divergência.'))return;try{await postJson(`/api/cell-checks/${selectedCheck}/close`,{});if(me.role==='admin')await refreshCellCheck();$('#cell-scan-area').classList.add('hidden');selectedCheck=0;localStorage.removeItem('ferr-check');try{wakeLock?.release();}catch{} toast('Checklist finalizado.');if(me.role==='admin')await loadCellAlerts();}catch(e){toast(e.message,true)}}
async function openCellHistory(id){
 if(!['admin','team_lider'].includes(me.role))return toast('Acesso restrito à administração e ao team líder.',true);
 try{selectedCheck=Number(id);const detail=$('#cell-history-detail');detail.classList.remove('hidden');await refreshCellCheck('#cell-history-detail');}catch(e){toast(e.message,true)}
}
let cellHistoryCache=[];
async function loadCellHistory(){
 if(!['admin','team_lider'].includes(me.role))return;
 try{const {history}=await api('/api/cell-checks');cellHistoryCache=history;renderCellHistory();}catch(e){toast(e.message,true)}
}
function renderCellHistory(){
 const q=($('#cell-history-search')?.value||'').toLocaleLowerCase('pt-BR');
 const st=$('#cell-history-status')?.value||'';
 const rows=cellHistoryCache.filter(h=>{
   if(q&&![h.id,h.cell,whoDid(h)].join(' ').toLocaleLowerCase('pt-BR').includes(q))return false;
   if(st==='aberto'&&h.closed_at)return false;
   if(st==='finalizado'&&!h.closed_at)return false;
   if(st==='divergencia'&&!(h.divergences>0))return false;
   return true;});
 $('#cell-history-table').innerHTML='<tr><th>Nº</th><th>Célula</th><th>Quem fez</th><th>Data</th><th>Divergências</th><th>Status</th><th></th></tr>'+(rows.map(h=>`<tr class="hist-row" onclick="openCellHistory(${h.id})"><td>#${h.id}</td><td>${esc(h.cell)}</td><td class="who">👤 ${esc(whoDid(h))}</td><td>${fmtDate(h.created_at)}</td><td>${h.closed_at?(h.divergences?`<span class="badge danger">${h.divergences}</span>`:'<span class="badge okb">0</span>'):'—'}</td><td>${h.closed_at?'<span class="badge okb">Finalizado</span>':'<span class="badge">Em andamento</span>'}</td><td><button class="btn small" onclick="event.stopPropagation();openCellHistory(${h.id})">Ver</button></td></tr>`).join('')||'<tr><td colspan="7">Nenhum checklist encontrado.</td></tr>');
}
$('#cell-history-search')?.addEventListener('input',renderCellHistory);
$('#cell-history-status')?.addEventListener('change',renderCellHistory);
async function loadCellAlerts(){try{const {alerts}=await api('/api/cell-alerts');$('#cell-alerts').innerHTML=alerts.length?alerts.map(a=>`<p><strong>Checklist #${a.id} | ${esc(a.cell)}</strong> | ${esc(a.tool)} (${esc(a.code)}) | Esperado: ${a.expected} | Encontrado: ${a.observed} | ${esc(a.inspector)}</p>`).join(''):'Nenhuma divergência registrada.'}catch(e){toast(e.message,true)}}
$('#scan-code').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();scanCellTool()}});

$('#cell-scan-area').addEventListener('click',e=>{if(!e.target.closest('button,input,select'))focusScan();});
