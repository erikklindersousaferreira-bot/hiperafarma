"""
Registro local (SQLite) — só dados operacionais, nunca imagem.

Já nasce com as entidades da rede (unidade, dispositivo, câmera) para, no futuro, vários
computadores de farmácias mandarem dados ao mesmo painel. Nesta fase só existe a unidade
"Ambiente de testes". Zonas, visitas e conversão entram nas próximas etapas.
"""
from __future__ import annotations

import sqlite3
import threading
import time
from pathlib import Path

ESQUEMA = """
create table if not exists unidades (
  id text primary key,
  nome text not null,
  teste integer not null default 1          -- 1 = ambiente de testes (nunca farmácia real)
);
create table if not exists dispositivos (
  id text primary key,
  unidade_id text not null references unidades(id),
  nome text,
  criado_em real not null
);
create table if not exists cameras (
  id text primary key,
  dispositivo_id text not null references dispositivos(id),
  fonte text not null,                       -- índice da webcam ou URL rtsp (futuro)
  nome text,
  criado_em real not null
);
create table if not exists sessoes_monitoramento (
  id integer primary key autoincrement,
  camera_id text not null references cameras(id),
  modelo text,
  iniciada_em real not null,
  encerrada_em real
);
-- uma linha por pessoa confirmada (Cliente #NNN) dentro de uma sessão
create table if not exists rastreamentos (
  id integer primary key autoincrement,
  sessao_id integer not null references sessoes_monitoramento(id),
  cliente integer not null,
  inicio real not null,
  fim real,
  recuperacoes integer not null default 0,
  cor_camisa text,
  cor_calca text,
  situacao text not null default 'em_andamento'   -- em_andamento | encerrado
);
create table if not exists eventos_rastreamento (
  id integer primary key autoincrement,
  sessao_id integer not null references sessoes_monitoramento(id),
  t real not null,
  tipo text not null,                         -- novo | perdido | recuperado | inconclusivo | encerrado
  cliente integer,
  detalhe text
);
create index if not exists ev_sessao_idx on eventos_rastreamento (sessao_id, t);
create index if not exists rs_sessao_idx on rastreamentos (sessao_id, cliente);
"""


class Banco:
    def __init__(self, arquivo: Path):
        arquivo.parent.mkdir(parents=True, exist_ok=True)
        self.con = sqlite3.connect(str(arquivo), check_same_thread=False, isolation_level=None)
        self.con.execute("pragma journal_mode=wal")
        self.con.executescript(ESQUEMA)
        self._trava = threading.Lock()

    def _x(self, sql, args=()):
        with self._trava:
            return self.con.execute(sql, args)

    def preparar_unidade(self, unidade: dict, dispositivo_id: str) -> None:
        self._x("insert or ignore into unidades (id, nome, teste) values (?, ?, 1)", (unidade["id"], unidade["nome"]))
        self._x("insert or ignore into dispositivos (id, unidade_id, nome, criado_em) values (?, ?, ?, ?)",
                (dispositivo_id, unidade["id"], "Notebook de testes", time.time()))

    def camera(self, dispositivo_id: str, fonte, nome: str) -> str:
        cid = f"{dispositivo_id}-cam-{fonte}"
        self._x("insert or ignore into cameras (id, dispositivo_id, fonte, nome, criado_em) values (?, ?, ?, ?, ?)",
                (cid, dispositivo_id, str(fonte), nome, time.time()))
        return cid

    def abrir_sessao(self, camera_id: str, modelo: str) -> int:
        return self._x("insert into sessoes_monitoramento (camera_id, modelo, iniciada_em) values (?, ?, ?)",
                       (camera_id, modelo, time.time())).lastrowid

    def fechar_sessao(self, sessao_id: int) -> None:
        agora = time.time()
        self._x("update sessoes_monitoramento set encerrada_em = ? where id = ?", (agora, sessao_id))
        self._x("update rastreamentos set fim = coalesce(fim, ?), situacao = 'encerrado' where sessao_id = ? and situacao = 'em_andamento'",
                (agora, sessao_id))

    def evento(self, sessao_id: int, t: float, tipo: str, cliente, detalhe: str,
               cor_camisa=None, cor_calca=None) -> None:
        self._x("insert into eventos_rastreamento (sessao_id, t, tipo, cliente, detalhe) values (?, ?, ?, ?, ?)",
                (sessao_id, t, tipo, cliente, detalhe))
        if tipo == "novo" and cliente is not None:
            self._x("insert into rastreamentos (sessao_id, cliente, inicio, cor_camisa, cor_calca) values (?, ?, ?, ?, ?)",
                    (sessao_id, cliente, t, cor_camisa, cor_calca))
        elif tipo == "recuperado" and cliente is not None:
            self._x("update rastreamentos set recuperacoes = recuperacoes + 1 where sessao_id = ? and cliente = ?", (sessao_id, cliente))
        elif tipo == "encerrado" and cliente is not None:
            self._x("update rastreamentos set fim = ?, situacao = 'encerrado' where sessao_id = ? and cliente = ?", (t, sessao_id, cliente))

    def eventos_recentes(self, limite: int = 50) -> list[dict]:
        cur = self._x("""select e.t, e.tipo, e.cliente, e.detalhe from eventos_rastreamento e
                         order by e.id desc limit ?""", (limite,))
        return [{"t": r[0], "tipo": r[1], "cliente": r[2], "detalhe": r[3]} for r in cur.fetchall()]

    def limpar_antigos(self, dias: int) -> None:
        limite = time.time() - dias * 86400
        self._x("delete from eventos_rastreamento where t < ?", (limite,))
        self._x("delete from rastreamentos where inicio < ?", (limite,))
        self._x("delete from sessoes_monitoramento where iniciada_em < ? and encerrada_em is not null", (limite,))
