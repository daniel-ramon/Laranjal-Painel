// Utilidades compartilhadas
const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

function fmtBRL(n) {
  return (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function fmtNum(n) { return (Number(n) || 0).toLocaleString('pt-BR'); }
function fmtData(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function mesLabel(mes) {
  const [y, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}
function mesShift(mes, delta) {
  let [y, m] = mes.split('-').map(Number);
  m += delta;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}
function mesAtual() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
function getMes() {
  const u = new URLSearchParams(location.search).get('mes');
  if (u && /^\d{4}-\d{2}$/.test(u)) return u;
  try { const s = localStorage.getItem('painelcp_mes'); if (s) return s; } catch (_) {}
  return mesAtual();
}
function setMes(mes) {
  try { localStorage.setItem('painelcp_mes', mes); } catch (_) {}
  const url = new URL(location.href);
  url.searchParams.set('mes', mes);
  history.replaceState(null, '', url);
}
// ===== Overlay de carregamento (exibido durante as consultas ao banco) =====
let _loadingCount = 0;
function ensureOverlay() {
  let o = document.getElementById('loading-overlay');
  if (!o) {
    o = el(`<div id="loading-overlay" class="loading-overlay">
      <div class="loading-box">
        <div class="spinner"></div>
        <div class="loading-txt">Consultando o banco…</div>
      </div>
    </div>`);
    document.body.appendChild(o);
  }
  return o;
}
function showLoading() {
  _loadingCount++;
  ensureOverlay().classList.add('on');
}
function hideLoading() {
  _loadingCount = Math.max(0, _loadingCount - 1);
  if (_loadingCount === 0) {
    const o = document.getElementById('loading-overlay');
    if (o) o.classList.remove('on');
  }
}
async function api(path) {
  showLoading();
  try {
    const r = await fetch(path);
    if (!r.ok) throw new Error('Erro ' + r.status);
    return await r.json();
  } finally {
    hideLoading();
  }
}
function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstChild;
}
function sidebar(active) {
  return `
  <button class="menu-btn" aria-label="Abrir menu" onclick="document.body.classList.toggle('nav-open')">☰</button>
  <div class="scrim" onclick="document.body.classList.remove('nav-open')"></div>
  <aside class="sidebar">
    <div class="brand">
      <div class="logo">OL</div>
      <div class="name"><span>O</span> <b>LARANJAL</b></div>
    </div>
    <div class="nav-label">FINANCEIRO</div>
    <nav class="nav">
      <a href="index.html" class="${active === 'overview' ? 'active' : ''}"><span class="ico">▦</span>Visão geral</a>
      <a href="contas.html" class="${active === 'contas' ? 'active' : ''}"><span class="ico">≣</span>Contas a pagar</a>
      <a href="dre.html" class="${active === 'dre' ? 'active' : ''}"><span class="ico">⊟</span>Despesas (DRE)</a>
    </nav>
    <div class="nav-label">CLIENTES</div>
    <nav class="nav">
      <a href="nordestao.html" class="${active === 'nordestao' ? 'active' : ''}"><span class="ico">◧</span>Nordestão</a>
    </nav>
    <div class="nav-label">COMPRAS</div>
    <nav class="nav">
      <a href="cargas.html" class="${active === 'cargas' ? 'active' : ''}"><span class="ico">📦</span>Cargas Soares</a>
    </nav>
    <div class="nav-label">COMERCIAL</div>
    <nav class="nav">
      <a href="vendas.html" class="${active === 'vendas' ? 'active' : ''}"><span class="ico">📈</span>Vendas</a>
    </nav>
    <div class="nav-label">BANCO</div>
    <nav class="nav">
      <a href="bradesco.html" class="${active === 'bradesco' ? 'active' : ''}"><span class="ico">🏦</span>Bradesco</a>
    </nav>
    <div class="nav-label">LOGÍSTICA</div>
    <nav class="nav">
      <a href="entregas.html" class="${active === 'entregas' ? 'active' : ''}"><span class="ico">⛟</span>Entregas</a>
    </nav>
    <div class="nav-label" data-admin hidden>ADMINISTRAÇÃO</div>
    <nav class="nav" data-admin hidden>
      <a href="usuarios.html" class="${active === 'usuarios' ? 'active' : ''}"><span class="ico">👤</span>Usuários</a>
    </nav>
    <div class="sess-foot">
      <div class="sess-user" id="sessUser"></div>
      <button type="button" id="sairBtn" class="sair-btn" hidden>Sair</button>
      <div class="foot">AK Hortifruti · JRF Laranjal</div>
    </div>
  </aside>`;
}
// Ajusta o menu conforme o usuário logado (papel): esconde o que ele não pode
// ver, revela a área de admin, mostra o nome e liga o botão Sair. É só cosmético
// — o bloqueio real é no servidor (porteiro).
async function aplicarSessao() {
  let me;
  try { me = await (await fetch('/api/me')).json(); } catch (_) { return; }
  if (!me || !me.autenticado) { location.href = '/login.html'; return; }

  const su = document.getElementById('sessUser');
  if (su) su.textContent = me.usuario + (me.admin ? ' · admin' : '');

  if (me.admin) document.querySelectorAll('[data-admin]').forEach((e) => { e.hidden = false; });

  const permitidas = me.paginas || [];
  document.querySelectorAll('.sidebar nav.nav a[href]').forEach((a) => {
    if (permitidas.includes(a.getAttribute('href'))) return;
    const nav = a.closest('nav.nav');
    a.remove();
    if (nav && !nav.querySelector('a')) {
      const label = nav.previousElementSibling;
      if (label && label.classList.contains('nav-label')) label.remove();
      nav.remove();
    }
  });

  const sb = document.getElementById('sairBtn');
  if (sb) {
    sb.hidden = false;
    sb.onclick = async () => {
      try { await fetch('/api/logout', { method: 'POST' }); } catch (_) {}
      location.href = '/login.html';
    };
  }
}
document.addEventListener('DOMContentLoaded', () => {
  if (document.querySelector('.sidebar')) aplicarSessao();
});
function monthPicker(mes, onChange) {
  const wrap = el(`<div class="month-picker">
    <button data-d="-1">‹</button>
    <div class="lbl">${mesLabel(mes)}</div>
    <button data-d="1">›</button>
  </div>`);
  wrap.querySelectorAll('button').forEach((b) => {
    b.onclick = () => onChange(mesShift(mes, parseInt(b.dataset.d, 10)));
  });
  return wrap;
}
function legendaEmpresas(empresas) {
  return empresas.map((e) =>
    `<span><span class="dot" style="background:${e.cor}"></span>${e.nome}</span>`
  ).join('');
}
