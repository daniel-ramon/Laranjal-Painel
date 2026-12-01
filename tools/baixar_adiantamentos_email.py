"""Baixa os anexos .xlsx das planilhas de adiantamento que o financeiro do
Nordestao envia por e-mail, direto para a pasta de adiantamentos do painel.

Conecta no Gmail por IMAP (senha de app), procura mensagens de um remetente
especifico dentro de uma janela de dias e, POR CONVERSA (thread), considera
apenas o .xlsx da MENSAGEM MAIS RECENTE — porque um mesmo pedido de antecipacao
costuma ter varias respostas de alinhamento e o ultimo arquivo e o atualizado.
Os anexos anteriores da mesma thread sao ignorados. A caixa e aberta em modo
somente-leitura: nao marca nada como lido nem altera o e-mail.

Dedup entre execucoes por conteudo: se o arquivo ja existe na pasta e e
identico, nao reescreve; caso o nome ja exista com conteudo diferente (correcao
reenviada com o mesmo nome), sobrescreve com a versao mais recente.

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
import email.utils
import imaplib
import json
import os
import re
import sys
import time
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


def _decodifica(raw: str) -> str:
    try:
        return str(make_header(decode_header(raw)))
    except Exception:  # noqa: BLE001
        return raw or ""


def _assunto_normalizado(msg) -> str:
    s = _decodifica(msg.get("Subject", "")).lower().strip()
    # remove prefixos de resposta/encaminhamento (pt/en), repetidos
    while True:
        novo = re.sub(r"^(re|res|enc|fw|fwd|encaminhada?)\s*:\s*", "", s, flags=re.I)
        if novo == s:
            break
        s = novo
    return s or "(sem assunto)"


def _chave_thread(linha_thrid: bytes, msg) -> str:
    """ID da conversa: X-GM-THRID (Gmail) ou, no fallback, o assunto normalizado."""
    try:
        m = re.search(rb"X-GM-THRID\s+(\d+)", linha_thrid or b"")
        if m:
            return "t" + m.group(1).decode()
    except Exception:  # noqa: BLE001
        pass
    return "s:" + _assunto_normalizado(msg)


def _data_msg(linha_thrid: bytes, msg) -> datetime:
    """Momento da mensagem (naive, hora local): INTERNALDATE do servidor;
    no fallback, o header Date. So precisa ser comparavel entre as mensagens."""
    try:
        tup = imaplib.Internaldate2tuple(linha_thrid)
        if tup:
            return datetime.fromtimestamp(time.mktime(tup))
    except Exception:  # noqa: BLE001
        pass
    try:
        d = email.utils.parsedate_to_datetime(msg.get("Date"))
        if d is not None:
            return datetime.fromtimestamp(d.timestamp())
    except Exception:  # noqa: BLE001
        pass
    return datetime.min


def _xlsx_da_msg(msg) -> list[tuple[str, bytes]]:
    anexos: list[tuple[str, bytes]] = []
    for parte in msg.walk():
        if parte.get_content_maintype() == "multipart":
            continue
        if parte.get("Content-Disposition") is None:
            continue
        nome_raw = parte.get_filename()
        if not nome_raw:
            continue
        nome = _nome_seguro(_decodifica(nome_raw))
        if not nome or nome.startswith("~$") or not nome.lower().endswith(".xlsx"):
            continue
        conteudo = parte.get_payload(decode=True)
        if conteudo:
            anexos.append((nome, conteudo))
    return anexos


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

    try:
        M = imaplib.IMAP4_SSL(host, port)
    except Exception as exc:  # noqa: BLE001
        return _erro(f"falha ao conectar em {host}:{port} - {exc}")

    # Por thread: guarda o anexo .xlsx da mensagem mais recente.
    # chave -> {"data": datetime, "anexos": [(nome, bytes), ...]}
    por_thread: dict[str, dict] = {}
    verificados = 0

    try:
        try:
            M.login(user, senha)
        except imaplib.IMAP4.error as exc:
            return _erro(f"login recusado (verifique usuario/senha de app): {exc}")

        typ, _ = M.select(mailbox, readonly=True)  # somente-leitura
        if typ != "OK":
            return _erro(f"caixa '{mailbox}' nao encontrada")

        desde = (datetime.now() - timedelta(days=max(dias, 1))).strftime("%d-%b-%Y")
        typ, dados = M.search(None, "FROM", f'"{remetente}"', "SINCE", desde)
        if typ != "OK":
            return _erro("busca IMAP falhou")

        for num in (dados[0] or b"").split():
            # 1) thread id + data (barato); 2) corpo para extrair anexos
            typ, dmeta = M.fetch(num, "(X-GM-THRID INTERNALDATE)")
            linha_meta = dmeta[0] if (typ == "OK" and dmeta and dmeta[0]) else b""
            if isinstance(linha_meta, tuple):
                linha_meta = linha_meta[0]

            typ, md = M.fetch(num, "(RFC822)")
            if typ != "OK" or not md or not md[0]:
                continue
            msg = email.message_from_bytes(md[0][1])

            anexos = _xlsx_da_msg(msg)
            if not anexos:
                continue
            verificados += len(anexos)

            chave = _chave_thread(linha_meta, msg)
            quando = _data_msg(linha_meta, msg)
            atual = por_thread.get(chave)
            if atual is None or quando >= atual["data"]:
                por_thread[chave] = {"data": quando, "anexos": anexos}
    finally:
        try:
            M.logout()
        except Exception:  # noqa: BLE001
            pass

    # Grava o(s) anexo(s) da ultima mensagem de cada thread (dedup por conteudo).
    baixados: list[str] = []
    for info in por_thread.values():
        for nome, conteudo in info["anexos"]:
            alvo = destino / nome
            try:
                if alvo.exists() and alvo.read_bytes() == conteudo:
                    continue  # ja temos exatamente este arquivo
                alvo.write_bytes(conteudo)  # novo ou correcao de mesmo nome -> sobrescreve
                baixados.append(nome)
            except Exception:  # noqa: BLE001
                continue

    print(json.dumps({"ok": True, "baixados": baixados, "verificados": verificados, "erro": None}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
