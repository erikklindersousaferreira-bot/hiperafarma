-- =============================================================================================
-- 0010 — Controle de materiais, etapa 2: perfil das farmácias, pedidos de material feitos pelas
-- farmácias, alertas verificados e dados para previsão/sugestão de envio.
-- Só cria tabelas e funções NOVAS. Não altera nenhuma tabela existente nem apaga dados.
-- Pode ser executado mais de uma vez.
-- =============================================================================================

-- Perfil da farmácia (usado para comparar só unidades parecidas)
create table if not exists mat_farmacia_perfil (
  farmacia_id    text primary key,
  porte          text check (porte in ('pequena', 'media', 'grande')),
  funcionarios   int check (funcionarios is null or funcionarios between 1 and 500),
  movimento      text check (movimento in ('baixo', 'medio', 'alto')),
  atualizado_por text,
  atualizado_em  timestamptz not null default now()
);

-- Pedido de material feito pela própria farmácia
create table if not exists mat_solicitacoes (
  id             uuid primary key default gen_random_uuid(),
  farmacia_id    text not null,
  status         text not null default 'pendente' check (status in ('pendente', 'atendida', 'recusada', 'cancelada')),
  observacao     text,
  criado_por     text not null,
  criado_em      timestamptz not null default now(),
  respondido_por text,
  respondido_em  timestamptz,
  resposta       text,
  movimento_id   uuid references mat_movimentos(id)
);
create index if not exists mat_solicitacoes_farm on mat_solicitacoes (farmacia_id, criado_em desc);
create index if not exists mat_solicitacoes_status on mat_solicitacoes (status);

create table if not exists mat_solicitacao_itens (
  id             uuid primary key default gen_random_uuid(),
  solicitacao_id uuid not null references mat_solicitacoes(id),
  material_id    uuid not null references mat_materiais(id),
  quantidade     numeric(12,2) not null check (quantidade > 0)
);
create index if not exists mat_solicitacao_itens_sol on mat_solicitacao_itens (solicitacao_id);

-- Alertas que alguém já conferiu (o alerta continua calculado, mas aparece como verificado)
create table if not exists mat_alertas_verificados (
  chave          text primary key,
  farmacia_id    text,
  nota           text,
  verificado_por text not null,
  verificado_em  timestamptz not null default now()
);

alter table mat_farmacia_perfil enable row level security;
alter table mat_solicitacoes enable row level security;
alter table mat_solicitacao_itens enable row level security;
alter table mat_alertas_verificados enable row level security;

-- ---- interno: farmácia da sessão (para as telas das farmácias) ------------------------------
create or replace function mat_farmacia_da_sessao(p_token text)
returns farmacias language plpgsql security definer set search_path = public, extensions as $$
declare v_usuario text := plat_sessao_usuario(p_token); v_f farmacias;
begin
  select * into v_f from farmacias where usuario = v_usuario and ativa limit 1;
  if v_f.id is null or v_f.usuario = 'admin' then
    raise exception 'sem_permissao' using hint = 'Esta tela é só para as farmácias.';
  end if;
  return v_f;
end $$;

-- ---- dados de consumo para previsão, alertas e sugestões (cálculo feito na tela) ------------
create or replace function mat_dados_consumo(p_token text, p_dias int default 400)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_de date := current_date - least(greatest(coalesce(p_dias, 400), 30), 1100);
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return jsonb_build_object(
    'hoje', current_date,
    'movimentos', (select coalesce(jsonb_agg(jsonb_build_array(mv.farmacia_id, i.material_id, mv.data, i.quantidade, i.custo_unitario, mv.tipo)
                                             order by mv.data), '[]')
                     from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                    where not mv.estornado and mv.tipo in ('distribuicao', 'compra_local') and mv.data >= v_de),
    'perfis', (select coalesce(jsonb_agg(to_jsonb(p)), '[]') from mat_farmacia_perfil p),
    'verificados', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from mat_alertas_verificados v
                     where v.verificado_em > now() - interval '120 days'),
    'pendentes', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'farmacia_id', s.farmacia_id, 'criado_em', s.criado_em,
                     'observacao', s.observacao, 'criado_por', s.criado_por,
                     'itens', (select coalesce(jsonb_agg(jsonb_build_object('material_id', si.material_id, 'quantidade', si.quantidade)), '[]')
                                 from mat_solicitacao_itens si where si.solicitacao_id = s.id)) order by s.criado_em), '[]')
                    from mat_solicitacoes s where s.status = 'pendente')
  );
end $$;

-- ---- perfil das farmácias -------------------------------------------------------------------
create or replace function mat_perfil_salvar(p_token text, p_dados jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  v_quem text := plat_exigir(p_token, 'materiais', 'editar');
  v_farm text := p_dados->>'farmacia_id';
  v_func int := nullif(p_dados->>'funcionarios', '')::int;
begin
  if v_farm is null or not exists (select 1 from farmacias where id::text = v_farm) then
    raise exception 'dados_invalidos' using hint = 'Farmácia não encontrada.';
  end if;
  if v_func is not null and (v_func < 1 or v_func > 500) then
    raise exception 'dados_invalidos' using hint = 'Número de funcionários inválido.';
  end if;
  insert into mat_farmacia_perfil (farmacia_id, porte, funcionarios, movimento, atualizado_por, atualizado_em)
  values (v_farm, nullif(p_dados->>'porte', ''), v_func, nullif(p_dados->>'movimento', ''), v_quem, now())
  on conflict (farmacia_id) do update set porte = excluded.porte, funcionarios = excluded.funcionarios,
    movimento = excluded.movimento, atualizado_por = v_quem, atualizado_em = now();
  perform plat_auditar(v_quem, 'materiais', 'editar', 'perfil', v_farm, p_dados);
end $$;

-- ---- alertas verificados --------------------------------------------------------------------
create or replace function mat_alerta_verificar(p_token text, p_chave text, p_farmacia_id text, p_nota text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_quem text := plat_exigir(p_token, 'materiais', 'editar');
begin
  if coalesce(btrim(p_chave), '') = '' then raise exception 'dados_invalidos' using hint = 'Alerta inválido.'; end if;
  insert into mat_alertas_verificados (chave, farmacia_id, nota, verificado_por)
  values (p_chave, p_farmacia_id, nullif(btrim(p_nota), ''), v_quem)
  on conflict (chave) do update set nota = excluded.nota, verificado_por = v_quem, verificado_em = now();
  perform plat_auditar(v_quem, 'materiais', 'verificar', 'alerta', p_chave, jsonb_build_object('nota', p_nota, 'farmacia_id', p_farmacia_id));
end $$;

-- ---- pedidos de material: lado da farmácia ---------------------------------------------------
create or replace function mat_farmacia_catalogo(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_f farmacias := mat_farmacia_da_sessao(p_token);
begin
  return jsonb_build_object(
    'farmacia', jsonb_build_object('id', v_f.id::text, 'nome', v_f.nome),
    'materiais', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'unidade', m.unidade,
                    'categoria', coalesce(c.nome, 'Outros'), 'categoria_ordem', coalesce(c.ordem, 999),
                    'ultimo_recebido', (select max(mv.data) from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                                         where mv.farmacia_id = v_f.id::text and i.material_id = m.id and not mv.estornado
                                           and mv.tipo in ('distribuicao', 'compra_local')))
                    order by coalesce(c.ordem, 999), m.nome), '[]')
                    from mat_materiais m left join mat_categorias c on c.id = m.categoria_id where m.ativo),
    'solicitacoes', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'criado_em', s.criado_em,
                    'observacao', s.observacao, 'resposta', s.resposta, 'respondido_em', s.respondido_em,
                    'itens', (select coalesce(jsonb_agg(jsonb_build_object('material', m.nome, 'unidade', m.unidade, 'quantidade', si.quantidade) order by m.nome), '[]')
                                from mat_solicitacao_itens si join mat_materiais m on m.id = si.material_id where si.solicitacao_id = s.id),
                    'enviado', (select coalesce(jsonb_agg(jsonb_build_object('material', m.nome, 'unidade', m.unidade, 'quantidade', i.quantidade) order by m.nome), '[]')
                                from mat_movimento_itens i join mat_materiais m on m.id = i.material_id where i.movimento_id = s.movimento_id))
                    order by s.criado_em desc), '[]')
                    from (select * from mat_solicitacoes where farmacia_id = v_f.id::text order by criado_em desc limit 30) s)
  );
end $$;

create or replace function mat_solicitacao_criar(p_token text, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_f farmacias := mat_farmacia_da_sessao(p_token);
  v_id uuid;
  v_item jsonb;
  v_qtd numeric;
begin
  if jsonb_typeof(p_dados->'itens') <> 'array' or jsonb_array_length(p_dados->'itens') = 0 then
    raise exception 'dados_invalidos' using hint = 'Escolha pelo menos um material.';
  end if;
  if jsonb_array_length(p_dados->'itens') > 80 then
    raise exception 'dados_invalidos' using hint = 'Pedido grande demais.';
  end if;
  if (select count(*) from mat_solicitacoes where farmacia_id = v_f.id::text and status = 'pendente') >= 5 then
    raise exception 'dados_invalidos' using hint = 'Já existem 5 pedidos de material aguardando a central. Aguarde o atendimento.';
  end if;
  insert into mat_solicitacoes (farmacia_id, observacao, criado_por)
  values (v_f.id::text, left(nullif(btrim(p_dados->>'observacao'), ''), 500), v_f.usuario)
  returning id into v_id;
  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    v_qtd := (v_item->>'quantidade')::numeric;
    if v_qtd is null or v_qtd <= 0 or v_qtd > 10000 then
      raise exception 'dados_invalidos' using hint = 'Quantidade inválida.';
    end if;
    if not exists (select 1 from mat_materiais where id = (v_item->>'material_id')::uuid and ativo) then
      raise exception 'dados_invalidos' using hint = 'Material não disponível.';
    end if;
    insert into mat_solicitacao_itens (solicitacao_id, material_id, quantidade)
    values (v_id, (v_item->>'material_id')::uuid, v_qtd);
  end loop;
  perform plat_auditar(v_f.usuario, 'materiais', 'criar', 'solicitacao', v_id::text, p_dados);
  return v_id;
end $$;

create or replace function mat_solicitacao_cancelar(p_token text, p_id uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_f farmacias := mat_farmacia_da_sessao(p_token);
begin
  update mat_solicitacoes set status = 'cancelada', respondido_por = v_f.usuario, respondido_em = now()
   where id = p_id and farmacia_id = v_f.id::text and status = 'pendente';
  if not found then raise exception 'nao_encontrado' using hint = 'Pedido não encontrado ou já atendido.'; end if;
  perform plat_auditar(v_f.usuario, 'materiais', 'cancelar', 'solicitacao', p_id::text, '{}'::jsonb);
end $$;

-- ---- pedidos de material: lado da central -----------------------------------------------------
create or replace function mat_solicitacoes_listar(p_token text, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'farmacia_id', s.farmacia_id, 'farmacia', f.nome,
            'status', s.status, 'observacao', s.observacao, 'criado_por', s.criado_por, 'criado_em', s.criado_em,
            'respondido_por', s.respondido_por, 'respondido_em', s.respondido_em, 'resposta', s.resposta, 'movimento_id', s.movimento_id,
            'itens', (select coalesce(jsonb_agg(jsonb_build_object('material_id', si.material_id, 'material', m.nome, 'unidade', m.unidade,
                        'quantidade', si.quantidade) order by m.nome), '[]')
                        from mat_solicitacao_itens si join mat_materiais m on m.id = si.material_id where si.solicitacao_id = s.id))
            order by (s.status = 'pendente') desc, s.criado_em desc)
          from (select * from mat_solicitacoes where p_status is null or status = p_status order by criado_em desc limit 200) s
          left join farmacias f on f.id::text = s.farmacia_id), '[]'::jsonb);
end $$;

-- Atende o pedido registrando o envio (mesma regra de saldo do envio normal), tudo de uma vez.
create or replace function mat_solicitacao_atender(p_token text, p_id uuid, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_quem text := plat_exigir(p_token, 'materiais', 'editar');
  v_sol mat_solicitacoes;
  v_mov uuid;
begin
  select * into v_sol from mat_solicitacoes where id = p_id for update;
  if v_sol.id is null or v_sol.status <> 'pendente' then
    raise exception 'nao_encontrado' using hint = 'Este pedido já foi atendido, recusado ou cancelado.';
  end if;
  v_mov := mat_movimento_registrar(p_token, p_dados || jsonb_build_object('tipo', 'distribuicao', 'farmacia_id', v_sol.farmacia_id,
             'observacao', coalesce(nullif(p_dados->>'observacao', ''), 'Pedido da farmácia')));
  update mat_solicitacoes set status = 'atendida', respondido_por = v_quem, respondido_em = now(),
         resposta = nullif(btrim(p_dados->>'resposta'), ''), movimento_id = v_mov
   where id = p_id;
  perform plat_auditar(v_quem, 'materiais', 'atender', 'solicitacao', p_id::text, jsonb_build_object('movimento_id', v_mov));
  return v_mov;
end $$;

create or replace function mat_solicitacao_recusar(p_token text, p_id uuid, p_resposta text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_quem text := plat_exigir(p_token, 'materiais', 'editar');
begin
  if coalesce(btrim(p_resposta), '') = '' then raise exception 'dados_invalidos' using hint = 'Escreva o motivo para a farmácia.'; end if;
  update mat_solicitacoes set status = 'recusada', respondido_por = v_quem, respondido_em = now(), resposta = btrim(p_resposta)
   where id = p_id and status = 'pendente';
  if not found then raise exception 'nao_encontrado' using hint = 'Este pedido já foi respondido.'; end if;
  perform plat_auditar(v_quem, 'materiais', 'recusar', 'solicitacao', p_id::text, jsonb_build_object('resposta', p_resposta));
end $$;

-- ---- acesso ---------------------------------------------------------------------------------
revoke all on function mat_farmacia_da_sessao(text) from public, anon, authenticated;
grant execute on function mat_dados_consumo(text, int) to anon, authenticated;
grant execute on function mat_perfil_salvar(text, jsonb) to anon, authenticated;
grant execute on function mat_alerta_verificar(text, text, text, text) to anon, authenticated;
grant execute on function mat_farmacia_catalogo(text) to anon, authenticated;
grant execute on function mat_solicitacao_criar(text, jsonb) to anon, authenticated;
grant execute on function mat_solicitacao_cancelar(text, uuid) to anon, authenticated;
grant execute on function mat_solicitacoes_listar(text, text) to anon, authenticated;
grant execute on function mat_solicitacao_atender(text, uuid, jsonb) to anon, authenticated;
grant execute on function mat_solicitacao_recusar(text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
