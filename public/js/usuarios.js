document.getElementById('side').innerHTML = sidebar('usuarios');

const msg = document.getElementById('msg');
function aviso(texto, tipo) {
  msg.className = 'up-status' + (tipo ? ' ' + tipo : '');
  msg.textContent = texto;
  if (msg._t) clearTimeout(msg._t);
  if (texto) msg._t = setTimeout(() => { msg.textContent = ''; msg.className = 'up-status'; }, 6000);
}

async function jreq(url, opts) {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({ ok: false, erro: 'resposta inválida' }));
  if (!r.ok || j.ok === false) throw new Error(j.erro || ('HTTP ' + r.status));
  return j;
}

async function carregar() {
  const tbody = document.getElementById('lista');
  try {
    const j = await jreq('/api/usuarios');
    const us = j.usuarios || [];
    document.getElementById('cont').textContent = `· ${us.length}`;
    if (!us.length) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty">Nenhum usuário.</td></tr>`;
      return;
    }
    tbody.innerHTML = us.map((u) => `
      <tr data-u="${encodeURIComponent(u.usuario)}">
        <td>${u.usuario}</td>
        <td>
          <select class="sel selPapel">
            <option value="entregas"${u.papel === 'entregas' ? ' selected' : ''}>entregas</option>
            <option value="admin"${u.papel === 'admin' ? ' selected' : ''}>admin</option>
          </select>
        </td>
        <td><input class="sel inSenha" type="password" placeholder="(manter)" /></td>
        <td class="num">
          <button class="sel btnSalvar" type="button">Salvar</button>
          <button class="sel btnExcluir" type="button">Excluir</button>
        </td>
      </tr>`).join('');

    tbody.querySelectorAll('tr[data-u]').forEach((tr) => {
      const usuario = decodeURIComponent(tr.dataset.u);
      tr.querySelector('.btnSalvar').onclick = async () => {
        const papel = tr.querySelector('.selPapel').value;
        const senha = tr.querySelector('.inSenha').value;
        try {
          await jreq('/api/usuarios/' + encodeURIComponent(usuario), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ papel, senha }),
          });
          aviso(`✓ ${usuario} atualizado`, 'ok');
          carregar();
        } catch (e) { aviso('✗ ' + e.message, 'err'); }
      };
      tr.querySelector('.btnExcluir').onclick = async () => {
        if (!confirm(`Excluir o usuário "${usuario}"? Esta ação não pode ser desfeita.`)) return;
        try {
          await jreq('/api/usuarios/' + encodeURIComponent(usuario), { method: 'DELETE' });
          aviso(`✓ ${usuario} excluído`, 'ok');
          carregar();
        } catch (e) { aviso('✗ ' + e.message, 'err'); }
      };
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty">Falha: ${e.message}</td></tr>`;
  }
}

document.getElementById('addBtn').onclick = async () => {
  const usuario = document.getElementById('nUsuario').value.trim();
  const senha = document.getElementById('nSenha').value;
  const papel = document.getElementById('nPapel').value;
  try {
    await jreq('/api/usuarios', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, senha, papel }),
    });
    document.getElementById('nUsuario').value = '';
    document.getElementById('nSenha').value = '';
    aviso(`✓ ${usuario} criado`, 'ok');
    carregar();
  } catch (e) { aviso('✗ ' + e.message, 'err'); }
};

carregar();
