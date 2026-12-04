'use strict';
// Autenticação do painel: usuários com senha (hash bcrypt) em data/users.json,
// papéis (admin / entregas) e o "porteiro" que controla, no servidor, quais
// páginas e APIs cada papel pode acessar. Esconder o link no menu NÃO é
// controle — o bloqueio real está aqui.

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { AUTH } = require('./config');

// --- Papéis e permissões -----------------------------------------------------
const PAGINAS_TODAS = [
  'index.html', 'contas.html', 'dre.html', 'nordestao.html', 'cargas.html',
  'vendas.html', 'bradesco.html', 'entregas.html', 'usuarios.html',
];
const PAPEIS = ['admin', 'entregas'];

// '*' = tudo liberado (admin). Para os demais, listas explícitas.
const PERMISSOES = {
  admin: { paginas: '*', apis: '*' },
  entregas: { paginas: ['entregas.html'], apis: ['/api/entregas'] },
};

function ehAdmin(papel) { return papel === 'admin'; }
function home(papel) { return papel === 'entregas' ? 'entregas.html' : 'index.html'; }
function paginasDoPapel(papel) {
  const p = PERMISSOES[papel];
  if (!p) return [];
  return p.paginas === '*' ? PAGINAS_TODAS.slice() : p.paginas.slice();
}

// --- Armazenamento dos usuários ---------------------------------------------
function carregar() {
  try {
    const j = JSON.parse(fs.readFileSync(AUTH.usersFile, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch (e) {
    return [];
  }
}
function salvar(lista) {
  fs.mkdirSync(path.dirname(AUTH.usersFile), { recursive: true });
  fs.writeFileSync(AUTH.usersFile, JSON.stringify(lista, null, 2), 'utf8');
}
function achar(usuario) {
  const alvo = String(usuario || '').trim().toLowerCase();
  return carregar().find((u) => String(u.usuario).toLowerCase() === alvo) || null;
}

// Lista pública (sem o hash da senha).
function listar() {
  return carregar().map((u) => ({ usuario: u.usuario, papel: u.papel }));
}

function validarUsuario(nome) {
  const n = String(nome || '').trim();
  if (!n) throw new Error('informe o usuário.');
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(n)) throw new Error('usuário: 3 a 30 caracteres (letras, números, . _ -).');
  return n;
}
function validarSenha(senha) {
  const s = String(senha || '');
  if (s.length < 4) throw new Error('a senha precisa ter ao menos 4 caracteres.');
  return s;
}
function validarPapel(papel) {
  if (!PAPEIS.includes(papel)) throw new Error('papel inválido (use admin ou entregas).');
  return papel;
}

function criar({ usuario, senha, papel }) {
  const nome = validarUsuario(usuario);
  validarSenha(senha);
  validarPapel(papel);
  const lista = carregar();
  if (lista.some((u) => String(u.usuario).toLowerCase() === nome.toLowerCase())) {
    throw new Error('já existe um usuário com esse nome.');
  }
  lista.push({ usuario: nome, papel, hash: bcrypt.hashSync(String(senha), 10) });
  salvar(lista);
  return { usuario: nome, papel };
}

function atualizar(usuario, { senha, papel }) {
  const lista = carregar();
  const u = lista.find((x) => String(x.usuario).toLowerCase() === String(usuario || '').toLowerCase());
  if (!u) throw new Error('usuário não encontrado.');
  if (papel !== undefined && papel !== '') {
    validarPapel(papel);
    // não deixar remover o último admin rebaixando o papel
    if (u.papel === 'admin' && papel !== 'admin' && lista.filter((x) => x.papel === 'admin').length <= 1) {
      throw new Error('não é possível alterar: é o único admin.');
    }
    u.papel = papel;
  }
  if (senha !== undefined && senha !== '') {
    validarSenha(senha);
    u.hash = bcrypt.hashSync(String(senha), 10);
  }
  salvar(lista);
  return { usuario: u.usuario, papel: u.papel };
}

function remover(usuario) {
  const lista = carregar();
  const u = lista.find((x) => String(x.usuario).toLowerCase() === String(usuario || '').toLowerCase());
  if (!u) throw new Error('usuário não encontrado.');
  if (u.papel === 'admin' && lista.filter((x) => x.papel === 'admin').length <= 1) {
    throw new Error('não é possível excluir o último admin.');
  }
  salvar(lista.filter((x) => x !== u));
  return { ok: true };
}

// Confere credenciais; devolve { usuario, papel } ou null.
function verificar(usuario, senha) {
  const u = achar(usuario);
  if (!u || !u.hash) return null;
  try {
    if (!bcrypt.compareSync(String(senha || ''), u.hash)) return null;
  } catch (e) {
    return null;
  }
  return { usuario: u.usuario, papel: u.papel };
}

// Cria o admin inicial a partir do .env, só quando não existe NENHUM usuário.
function semearAdmin() {
  const lista = carregar();
  if (lista.length > 0) return;
  if (!AUTH.seedUser || !AUTH.seedPass) {
    console.warn('[auth] Nenhum usuário cadastrado e ADMIN_SEED_USER/ADMIN_SEED_PASS não definidos no .env — o login ficará inacessível até criar um admin.');
    return;
  }
  try {
    criar({ usuario: AUTH.seedUser, senha: AUTH.seedPass, papel: 'admin' });
    console.log(`[auth] Admin inicial "${AUTH.seedUser}" criado a partir do .env.`);
  } catch (e) {
    console.error('[auth] Falha ao semear admin:', e.message);
  }
}

// --- Porteiro (middleware) ---------------------------------------------------
// Público: login, logout, me, e os assets genéricos (css/js/fontes/favicon).
function ehPublico(p) {
  return p === '/login.html'
    || p === '/api/login' || p === '/api/logout' || p === '/api/me'
    || p === '/favicon.ico'
    || p.startsWith('/css/') || p.startsWith('/js/')
    || p.startsWith('/fonts/') || p.startsWith('/img/') || p.startsWith('/assets/');
}

function apiLiberada(perm, p) {
  if (perm.apis === '*') return true;
  return perm.apis.some((pre) => p === pre || p.startsWith(pre + '/'));
}

function porteiro(req, res, next) {
  const p = req.path;
  if (ehPublico(p)) return next();

  const s = req.session;
  const autenticado = s && s.usuario;
  const ehApi = p.startsWith('/api/');

  if (!autenticado) {
    if (ehApi) return res.status(401).json({ erro: 'não autenticado' });
    return res.redirect('/login.html');
  }

  const perm = PERMISSOES[s.papel];
  if (!perm) {
    if (ehApi) return res.status(403).json({ erro: 'sem permissão' });
    return res.redirect('/login.html');
  }
  if (perm.paginas === '*' && perm.apis === '*') return next(); // admin

  if (ehApi) {
    if (apiLiberada(perm, p)) return next();
    return res.status(403).json({ erro: 'sem permissão para este recurso' });
  }

  // páginas .html (assets já liberados em ehPublico)
  const page = p === '/' ? 'index.html' : p.replace(/^\//, '');
  if (page.endsWith('.html')) {
    const ok = perm.paginas.includes(page);
    if (!ok) return res.redirect('/' + home(s.papel));
  }
  return next();
}

module.exports = {
  PAPEIS, PAGINAS_TODAS,
  listar, criar, atualizar, remover, verificar, semearAdmin,
  ehAdmin, home, paginasDoPapel, porteiro,
};
