document.getElementById('side').innerHTML = sidebar('cargas');

function pad2(n) { return String(n).padStart(2, '0'); }
function isoHoje() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }

let DADOS = null;
let INI = null;            // definido pelo servidor na 1ª carga (CARGAS.inicio)
let FIM = isoHoje();
let VISTA = 'frete';       // 'frete' | 'mercadoria' | 'pagamentos'
let BUSCA = '';
let SO_ABERTO = false;
const ABERTAS = new Set(); // linhas expandidas (chave do grupo)

const PILL = { pago: 'Pago', parcial: 'Parcial', aberto: 'Em aberto' };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function fmtKg(n) { return n ? fmtNum(Math.round(n)) + ' kg' : '—'; }
function fmtRkg(total, peso) { return peso ? (total / peso).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '—'; }

function diasHtml(l) {
  if (l.saldo <= 0.009) return '—';
  if (l.diasParaVenc === null) return '—';
  if (l.diasParaVenc < 0) return `<span class="dias-neg">${l.diasParaVenc}d</span>`;
  return l.diasParaVenc === 0 ? 'hoje' : `+${l.diasParaVenc}d`;
}

function linhasDaVista() {
  const base = VISTA === 'frete' ? DADOS.frete : (VISTA === 'mercadoria' ? DADOS.mercadoria : DADOS.pagamentos);
  const q = BUSCA.toLowerCase();
  return base.filter((l) => {
    if (SO_ABERTO && l.saldo <= 0.009) return false;
    if (!q) return true;
    return (l.motorista || '').toLowerCase().includes(q)
      || String(l.numnota || '').toLowerCase().includes(q)
      || (l.historico || '').toLowerCase().includes(q);
  });
}

function stat(ic, lb, vl, sub, cls) {
  return `<div class="stat ${cls || ''}"><div class="ic">${ic}</div><div class="bd">
    <div class="lb">${lb}</div><div class="vl">${vl}</div><div class="sub">${sub}</div></div></div>`;
}

function renderStats() {
  const f = DADOS.resumo.frete, m = DADOS.resumo.mercadoria, p = DADOS.resumo.pagamentosSaldo;
  document.getElementById('stats').innerHTML =
    stat('⛟', 'Saldo de frete em aberto', fmtBRL(f.saldo), `${fmtNum(f.abertos)} carga(s) · frete total ${fmtBRL(f.total)}`, 'ac-amber') +
    stat('✓', 'Adiantado aos motoristas', fmtBRL(f.adiantado), 'baixas parciais na descarga', 'ac-teal') +
    stat('⚠', 'Frete vencido sem pagar', fmtBRL(f.vencidoValor), `${fmtNum(f.vencidos)} carga(s) com vencimento passado`, 'ac-blue') +
    stat('≣', 'Mercadoria em aberto', fmtBRL(m.saldo), `${fmtNum(m.abertos)} título(s) · pago ${fmtBRL(m.adiantado)}`, 'ac-blue') +
    stat('↧', 'Pagamentos de saldo', fmtBRL(p.adiantado), `${fmtNum(p.qtd)} lançamento(s) direto ao fornecedor`, 'ac-teal');
}

// Mercadoria: o que cai em cada vencimento (a sexta da 4ª semana).
function renderExtra() {
  const box = document.getElementById('extra');
  if (VISTA !== 'mercadoria') { box.innerHTML = ''; return; }
  const porVenc = new Map();
  DADOS.mercadoria.forEach((l) => {
    const k = l.dtvenc || 'sem';
    const a = porVenc.get(k) || { venc: k, qtd: 0, valor: 0, saldo: 0 };
    a.qtd++; a.valor += l.total; a.saldo += l.saldo;
    porVenc.set(k, a);
  });
  const linhas = [...porVenc.values()].sort((a, b) => a.venc.localeCompare(b.venc));
  if (!linhas.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="panel"><div class="phead"><div class="ttl">Mercadoria por vencimento</div>
      <div class="muted">o que está programado para cada data</div></div>
    <table><thead><tr><th>VENCIMENTO</th><th>CARGAS</th><th class="num">VALOR</th><th class="num">EM ABERTO</th></tr></thead>
    <tbody>${linhas.map((l) => `<tr><td>${l.venc === 'sem' ? '—' : fmtData(l.venc)}</td>
      <td class="muted">${fmtNum(l.qtd)}</td><td class="num">${fmtBRL(l.valor)}</td>
      <td class="num">${fmtBRL(l.saldo)}</td></tr>`).join('')}</tbody></table></div>`;
}

const COLS = {
  frete: ['DATA DA CARGA', 'MOTORISTA', 'HISTÓRICO', 'NOTA', 'VENCIMENTO', 'DIAS', 'FRETE', 'ADIANTADO', 'SALDO', 'SITUAÇÃO'],
  mercadoria: ['EMISSÃO', 'MOTORISTA', 'PESO', 'R$/KG', 'NOTA', 'VENCIMENTO', 'DIAS', 'VALOR', 'PAGO', 'SALDO', 'SITUAÇÃO'],
  pagamentos: ['DATA', 'HISTÓRICO', 'NOTA', 'VENCIMENTO', 'VALOR', 'PAGO', 'SALDO', 'SITUAÇÃO'],
};

function detalheHtml(l, span) {
  const tit = l.titulos.map((t) => {
    const sit = (t.dtbaixa || t.dtpago) ? `baixado em ${fmtData(t.dtbaixa || t.dtpago)}` : 'em aberto';
    return `<tr><td class="muted">${t.origem} · ${t.numlanc}/${t.prest}</td>
      <td class="muted">nota ${esc(t.numnota)}</td>
      <td class="muted">emissão ${fmtData(t.dtemissao)} · venc. ${fmtData(t.dtvenc)}</td>
      <td class="muted">${esc(t.historico)}</td>
      <td class="num">${fmtBRL(t.valor)}</td>
      <td class="num">${fmtBRL(t.vpago)}</td>
      <td class="muted">${sit}</td></tr>`;
  }).join('');
  const av = l.alerta ? `<div class="alertas-box"><div class="alertas-ttl">Confira à mão</div>
      <div class="alerta-item">${esc(l.alerta)} — o pareamento por nota + motorista pode ter juntado duas cargas.</div></div>` : '';
  return `<tr class="det"><td colspan="${span}">${av}
    <table class="subtab"><tbody>${tit}</tbody></table></td></tr>`;
}

function render() {
  renderStats();
  renderExtra();
  const cols = COLS[VISTA];
  document.getElementById('thead').innerHTML = '<tr>' + cols.map((c, i) =>
    `<th${i >= cols.length - 4 && VISTA !== 'pagamentos' ? ' class="num"' : (/VALOR|PAGO|SALDO/.test(c) ? ' class="num"' : '')}>${c}</th>`).join('') + '</tr>';

  const linhas = linhasDaVista();
  const tbody = document.getElementById('lista');
  if (!linhas.length) {
    tbody.innerHTML = `<tr><td colspan="${cols.length}" class="empty">Nada neste período/filtro.</td></tr>`;
  } else {
    tbody.innerHTML = linhas.map((l) => {
      const pill = `<span class="pill ${l.situacao === 'pago' ? 'pago' : (l.vencido ? 'vencido' : 'proximo')}">${PILL[l.situacao]}</span>`;
      const marca = l.alerta ? ' <span class="pill vence_hoje" title="confira à mão">!</span>' : '';
      let tds;
      if (VISTA === 'frete') {
        tds = `<td>${fmtData(l.data)}</td><td><b>${esc(l.motorista)}</b>${marca}</td>
          <td class="muted hist">${esc(l.historico)}</td><td class="muted">${esc(l.numnota)}</td>
          <td>${fmtData(l.dtvenc)}</td><td>${diasHtml(l)}</td>
          <td class="num">${fmtBRL(l.total)}</td><td class="num">${fmtBRL(l.adiantado)}</td>
          <td class="num"><b>${fmtBRL(l.saldo)}</b></td><td>${pill}</td>`;
      } else if (VISTA === 'mercadoria') {
        tds = `<td>${fmtData(l.data)}</td><td><b>${esc(l.motorista)}</b>${marca}</td>
          <td class="muted">${fmtKg(l.peso)}</td><td class="muted">${fmtRkg(l.total, l.peso)}</td>
          <td class="muted">${esc(l.numnota)}</td><td>${fmtData(l.dtvenc)}</td><td>${diasHtml(l)}</td>
          <td class="num">${fmtBRL(l.total)}</td><td class="num">${fmtBRL(l.adiantado)}</td>
          <td class="num"><b>${fmtBRL(l.saldo)}</b></td><td>${pill}</td>`;
      } else {
        tds = `<td>${fmtData(l.data)}</td><td class="muted">${esc(l.historico)}</td>
          <td class="muted">${esc(l.numnota)}</td><td>${fmtData(l.dtvenc)}</td>
          <td class="num">${fmtBRL(l.total)}</td><td class="num">${fmtBRL(l.adiantado)}</td>
          <td class="num">${fmtBRL(l.saldo)}</td><td>${pill}</td>`;
      }
      const row = `<tr class="click" data-k="${esc(l.chave)}">${tds}</tr>`;
      return row + (ABERTAS.has(l.chave) ? detalheHtml(l, cols.length) : '');
    }).join('');
    tbody.querySelectorAll('tr.click').forEach((tr) => {
      tr.onclick = () => {
        const k = tr.dataset.k;
        if (ABERTAS.has(k)) ABERTAS.delete(k); else ABERTAS.add(k);
        render();
      };
    });
  }

  const soma = linhas.reduce((a, l) => { a.t += l.total; a.a += l.adiantado; a.s += l.saldo; return a; }, { t: 0, a: 0, s: 0 });
  const nome = VISTA === 'frete' ? 'Fretes' : (VISTA === 'mercadoria' ? 'Mercadoria' : 'Pagamentos de saldo');
  document.getElementById('ptitulo').innerHTML = `${nome} <span class="muted" id="cont">· ${linhas.length} linha(s)</span>`;
  document.getElementById('ptotal').innerHTML =
    `total ${fmtBRL(soma.t)} · adiantado/pago ${fmtBRL(soma.a)} · <b>saldo ${fmtBRL(soma.s)}</b>`;
  const nd = (DADOS.descartados || []).length;
  document.getElementById('dica').textContent = nd
    ? `${nd} título(s) desdobrado(s) descartado(s) (substituídos pelas parcelas novas)` : '';
}

async function carregar() {
  const qs = INI ? `?ini=${INI}&fim=${FIM}` : `?fim=${FIM}`;
  DADOS = await api('/api/cargas' + qs);
  INI = DADOS.ini; FIM = DADOS.fim;
  document.getElementById('dtIni').value = INI;
  document.getElementById('dtFim').value = FIM;
  document.getElementById('modo').textContent = DADOS.modo === 'exemplo' ? '● dados de exemplo' : '● Oracle';
  render();
}

function falha(e) {
  document.getElementById('lista').innerHTML = `<tr><td colspan="11" class="empty">Falha: ${esc(e.message)}</td></tr>`;
}

document.getElementById('dtFim').value = FIM;
document.getElementById('aplicar').addEventListener('click', () => {
  const a = document.getElementById('dtIni').value, b = document.getElementById('dtFim').value;
  if (a) INI = a;
  if (b) FIM = b;
  if (INI > FIM) { const t = INI; INI = FIM; FIM = t; }
  ABERTAS.clear();
  carregar().catch(falha);
});
document.getElementById('busca').addEventListener('input', (e) => { BUSCA = e.target.value.trim(); if (DADOS) render(); });
document.getElementById('soAberto').addEventListener('change', (e) => { SO_ABERTO = e.target.checked; if (DADOS) render(); });
document.getElementById('seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  VISTA = b.dataset.v;
  document.querySelectorAll('#seg button').forEach((x) => x.classList.toggle('on', x === b));
  if (DADOS) render();
});

carregar().catch(falha);
