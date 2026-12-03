'use strict';
// ===== Cargas do fornecedor (Transfrutas Soares) =====
// Cada caminhão que chega gera, no contas a pagar, DOIS títulos:
//   · mercadoria → fornecedor 612 (TRANSPORTES E COMERCIO DE FRUTAS), conta 100000
//   · frete      → fornecedor 176 (FRETES EDIVAN), conta 100001
// O histórico é quem identifica a carga: no frete vem "PARTE FRETE <motorista>"
// e na mercadoria "<peso> KG - MOT <motorista>".
//
// Parte do frete é paga ao motorista no dia da descarga. No ERP isso aparece
// como baixa parcial: o título original é desdobrado (CODCOB='DESD', NUMLANCDESD
// preenchido) em duas parcelas com o MESMO número de nota — uma baixada (o que o
// motorista levou) e outra em aberto (o saldo que fica com o fornecedor).
// Por isso:
//   1) o título desdobrado original é descartado (senão o valor conta em dobro);
//   2) os títulos restantes são agrupados por nota + motorista = uma carga;
//   3) adiantado = Σ VPAGO do grupo; saldo = Σ VALOR − Σ VPAGO.
const { USE_MOCK, DRIVER, EMPRESAS, CARGAS } = require('./config');

function colsSQL() {
  return ['NUMLANC', 'PREST', 'TOTPREST', 'CODFORNEC', 'NUMNOTA', 'VALOR', 'VPAGO',
    'DTEMISSAO', 'DTVENC', 'DTBAIXA', 'DTPAGO', 'STATUS', 'CODCOB', 'NUMLANCDESD', 'HISTORICO']
    .map((c) => 't.' + c).join(', ');
}

function montarSQL(emp) {
  const forn = [CARGAS.fornecedores.mercadoria, CARGAS.fornecedores.frete]
    .map((n) => parseInt(n, 10)).filter(Number.isFinite).join(',');
  let where = `WHERE t.CODFORNEC IN (${forn})`
    + ` AND t.DTEMISSAO >= TO_DATE(:ini,'YYYY-MM-DD') AND t.DTEMISSAO < TO_DATE(:fim,'YYYY-MM-DD')`;
  if (emp.filial) where += ` AND t.CODFILIAL = '${String(emp.filial).replace(/'/g, "''")}'`;
  return `SELECT ${colsSQL()} FROM ${emp.schema}.CPAGAR t ${where}`
    + ` ORDER BY t.DTEMISSAO, t.NUMNOTA, t.NUMLANC, t.PREST`;
}

const dISO = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);

// 'YYYY-MM-DD' + 1 dia — transforma um fim inclusivo em limite exclusivo no SQL.
function diaSeguinteISO(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  const x = new Date(y, m - 1, d + 1);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0')
    + '-' + String(x.getDate()).padStart(2, '0');
}
function diasEntre(aISO, bISO) {
  const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(aISO) - p(bISO)) / 86400000);
}

// Chave de agrupamento: tira acento, pontuação e espaço duplicado.
function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// "PARTE FRETE PADEIRO (SAURIN)" → PADEIRO SAURIN
// "FRETE EDIVAN EM 01/12/2026"   → pagamento de saldo (não é carga)
function parseFrete(hist) {
  const h = String(hist || '').trim();
  const pagamento = /\bEM\s+\d{1,2}\/\d{1,2}\/\d{2,4}/i.test(h);
  let m = h.match(/^\s*(?:PARTE\s+)?FRETE\s+(.+)$/i);
  let motorista = m ? m[1].trim() : h;
  if (pagamento) motorista = motorista.replace(/\s*\bEM\s+\d{1,2}\/\d{1,2}\/\d{2,4}.*$/i, '').trim();
  return { motorista, pagamento };
}

// "30320 KG  - MOT SERGIO" → peso 30320, motorista SERGIO
// "22880 - IGOR"           → peso 22880, motorista IGOR
// "SALDO INICIAL"          → sem peso nem motorista
function parseMercadoria(hist) {
  const h = String(hist || '').trim();
  const mp = h.match(/(\d[\d.,]*)\s*(?:KG)?/i);
  let peso = null;
  if (mp) {
    const n = parseFloat(String(mp[1]).replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(n) && n > 0) peso = n;
  }
  let motorista = '';
  const mm = h.match(/-\s*(?:MOT\.?\s*)?([A-ZÀ-Ÿ][A-ZÀ-Ÿ\s().]*)$/i);
  if (mm) motorista = mm[1].trim();
  else {
    const alt = h.replace(/^[\d.,]+\s*(KG)?\s*/i, '').replace(/^(?:MOT\.?\s*)/i, '').trim();
    if (alt && !/^\d+$/.test(alt)) motorista = alt;
  }
  return { peso, motorista };
}

function normalizar(origem, row) {
  const forn = Number(row.CODFORNEC);
  const tipo = forn === Number(CARGAS.fornecedores.frete) ? 'frete' : 'mercadoria';
  const desdobrado = !!row.NUMLANCDESD && String(row.CODCOB || '').toUpperCase() === 'DESD';
  return {
    origem, tipo, codfornec: forn, desdobrado,
    numlanc: Number(row.NUMLANC), prest: row.PREST, totprest: row.TOTPREST,
    numnota: row.NUMNOTA,
    valor: Number(row.VALOR) || 0,
    vpago: Number(row.VPAGO) || 0,
    dtemissao: dISO(row.DTEMISSAO),
    dtvenc: dISO(row.DTVENC),
    dtbaixa: dISO(row.DTBAIXA),
    dtpago: dISO(row.DTPAGO),
    status: row.STATUS, codcob: row.CODCOB,
    numlancdesd: row.NUMLANCDESD || null,
    historico: row.HISTORICO || '',
  };
}

// Junta os títulos de uma mesma carga numa linha só.
function agrupar(titulos, hojeISO) {
  const grupos = new Map();
  titulos.forEach((t) => {
    const info = t.tipo === 'frete' ? parseFrete(t.historico) : parseMercadoria(t.historico);
    const chave = [t.origem, t.tipo, t.numnota, norm(info.motorista) || norm(t.historico)].join('|');
    let g = grupos.get(chave);
    if (!g) {
      g = {
        chave, origem: t.origem, tipo: t.tipo,
        numnota: t.numnota, motorista: info.motorista || '—',
        peso: info.peso || null,
        pagamentoSaldo: !!info.pagamento,
        historico: t.historico,
        data: t.dtemissao, dtvenc: t.dtvenc,
        total: 0, adiantado: 0, saldo: 0,
        titulos: [], abertos: 0, baixados: 0, alerta: null,
      };
      grupos.set(chave, g);
    }
    // data da carga = emissão mais antiga; vencimento = o mais próximo do grupo
    if (t.dtemissao && (!g.data || t.dtemissao < g.data)) g.data = t.dtemissao;
    if (t.dtvenc && (!g.dtvenc || t.dtvenc < g.dtvenc)) g.dtvenc = t.dtvenc;
    if (t.peso && !g.peso) g.peso = t.peso;
    g.total += t.valor;
    g.adiantado += t.vpago;
    if (t.dtbaixa || t.dtpago) g.baixados++; else g.abertos++;
    g.titulos.push(t);
  });

  const out = [];
  grupos.forEach((g) => {
    g.saldo = Math.round((g.total - g.adiantado) * 100) / 100;
    g.total = Math.round(g.total * 100) / 100;
    g.adiantado = Math.round(g.adiantado * 100) / 100;
    g.situacao = g.saldo <= 0.009 ? 'pago' : (g.adiantado > 0 ? 'parcial' : 'aberto');
    g.diasParaVenc = g.dtvenc ? diasEntre(g.dtvenc, hojeISO) : null;
    g.vencido = g.saldo > 0.009 && g.diasParaVenc !== null && g.diasParaVenc < 0;
    // Mais de um título em aberto no mesmo grupo: o pareamento pode ter juntado
    // duas cargas da mesma nota e do mesmo motorista. Vale conferir à mão.
    if (g.abertos > 1) g.alerta = 'mais de um título em aberto nesta nota/motorista';
    g.titulos.sort((a, b) => a.numlanc - b.numlanc || String(a.prest).localeCompare(String(b.prest)));
    out.push(g);
  });
  out.sort((a, b) => (b.data || '').localeCompare(a.data || '') || String(b.numnota).localeCompare(String(a.numnota)));
  return out;
}

function somar(linhas) {
  const r = { qtd: linhas.length, total: 0, adiantado: 0, saldo: 0, abertos: 0, vencidos: 0, vencidoValor: 0 };
  linhas.forEach((l) => {
    r.total += l.total; r.adiantado += l.adiantado; r.saldo += l.saldo;
    if (l.saldo > 0.009) r.abertos++;
    if (l.vencido) { r.vencidos++; r.vencidoValor += l.saldo; }
  });
  ['total', 'adiantado', 'saldo', 'vencidoValor'].forEach((k) => { r[k] = Math.round(r[k] * 100) / 100; });
  return r;
}

async function listar(iniS, fimS, hojeISO) {
  const hoje = hojeISO || new Date().toISOString().slice(0, 10);
  const fimExc = diaSeguinteISO(fimS);
  const titulos = [];
  const descartados = [];

  if (!USE_MOCK) {
    for (const emp of EMPRESAS) {
      const sql = montarSQL(emp);
      const rows = DRIVER === 'jdbc'
        ? await require('./db-jdbc').query(emp.id, sql, iniS, fimExc)
        : await require('./db').query(emp.id, sql, { ini: iniS, fim: fimExc });
      rows.forEach((r) => {
        const t = normalizar(emp.id, r);
        // título desdobrado: foi substituído pelas parcelas novas (contaria em dobro)
        if (t.desdobrado) descartados.push(t); else titulos.push(t);
      });
    }
  }

  const linhas = agrupar(titulos, hoje);
  const frete = linhas.filter((l) => l.tipo === 'frete' && !l.pagamentoSaldo);
  const pagamentos = linhas.filter((l) => l.tipo === 'frete' && l.pagamentoSaldo);
  const mercadoria = linhas.filter((l) => l.tipo === 'mercadoria');

  return {
    ini: iniS, fim: fimS, hoje,
    fornecedores: CARGAS.fornecedores,
    resumo: {
      frete: somar(frete),
      mercadoria: somar(mercadoria),
      pagamentosSaldo: somar(pagamentos),
    },
    frete, mercadoria, pagamentos,
    descartados: descartados.map((t) => ({
      origem: t.origem, numlanc: t.numlanc, prest: t.prest, numnota: t.numnota,
      valor: t.valor, numlancdesd: t.numlancdesd, historico: t.historico,
    })),
  };
}

module.exports = { listar, montarSQL, parseFrete, parseMercadoria, agrupar };
