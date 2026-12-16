"""
Registro local (SQLite) — só dados operacionais, nunca imagem.

Já nasce com as entidades da rede (unidade, dispositivo, câmera) para, no futuro, vários
computadores de farmácias mandarem dados ao mesmo painel. Nesta fase só existe a unidade
"Ambiente de testes". Sacolas/objetos e conversão entram na próxima etapa.
"""
from __future__ import annotations

import json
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
-- zonas desenhadas por câmera (coordenadas de 0 a 1)
create table if not exists zonas (
  id text primary key,
  camera_id text not null references cameras(id),
  tipo text not null,                         -- porta | caixa | atendimento | fila | balcao | ignorar
  nome text not null,
  cor text,
  pontos text not null,                       -- json [[x,y],...]
  lado_dentro integer not null default 1,
  ativa integer not null default 1,
  ordem integer not null default 0,
  atualizado_em real not null
);
-- uma linha por visita (entrou pela porta ... saiu pela porta)
create table if not exists visitas (
  id integer primary key autoincrement,
  sessao_id integer not null references sessoes_monitoramento(id),
  numero integer not null,
  cliente integer not null,
  entrada real,
  saida real,
  status text not null,                       -- em_andamento | concluida | inconclusiva
  motivo text,
  tipo text not null default 'cliente',       -- cliente | atendente
  passou_caixa integer not null default 0,
  passou_atendimento integer not null default 0,
  passou_fila integer not null default 0,
  t_caixa real not null default 0,
  t_atendimento real not null default 0,
  t_fila real not null default 0,
  linha_do_tempo text,                        -- json [{t, texto}]
  atualizado_em real not null
);
create index if not exists vi_entrada_idx on visitas (entrada);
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
        self._colunas_novas()

    def _colunas_novas(self) -> None:
        """Atualiza bancos antigos SÓ acrescentando colunas (nada é apagado)."""
        existentes = {r[1] for r in self.con.execute("pragma table_info(visitas)").fetchall()}
        for nome, tipo in (("venda", "text"), ("venda_motivo", "text"), ("interacao_s", "real not null default 0"),
                           ("obj_entrada", "text"), ("obj_saida", "text")):
            if nome not in existentes:
                self.con.execute(f"alter table visitas add column {nome} {tipo}")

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

    # ---- zonas ------------------------------------------------------------------------
    def zonas(self, camera_id: str) -> list[dict]:
        cur = self._x("select id, tipo, nome, cor, pontos, lado_dentro, ativa from zonas where camera_id = ? order by ordem", (camera_id,))
        return [{"id": r[0][len(camera_id) + 1:], "tipo": r[1], "nome": r[2], "cor": r[3], "pontos": json.loads(r[4]),
                 "lado_dentro": r[5], "ativa": bool(r[6])} for r in cur.fetchall()]

    def salvar_zonas(self, camera_id: str, zonas: list[dict]) -> None:
        """Substitui as zonas DESTA câmera (só elas) pelo que veio do editor."""
        agora = time.time()
        with self._trava:
            self.con.execute("begin")
            try:
                self.con.execute("delete from zonas where camera_id = ?", (camera_id,))
                for i, z in enumerate(zonas):
                    self.con.execute(
                        "insert into zonas (id, camera_id, tipo, nome, cor, pontos, lado_dentro, ativa, ordem, atualizado_em) values (?,?,?,?,?,?,?,?,?,?)",
                        (f"{camera_id}:{z['id']}", camera_id, z["tipo"], z["nome"], z.get("cor"), json.dumps(z["pontos"]),
                         int(z.get("lado_dentro", 1)), 1 if z.get("ativa", True) else 0, i, agora))
                self.con.execute("commit")
            except Exception:
                self.con.execute("rollback")
                raise

    # ---- visitas ------------------------------------------------------------------------
    def salvar_visita(self, sessao_id: int, v) -> None:
        r = v.resumo(time.time())
        dados = (r["entrada"], r["saida"], r["status"], r["motivo"], r["tipo"], int(r["passou_caixa"]),
                 int(r["passou_atendimento"]), int(r["passou_fila"]), r["tempo_caixa_s"], r["tempo_atendimento_s"],
                 r["tempo_fila_s"], json.dumps(r["linha_do_tempo"], ensure_ascii=False), time.time(),
                 r["venda"], r["venda_motivo"], r["interacao_s"], r["obj_entrada"], r["obj_saida"])
        if v.id_banco is None:
            v.id_banco = self._x(
                """insert into visitas (entrada, saida, status, motivo, tipo, passou_caixa, passou_atendimento, passou_fila,
                   t_caixa, t_atendimento, t_fila, linha_do_tempo, atualizado_em, venda, venda_motivo, interacao_s,
                   obj_entrada, obj_saida, sessao_id, numero, cliente)
                   values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", dados + (sessao_id, v.numero, v.cliente)).lastrowid
        else:
            self._x("""update visitas set entrada=?, saida=?, status=?, motivo=?, tipo=?, passou_caixa=?, passou_atendimento=?,
                       passou_fila=?, t_caixa=?, t_atendimento=?, t_fila=?, linha_do_tempo=?, atualizado_em=?, venda=?,
                       venda_motivo=?, interacao_s=?, obj_entrada=?, obj_saida=? where id=?""",
                    dados + (v.id_banco,))

    def fechar_visitas_abertas(self, sessao_id: int) -> None:
        """Monitoramento encerrado com gente lá dentro: não inventa saída, fica inconclusiva."""
        self._x("""update visitas set status='inconclusiva', motivo='monitoramento encerrado antes da saída', atualizado_em=?
                   where sessao_id=? and status='em_andamento'""", (time.time(), sessao_id))

    def visitas(self, desde: float, ate: float, status: str | None = None, incluir_atendentes=False, limite=300) -> list[dict]:
        sql = """select id, sessao_id, numero, cliente, entrada, saida, status, motivo, tipo, passou_caixa, passou_atendimento,
                 passou_fila, t_caixa, t_atendimento, t_fila, venda, venda_motivo, interacao_s, obj_entrada, obj_saida
                 from visitas where coalesce(entrada, saida) between ? and ?"""
        args: list = [desde, ate]
        if status:
            sql += " and status = ?"
            args.append(status)
        if not incluir_atendentes:
            sql += " and tipo = 'cliente'"
        sql += " order by coalesce(entrada, saida) desc limit ?"
        args.append(limite)
        cols = ["id", "sessao_id", "numero", "cliente", "entrada", "saida", "status", "motivo", "tipo", "passou_caixa",
                "passou_atendimento", "passou_fila", "t_caixa", "t_atendimento", "t_fila", "venda", "venda_motivo",
                "interacao_s", "obj_entrada", "obj_saida"]
        out = []
        for r in self._x(sql, args).fetchall():
            d = dict(zip(cols, r))
            for k in ("passou_caixa", "passou_atendimento", "passou_fila"):
                d[k] = bool(d[k])
            d["permanencia_s"] = round(d["saida"] - d["entrada"], 1) if d["entrada"] and d["saida"] else None
            out.append(d)
        return out

    def visita(self, vid: int) -> dict | None:
        r = self._x("select coalesce(entrada, saida), linha_do_tempo from visitas where id = ?", (vid,)).fetchone()
        if not r:
            return None
        base = next((v for v in self.visitas(r[0] - 1, r[0] + 1, incluir_atendentes=True) if v["id"] == vid), {})
        return {**base, "linha_do_tempo": json.loads(r[1] or "[]")}

    def limpar_antigos(self, dias: int) -> None:
        limite = time.time() - dias * 86400
        self._x("delete from visitas where coalesce(entrada, saida, atualizado_em) < ?", (limite,))
        self._x("delete from eventos_rastreamento where t < ?", (limite,))
        self._x("delete from rastreamentos where inicio < ?", (limite,))
        self._x("delete from sessoes_monitoramento where iniciada_em < ? and encerrada_em is not null", (limite,))
