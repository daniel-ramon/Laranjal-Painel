"""Baixa os anexos .xlsx das planilhas de adiantamento que o financeiro do
Nordestao envia por e-mail, direto para a pasta de adiantamentos do painel.

Conecta no Gmail por IMAP (senha de app), procura mensagens de um remetente
especifico dentro de uma janela de dias e salva os anexos .xlsx cujo nome ainda
nao exista na pasta (dedup por nome, sem arquivo de estado). A caixa e aberta em
modo somente-leitura: nao marca nada como lido nem altera o e-mail.

Credenciais e filtros vem por VARIAVEIS DE AMBIENTE (nunca na linha de comando,
para a senha nao aparecer na lista de processos):
  ADIANT_IMAP_HOST    (padrao imap.gmail.com)
  ADIANT_IMAP_PORT    (padrao 993)
  ADIANT_IMAP_USER    conta Gmail
  ADIANT_IMAP_APPPASS senha de app (16 caracteres)
  ADIANT_EMAIL_FROM   remetente especifico
  ADIANT_IMAP_MAILBOX (padrao INBOX)
  ADIANT_EMAIL_DIAS   janela de busca em dias (padrao 45)

Uso:  python baixar_adiantamentos_email.py <pasta_destino>
Saida: JSON em stdout -> {"ok":bool,"baixados":[...],"verificados":N,"erro":str|null}
"""

from __future__ import annotations

import email
import imaplib
import json
import os
import re
import sys
from datetime import datetime, timedelta
from email.header import decode_header, make_header
from pathlib import Path


def _env(nome: str, padrao: str = "") -> str:
    return (os.environ.get(nome) or padrao).strip()


def _nome_seguro(nome: str) -> str:
    """So o nome-base, sem caminho e sem caracteres invalidos do Windows."""
    base = os.path.basename(nome or "")
    base = re.sub(r'[\\/:*?"<>|\r\n]', "_", base).strip()
    return base


def _decodifica_nome(raw: str) -> str:
    try:
        return str(make_header(decode_header(raw)))
    except Exception:  # noqa: BLE001
        return raw or ""


def _erro(msg: str) -> int:
    print(json.dumps({"ok": False, "baixados": [], "verificados": 0, "erro": msg[:400]}))
    return 1


def main() -> int:
    if len(sys.argv) < 2:
        return _erro("pasta de destino nao informada")
    destino = Path(sys.argv[1])

    host = _env("ADIANT_IMAP_HOST", "imap.gmail.com")
    port = int(_env("ADIANT_IMAP_PORT", "993") or "993")
    user = _env("ADIANT_IMAP_USER")
    senha = _env("ADIANT_IMAP_APPPASS")
    remetente = _env("ADIANT_EMAIL_FROM")
    mailbox = _env("ADIANT_IMAP_MAILBOX", "INBOX") or "INBOX"
    dias = int(_env("ADIANT_EMAIL_DIAS", "45") or "45")

    faltando = [n for n, v in (
        ("ADIANT_IMAP_USER", user), ("ADIANT_IMAP_APPPASS", senha), ("ADIANT_EMAIL_FROM", remetente)
    ) if not v]
    if faltando:
        return _erro("configuracao de e-mail incompleta no .env: " + ", ".join(faltando))

    try:
        destino.mkdir(parents=True, exist_ok=True)
    except Exception as exc:  # noqa: BLE001
        return _erro(f"nao foi possivel criar a pasta de destino: {exc}")

    existentes = {p.name.lower() for p in destino.glob("*") if p.is_file()}
    baixados: list[str] = []
    verificados = 0

    try:
        M = imaplib.IMAP4_SSL(host, port)
    except Exception as exc:  # noqa: BLE001
        return _erro(f"falha ao conectar em {host}:{port} - {exc}")

    try:
        try:
            M.login(user, senha)
        except imaplib.IMAP4.error as exc:
            return _erro(f"login recusado (verifique usuario/senha de app): {exc}")

        # somente-leitura: nao altera flags nem marca como lido
        typ, _ = M.select(mailbox, readonly=True)
        if typ != "OK":
            return _erro(f"caixa '{mailbox}' nao encontrada")

        desde = (datetime.now() - timedelta(days=max(dias, 1))).strftime("%d-%b-%Y")
        typ, dados = M.search(None, "FROM", f'"{remetente}"', "SINCE", desde)
        if typ != "OK":
            return _erro("busca IMAP falhou")

        ids = (dados[0] or b"").split()
        for num in ids:
            typ, msg_data = M.fetch(num, "(RFC822)")
            if typ != "OK" or not msg_data or not msg_data[0]:
                continue
            msg = email.message_from_bytes(msg_data[0][1])
            for parte in msg.walk():
                if parte.get_content_maintype() == "multipart":
                    continue
                if parte.get("Content-Disposition") is None:
                    continue
                nome_raw = parte.get_filename()
                if not nome_raw:
                    continue
                nome = _nome_seguro(_decodifica_nome(nome_raw))
                if not nome or nome.startswith("~$") or not nome.lower().endswith(".xlsx"):
                    continue
                verificados += 1
                if nome.lower() in existentes:
                    continue  # ja temos esse arquivo (dedup por nome)
                conteudo = parte.get_payload(decode=True)
                if not conteudo:
                    continue
                try:
                    (destino / nome).write_bytes(conteudo)
                except Exception:  # noqa: BLE001
                    continue
                existentes.add(nome.lower())
                baixados.append(nome)
    finally:
        try:
            M.logout()
        except Exception:  # noqa: BLE001
            pass

    print(json.dumps({"ok": True, "baixados": baixados, "verificados": verificados, "erro": None}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
