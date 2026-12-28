-- =====================================================================================
-- Plataforma HiperaFarma — etapa 1: permissões por módulo, auditoria e Controle de Materiais
-- Rode no SQL Editor do Supabase do sistema de solicitação (projeto iqcqcpjbxjwzmwrpoiya).
--
-- TOTALMENTE ADITIVA: só cria tabelas novas (prefixos plat_ e mat_) e funções novas.
-- Nenhuma tabela existente (farmacias, pedidos, pedido_itens, produtos...) é alterada.
--
-- Segurança: as tabelas novas ficam com RLS LIGADO e SEM nenhuma política, então a chave
-- pública (anon) não lê nem escreve nada direto nelas. Todo acesso passa pelas funções
-- abaixo, que conferem o token da sessão e a permissão do usuário no próprio banco.
-- =====================================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------------
-- 1. Permissões, sessões e auditoria
-- ---------------------------------------------------------------------------------
create table if not exists plat_permissoes (
  usuario        text not null,                 -- mesmo "usuario" do login (tabela farmacias)
  modulo         text not null check (modulo in ('plataforma', 'materiais')),
  nivel          text not null check (nivel in ('ver', 'editar', 'admin')),
  concedido_por  text,
  concedido_em   timestamptz not null default now(),
  primary key (usuario, modulo)
);

create table if not exists plat_sessoes (
  token_hash  text primary key,                 -- só o hash do token fica guardado
  usuario     text not null,
  criada_em   timestamptz not null default now(),
  expira_em   timestamptz not null,
  ultimo_uso  timestamptz not null default now()
);
create index if not exists idx_plat_sessoes_usuario on plat_sessoes (usuario);

create table if not exists plat_tentativas (
  usuario        text primary key,
  falhas         int not null default 0,
  bloqueado_ate  timestamptz
);

create table if not exists plat_auditoria (
  id           bigserial primary key,
  criado_em    timestamptz not null default now(),
  usuario      text,
  modulo       text,
  acao         text not null,
  entidade     text,
  entidade_id  text,
  detalhes     jsonb
);
create index if not exists idx_plat_auditoria_data on plat_auditoria (criado_em desc);

-- o administrador atual já começa com acesso total
insert into plat_permissoes (usuario, modulo, nivel, concedido_por)
values ('admin', 'plataforma', 'admin', 'instalação'), ('admin', 'materiais', 'admin', 'instalação')
on conflict (usuario, modulo) do nothing;

-- ---------------------------------------------------------------------------------
-- 2. Controle de Materiais (consumo interno — NÃO é estoque de medicamentos)
-- ---------------------------------------------------------------------------------
create table if not exists mat_categorias (
  id      uuid primary key default gen_random_uuid(),
  nome    text not null unique,
  ordem   int not null default 0,
  ativa   boolean not null default true
);

create table if not exists mat_fornecedores (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null unique,
  contato   text,
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);

create table if not exists mat_materiais (
  id                uuid primary key default gen_random_uuid(),
  nome              text not null,
  categoria_id      uuid references mat_categorias(id),
  unidade           text not null default 'unidade',
  custo_unitario    numeric(12,2) not null default 0 check (custo_unitario >= 0),
  fornecedor_id     uuid references mat_fornecedores(id),
  controla_estoque  boolean not null default true,   -- tem estoque na central?
  estoque_minimo    numeric(12,2),
  ativo             boolean not null default true,
  criado_em         timestamptz not null default now(),
  criado_por        text,
  atualizado_em     timestamptz not null default now()
);
create unique index if not exists uq_mat_materiais_nome on mat_materiais (lower(nome));

-- Uma movimentação = um "envio"/"compra" com vários materiais.
--   entrada       compra/chegada de material na central
--   distribuicao  envio da central para uma farmácia
--   compra_local  material comprado pela própria farmácia (não passa pela central)
--   ajuste        correção de saldo da central (contagem)
-- Nada é apagado: uma correção marca a movimentação como "estornada" (com motivo, quem e
-- quando) e, se for o caso, aponta para a movimentação que a substituiu.
create table if not exists mat_movimentos (
  id               uuid primary key default gen_random_uuid(),
  tipo             text not null check (tipo in ('entrada', 'distribuicao', 'compra_local', 'ajuste')),
  farmacia_id      text,                                   -- id da tabela farmacias
  data             date not null default current_date,
  fornecedor_id    uuid references mat_fornecedores(id),
  responsavel      text,
  observacao       text,
  criado_por       text not null,
  criado_em        timestamptz not null default now(),
  estornado        boolean not null default false,
  estornado_por    text,
  estornado_em     timestamptz,
  motivo_estorno   text,
  substituido_por  uuid references mat_movimentos(id),
  check (tipo not in ('distribuicao', 'compra_local') or farmacia_id is not null)
);
create index if not exists idx_mat_mov_data on mat_movimentos (data desc);
create index if not exists idx_mat_mov_farmacia on mat_movimentos (farmacia_id, data desc);

create table if not exists mat_movimento_itens (
  id              bigserial primary key,
  movimento_id    uuid not null references mat_movimentos(id),
  material_id     uuid not null references mat_materiais(id),
  quantidade      numeric(12,2) not null check (quantidade <> 0),
  custo_unitario  numeric(12,2) not null default 0 check (custo_unitario >= 0)
);
create index if not exists idx_mat_itens_mov on mat_movimento_itens (movimento_id);
create index if not exists idx_mat_itens_material on mat_movimento_itens (material_id);

insert into mat_categorias (nome, ordem) values
  ('Limpeza', 1), ('Água', 2), ('Higiene', 3), ('Escritório', 4), ('Impressão', 5),
  ('Embalagens', 6), ('Copa e cozinha', 7), ('Outros', 99)
on conflict (nome) do nothing;

-- RLS ligado e sem políticas: a chave pública não acessa nada direto.
alter table plat_permissoes      enable row level security;
alter table plat_sessoes         enable row level security;
alter table plat_tentativas      enable row level security;
alter table plat_auditoria       enable row level security;
alter table mat_categorias       enable row level security;
alter table mat_fornecedores     enable row level security;
alter table mat_materiais        enable row level security;
alter table mat_movimentos       enable row level security;
alter table mat_movimento_itens  enable row level security;

-- ---------------------------------------------------------------------------------
-- 3. Funções internas (não podem ser chamadas pelo site)
-- ---------------------------------------------------------------------------------
create or replace function plat_sessao_usuario(p_token text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_usuario text;
begin
  if p_token is null or length(p_token) < 32 then
    raise exception 'sessao_invalida' using hint = 'Entre de novo para continuar.';
  end if;
  update plat_sessoes set ultimo_uso = now()
   where token_hash = encode(digest(p_token, 'sha256'), 'hex') and expira_em > now()
   returning usuario into v_usuario;
  if v_usuario is null then
    raise exception 'sessao_invalida' using hint = 'Sua sessão expirou. Entre de novo.';
  end if;
  -- login desativado perde o acesso na hora
  if not exists (select 1 from farmacias f where f.usuario = v_usuario and f.ativa) then
    raise exception 'sessao_invalida' using hint = 'Este usuário foi desativado.';
  end if;
  return v_usuario;
end $$;

create or replace function plat_exigir(p_token text, p_modulo text, p_nivel text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  v_usuario text := plat_sessao_usuario(p_token);
  v_nivel text;
  peso constant jsonb := '{"ver":1,"editar":2,"admin":3}';
begin
  select nivel into v_nivel from plat_permissoes where usuario = v_usuario and modulo = p_modulo;
  if v_nivel is null or (peso->>v_nivel)::int < (peso->>p_nivel)::int then
    raise exception 'sem_permissao' using hint = 'Você não tem permissão para isso. Peça ao administrador.';
  end if;
  return v_usuario;
end $$;

create or replace function plat_auditar(p_usuario text, p_modulo text, p_acao text, p_entidade text, p_id text, p_detalhes jsonb)
returns void language sql security definer set search_path = public, extensions as $$
  insert into plat_auditoria (usuario, modulo, acao, entidade, entidade_id, detalhes)
  values (p_usuario, p_modulo, p_acao, p_entidade, p_id, p_detalhes);
$$;

-- saldo da central por material (movimentações estornadas não contam)
create or replace function mat_saldos_central()
returns table (material_id uuid, saldo numeric) language sql stable security definer set search_path = public, extensions as $$
  select i.material_id,
         sum(case m.tipo when 'entrada' then i.quantidade
                         when 'ajuste' then i.quantidade
                         when 'distribuicao' then -i.quantidade
                         else 0 end)
    from mat_movimento_itens i
    join mat_movimentos m on m.id = i.movimento_id
   where not m.estornado
   group by i.material_id;
$$;

-- ---------------------------------------------------------------------------------
-- 4. API da plataforma (chamada pelo site)
-- ---------------------------------------------------------------------------------
create or replace function plat_login(p_usuario text, p_senha text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_t plat_tentativas;
  v_ok boolean;
  v_token text;
  v_perms jsonb;
begin
  select * into v_t from plat_tentativas where usuario = p_usuario;
  -- erros voltam como resposta (e não como exceção) pra contagem de tentativas não ser desfeita
  if v_t.bloqueado_ate is not null and v_t.bloqueado_ate > now() then
    return jsonb_build_object('erro', 'Muitas tentativas. Tente de novo em alguns minutos.');
  end if;
  select exists (select 1 from farmacias where usuario = p_usuario and senha_hash = p_senha and ativa) into v_ok;
  if not v_ok then
    insert into plat_tentativas (usuario, falhas) values (p_usuario, 1)
      on conflict (usuario) do update set falhas = plat_tentativas.falhas + 1,
        bloqueado_ate = case when plat_tentativas.falhas + 1 >= 5 then now() + interval '5 minutes' else null end;
    return jsonb_build_object('erro', 'Usuário ou senha incorretos.');
  end if;
  delete from plat_tentativas where usuario = p_usuario;
  delete from plat_sessoes where expira_em < now();
  v_token := encode(gen_random_bytes(32), 'hex');
  insert into plat_sessoes (token_hash, usuario, expira_em)
  values (encode(digest(v_token, 'sha256'), 'hex'), p_usuario, now() + interval '12 hours');
  select coalesce(jsonb_object_agg(modulo, nivel), '{}'::jsonb) into v_perms from plat_permissoes where usuario = p_usuario;
  return jsonb_build_object('token', v_token, 'usuario', p_usuario, 'permissoes', v_perms,
                            'expira_em', now() + interval '12 hours');
end $$;

create or replace function plat_logout(p_token text)
returns void language sql security definer set search_path = public, extensions as $$
  delete from plat_sessoes where token_hash = encode(digest(p_token, 'sha256'), 'hex');
$$;

create or replace function plat_minhas_permissoes(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_usuario text := plat_sessao_usuario(p_token);
begin
  return jsonb_build_object('usuario', v_usuario, 'permissoes',
    (select coalesce(jsonb_object_agg(modulo, nivel), '{}'::jsonb) from plat_permissoes where usuario = v_usuario));
end $$;

create or replace function plat_usuarios_listar(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform plat_exigir(p_token, 'plataforma', 'admin');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'usuario', f.usuario, 'nome', f.nome, 'ativa', f.ativa,
             'permissoes', (select coalesce(jsonb_object_agg(p.modulo, p.nivel), '{}'::jsonb)
                              from plat_permissoes p where p.usuario = f.usuario))
           order by (f.usuario = 'admin') desc, f.nome)
      from farmacias f), '[]'::jsonb);
end $$;

create or replace function plat_permissao_definir(p_token text, p_usuario text, p_modulo text, p_nivel text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_quem text := plat_exigir(p_token, 'plataforma', 'admin');
begin
  if p_modulo not in ('plataforma', 'materiais') then raise exception 'modulo_invalido'; end if;
  if not exists (select 1 from farmacias where usuario = p_usuario) then raise exception 'usuario_inexistente'; end if;
  if p_nivel is null or p_nivel = '' then
    if p_modulo = 'plataforma' and (select count(*) from plat_permissoes where modulo = 'plataforma' and nivel = 'admin' and usuario <> p_usuario) = 0 then
      raise exception 'ultimo_admin' using hint = 'Precisa ficar pelo menos um administrador da plataforma.';
    end if;
    delete from plat_permissoes where usuario = p_usuario and modulo = p_modulo;
  else
    if p_nivel not in ('ver', 'editar', 'admin') then raise exception 'nivel_invalido'; end if;
    insert into plat_permissoes (usuario, modulo, nivel, concedido_por) values (p_usuario, p_modulo, p_nivel, v_quem)
      on conflict (usuario, modulo) do update set nivel = excluded.nivel, concedido_por = excluded.concedido_por, concedido_em = now();
  end if;
  perform plat_auditar(v_quem, 'plataforma', 'permissao', 'usuario', p_usuario,
                       jsonb_build_object('modulo', p_modulo, 'nivel', p_nivel));
end $$;

create or replace function plat_auditoria_listar(p_token text, p_limite int default 200, p_modulo text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform plat_exigir(p_token, 'plataforma', 'admin');
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.criado_em desc)
                     from (select * from plat_auditoria
                            where p_modulo is null or modulo = p_modulo
                            order by criado_em desc limit least(greatest(p_limite, 1), 1000)) a), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------
-- 5. API do Controle de Materiais
-- ---------------------------------------------------------------------------------
create or replace function mat_dados_base(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return jsonb_build_object(
    'categorias', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.nome), '[]') from mat_categorias c),
    'fornecedores', (select coalesce(jsonb_agg(to_jsonb(f) order by f.nome), '[]') from mat_fornecedores f),
    'farmacias', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id::text, 'nome', f.nome) order by f.nome), '[]')
                    from farmacias f where f.ativa and f.usuario <> 'admin'),
    'materiais', (select coalesce(jsonb_agg(jsonb_build_object(
                     'id', m.id, 'nome', m.nome, 'categoria_id', m.categoria_id, 'unidade', m.unidade,
                     'custo_unitario', m.custo_unitario, 'fornecedor_id', m.fornecedor_id,
                     'controla_estoque', m.controla_estoque, 'estoque_minimo', m.estoque_minimo, 'ativo', m.ativo,
                     'estoque_central', case when m.controla_estoque then coalesce(s.saldo, 0) end,
                     'ultima_compra', (select max(mv.data) from mat_movimento_itens i join mat_movimentos mv on mv.id = i.movimento_id
                                        where i.material_id = m.id and mv.tipo = 'entrada' and not mv.estornado)
                   ) order by m.nome), '[]')
                    from mat_materiais m left join mat_saldos_central() s on s.material_id = m.id)
  );
end $$;

create or replace function mat_material_salvar(p_token text, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_quem text := plat_exigir(p_token, 'materiais', 'editar');
  v_id uuid := nullif(p_dados->>'id', '')::uuid;
  v_nome text := btrim(coalesce(p_dados->>'nome', ''));
begin
  if v_nome = '' then raise exception 'dados_invalidos' using hint = 'Informe o nome do material.'; end if;
  if coalesce((p_dados->>'custo_unitario')::numeric, 0) < 0 then raise exception 'dados_invalidos' using hint = 'Custo não pode ser negativo.'; end if;
  if exists (select 1 from mat_materiais where lower(nome) = lower(v_nome) and id is distinct from v_id) then
    raise exception 'dados_invalidos' using hint = 'Já existe um material com esse nome.';
  end if;
  if v_id is null then
    insert into mat_materiais (nome, categoria_id, unidade, custo_unitario, fornecedor_id, controla_estoque, estoque_minimo, ativo, criado_por)
    values (v_nome, nullif(p_dados->>'categoria_id', '')::uuid, coalesce(nullif(btrim(p_dados->>'unidade'), ''), 'unidade'),
            coalesce((p_dados->>'custo_unitario')::numeric, 0), nullif(p_dados->>'fornecedor_id', '')::uuid,
            coalesce((p_dados->>'controla_estoque')::boolean, true), nullif(p_dados->>'estoque_minimo', '')::numeric,
            coalesce((p_dados->>'ativo')::boolean, true), v_quem)
    returning id into v_id;
    perform plat_auditar(v_quem, 'materiais', 'criar', 'material', v_id::text, p_dados);
  else
    perform plat_auditar(v_quem, 'materiais', 'editar', 'material', v_id::text,
      jsonb_build_object('antes', (select to_jsonb(m) from mat_materiais m where id = v_id), 'depois', p_dados));
    update mat_materiais set
      nome = v_nome,
      categoria_id = nullif(p_dados->>'categoria_id', '')::uuid,
      unidade = coalesce(nullif(btrim(p_dados->>'unidade'), ''), 'unidade'),
      custo_unitario = coalesce((p_dados->>'custo_unitario')::numeric, 0),
      fornecedor_id = nullif(p_dados->>'fornecedor_id', '')::uuid,
      controla_estoque = coalesce((p_dados->>'controla_estoque')::boolean, true),
      estoque_minimo = nullif(p_dados->>'estoque_minimo', '')::numeric,
      ativo = coalesce((p_dados->>'ativo')::boolean, true),
      atualizado_em = now()
    where id = v_id;
    if not found then raise exception 'nao_encontrado'; end if;
  end if;
  return v_id;
end $$;

create or replace function mat_cadastro_simples_salvar(p_token text, p_tipo text, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_quem text := plat_exigir(p_token, 'materiais', 'editar');
  v_id uuid := nullif(p_dados->>'id', '')::uuid;
  v_nome text := btrim(coalesce(p_dados->>'nome', ''));
begin
  if v_nome = '' then raise exception 'dados_invalidos' using hint = 'Informe o nome.'; end if;
  if p_tipo = 'categoria' then
    if v_id is null then
      insert into mat_categorias (nome, ordem) values (v_nome, coalesce((p_dados->>'ordem')::int, 50)) returning id into v_id;
    else
      update mat_categorias set nome = v_nome, ativa = coalesce((p_dados->>'ativa')::boolean, true) where id = v_id;
    end if;
  elsif p_tipo = 'fornecedor' then
    if v_id is null then
      insert into mat_fornecedores (nome, contato) values (v_nome, nullif(btrim(p_dados->>'contato'), '')) returning id into v_id;
    else
      update mat_fornecedores set nome = v_nome, contato = nullif(btrim(p_dados->>'contato'), ''),
             ativo = coalesce((p_dados->>'ativo')::boolean, true) where id = v_id;
    end if;
  else
    raise exception 'tipo_invalido';
  end if;
  perform plat_auditar(v_quem, 'materiais', case when p_dados ? 'id' then 'editar' else 'criar' end, p_tipo, v_id::text, p_dados);
  return v_id;
exception when unique_violation then
  raise exception 'dados_invalidos' using hint = 'Esse nome já está cadastrado.';
end $$;

-- Registra uma movimentação com vários materiais de uma vez.
-- p_dados: {tipo, farmacia_id, data, fornecedor_id, responsavel, observacao,
--           itens: [{material_id, quantidade, custo_unitario}], substitui: id da movimentação corrigida,
--           permitir_sem_saldo: true para registrar distribuição mesmo sem saldo na central}
create or replace function mat_movimento_registrar(p_token text, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_quem text := plat_exigir(p_token, 'materiais', 'editar');
  v_tipo text := p_dados->>'tipo';
  v_farm text := nullif(p_dados->>'farmacia_id', '');
  v_data date := coalesce(nullif(p_dados->>'data', '')::date, current_date);
  v_subst uuid := nullif(p_dados->>'substitui', '')::uuid;
  v_id uuid;
  v_item jsonb;
  v_qtd numeric;
  v_custo numeric;
  v_mat mat_materiais;
  v_falta text := '';
begin
  if v_tipo not in ('entrada', 'distribuicao', 'compra_local', 'ajuste') then
    raise exception 'dados_invalidos' using hint = 'Tipo de movimentação inválido.';
  end if;
  if v_tipo in ('distribuicao', 'compra_local') then
    if v_farm is null or not exists (select 1 from farmacias where id::text = v_farm) then
      raise exception 'dados_invalidos' using hint = 'Escolha a farmácia.';
    end if;
  else
    v_farm := null;
  end if;
  if v_data > current_date + 1 then raise exception 'dados_invalidos' using hint = 'A data não pode ser no futuro.'; end if;
  if jsonb_typeof(p_dados->'itens') <> 'array' or jsonb_array_length(p_dados->'itens') = 0 then
    raise exception 'dados_invalidos' using hint = 'Adicione pelo menos um material.';
  end if;

  -- correção: a movimentação antiga é estornada (fica no histórico) e substituída por esta
  if v_subst is not null then
    if not exists (select 1 from mat_movimentos where id = v_subst and not estornado) then
      raise exception 'dados_invalidos' using hint = 'A movimentação que você está corrigindo não existe ou já foi corrigida.';
    end if;
    update mat_movimentos set estornado = true, estornado_por = v_quem, estornado_em = now(),
           motivo_estorno = coalesce(nullif(btrim(p_dados->>'motivo_correcao'), ''), 'corrigida')
     where id = v_subst;
  end if;

  insert into mat_movimentos (tipo, farmacia_id, data, fornecedor_id, responsavel, observacao, criado_por)
  values (v_tipo, v_farm, v_data, nullif(p_dados->>'fornecedor_id', '')::uuid,
          nullif(btrim(p_dados->>'responsavel'), ''), nullif(btrim(p_dados->>'observacao'), ''), v_quem)
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_dados->'itens') loop
    select * into v_mat from mat_materiais where id = nullif(v_item->>'material_id', '')::uuid;
    if v_mat.id is null then raise exception 'dados_invalidos' using hint = 'Material não encontrado.'; end if;
    v_qtd := (v_item->>'quantidade')::numeric;
    if v_qtd is null or v_qtd = 0 or (v_tipo <> 'ajuste' and v_qtd < 0) then
      raise exception 'dados_invalidos' using hint = format('Quantidade inválida para %s.', v_mat.nome);
    end if;
    -- custo: compra informa o preço pago; envio usa o custo atual do material
    v_custo := case when v_tipo in ('entrada', 'compra_local')
                    then coalesce(nullif(v_item->>'custo_unitario', '')::numeric, v_mat.custo_unitario)
                    else v_mat.custo_unitario end;
    if v_custo < 0 then raise exception 'dados_invalidos' using hint = 'Custo não pode ser negativo.'; end if;
    insert into mat_movimento_itens (movimento_id, material_id, quantidade, custo_unitario)
    values (v_id, v_mat.id, v_qtd, v_custo);
    -- compra na central atualiza o preço de referência (o histórico fica nas entradas)
    if v_tipo = 'entrada' and v_custo > 0 then
      update mat_materiais set custo_unitario = v_custo, atualizado_em = now() where id = v_mat.id;
    end if;
  end loop;

  -- envio sem saldo na central: avisa (a menos que a pessoa confirme)
  if v_tipo = 'distribuicao' and not coalesce((p_dados->>'permitir_sem_saldo')::boolean, false) then
    select string_agg(format('%s (tem %s, pediu %s)', m.nome, trim_scale(coalesce(s.saldo, 0) + i.quantidade), trim_scale(i.quantidade)), ', ')
      into v_falta
      from mat_movimento_itens i
      join mat_materiais m on m.id = i.material_id and m.controla_estoque
      left join mat_saldos_central() s on s.material_id = m.id
     where i.movimento_id = v_id and coalesce(s.saldo, 0) < 0;
    if v_falta is not null then
      raise exception 'sem_saldo' using hint = 'A central não tem saldo suficiente: ' || v_falta;
    end if;
  end if;

  if v_subst is not null then
    update mat_movimentos set substituido_por = v_id where id = v_subst;
  end if;
  perform plat_auditar(v_quem, 'materiais', case when v_subst is null then 'registrar' else 'corrigir' end,
                       'movimento', v_id::text, p_dados);
  return v_id;
end $$;

create or replace function mat_movimento_estornar(p_token text, p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_quem text := plat_exigir(p_token, 'materiais', 'editar');
begin
  if btrim(coalesce(p_motivo, '')) = '' then raise exception 'dados_invalidos' using hint = 'Informe o motivo da correção.'; end if;
  update mat_movimentos set estornado = true, estornado_por = v_quem, estornado_em = now(), motivo_estorno = btrim(p_motivo)
   where id = p_id and not estornado;
  if not found then raise exception 'nao_encontrado' using hint = 'Movimentação não encontrada ou já estornada.'; end if;
  perform plat_auditar(v_quem, 'materiais', 'estornar', 'movimento', p_id::text, jsonb_build_object('motivo', p_motivo));
end $$;

-- Lista movimentações com os itens. p_filtros: {tipo, farmacia_id, material_id, de, ate, incluir_estornados, limite}
create or replace function mat_movimentos_listar(p_token text, p_filtros jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_lim int := least(coalesce((p_filtros->>'limite')::int, 200), 1000);
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return coalesce((
    select jsonb_agg(x.j order by x.data desc, x.criado_em desc) from (
      select mv.data, mv.criado_em, jsonb_build_object(
        'id', mv.id, 'tipo', mv.tipo, 'farmacia_id', mv.farmacia_id, 'farmacia', f.nome, 'data', mv.data,
        'fornecedor', fo.nome, 'fornecedor_id', mv.fornecedor_id, 'responsavel', mv.responsavel, 'observacao', mv.observacao,
        'criado_por', mv.criado_por, 'criado_em', mv.criado_em, 'estornado', mv.estornado, 'estornado_por', mv.estornado_por,
        'estornado_em', mv.estornado_em, 'motivo_estorno', mv.motivo_estorno, 'substituido_por', mv.substituido_por,
        'total', (select coalesce(sum(i.quantidade * i.custo_unitario), 0) from mat_movimento_itens i where i.movimento_id = mv.id),
        'itens', (select coalesce(jsonb_agg(jsonb_build_object('material_id', i.material_id, 'material', ma.nome, 'unidade', ma.unidade,
                    'quantidade', i.quantidade, 'custo_unitario', i.custo_unitario) order by ma.nome), '[]')
                    from mat_movimento_itens i join mat_materiais ma on ma.id = i.material_id where i.movimento_id = mv.id)) j
      from mat_movimentos mv
      left join farmacias f on f.id::text = mv.farmacia_id
      left join mat_fornecedores fo on fo.id = mv.fornecedor_id
      where (p_filtros->>'tipo' is null or mv.tipo = any (string_to_array(p_filtros->>'tipo', ',')))
        and (p_filtros->>'farmacia_id' is null or mv.farmacia_id = p_filtros->>'farmacia_id')
        and (p_filtros->>'de' is null or mv.data >= (p_filtros->>'de')::date)
        and (p_filtros->>'ate' is null or mv.data <= (p_filtros->>'ate')::date)
        and (coalesce((p_filtros->>'incluir_estornados')::boolean, true) or not mv.estornado)
        and (p_filtros->>'material_id' is null or exists (select 1 from mat_movimento_itens i2
              where i2.movimento_id = mv.id and i2.material_id = (p_filtros->>'material_id')::uuid))
      order by mv.data desc, mv.criado_em desc
      limit v_lim) x), '[]'::jsonb);
end $$;

-- Histórico de preços de compra de um material (entradas e compras locais válidas)
create or replace function mat_precos_material(p_token text, p_material_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return coalesce((select jsonb_agg(jsonb_build_object('data', mv.data, 'tipo', mv.tipo, 'custo_unitario', i.custo_unitario,
                     'quantidade', i.quantidade, 'fornecedor', fo.nome, 'farmacia', f.nome) order by mv.data desc, mv.criado_em desc)
                     from mat_movimento_itens i
                     join mat_movimentos mv on mv.id = i.movimento_id and not mv.estornado and mv.tipo in ('entrada', 'compra_local')
                     left join mat_fornecedores fo on fo.id = mv.fornecedor_id
                     left join farmacias f on f.id::text = mv.farmacia_id
                    where i.material_id = p_material_id), '[]'::jsonb);
end $$;

-- Tudo que uma farmácia recebeu/comprou: por material, por mês e por categoria.
create or replace function mat_farmacia_resumo(p_token text, p_farmacia_id text, p_meses int default 12)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_ini date := (date_trunc('month', current_date) - make_interval(months => greatest(p_meses, 1) - 1))::date;
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return jsonb_build_object(
    'farmacia', (select jsonb_build_object('id', f.id::text, 'nome', f.nome) from farmacias f where f.id::text = p_farmacia_id),
    'por_mes', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(g.mes, 'YYYY-MM'), 'custo', coalesce(t.custo, 0),
                    'envios', coalesce(t.envios, 0)) order by g.mes), '[]')
                  from generate_series(v_ini, date_trunc('month', current_date)::date, interval '1 month') g(mes)
                  left join (select date_trunc('month', mv.data)::date mes, sum(i.quantidade * i.custo_unitario) custo,
                                    count(distinct mv.id) envios
                               from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                              where mv.farmacia_id = p_farmacia_id and not mv.estornado and mv.tipo in ('distribuicao', 'compra_local')
                              group by 1) t on t.mes = g.mes),
    'por_categoria', (select coalesce(jsonb_agg(jsonb_build_object('categoria', coalesce(c.nome, 'Sem categoria'),
                         'custo_mes', x.custo_mes, 'custo_mes_anterior', x.custo_ant, 'custo_periodo', x.custo_per) order by x.custo_per desc), '[]')
                       from (select ma.categoria_id,
                                    sum(i.quantidade * i.custo_unitario) filter (where mv.data >= date_trunc('month', current_date)) custo_mes,
                                    sum(i.quantidade * i.custo_unitario) filter (where mv.data >= date_trunc('month', current_date) - interval '1 month'
                                                                                    and mv.data < date_trunc('month', current_date)) custo_ant,
                                    sum(i.quantidade * i.custo_unitario) custo_per
                               from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                               join mat_materiais ma on ma.id = i.material_id
                              where mv.farmacia_id = p_farmacia_id and not mv.estornado and mv.tipo in ('distribuicao', 'compra_local')
                                and mv.data >= v_ini
                              group by ma.categoria_id) x
                       left join mat_categorias c on c.id = x.categoria_id),
    'por_material', (select coalesce(jsonb_agg(jsonb_build_object('material_id', y.material_id, 'material', ma.nome, 'unidade', ma.unidade,
                        'categoria', c.nome, 'quantidade', y.qtd, 'custo', y.custo, 'vezes', y.vezes,
                        'primeira', y.primeira, 'ultima', y.ultima) order by y.custo desc), '[]')
                      from (select i.material_id, sum(i.quantidade) qtd, sum(i.quantidade * i.custo_unitario) custo,
                                   count(distinct mv.id) vezes, min(mv.data) primeira, max(mv.data) ultima
                              from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                             where mv.farmacia_id = p_farmacia_id and not mv.estornado and mv.tipo in ('distribuicao', 'compra_local')
                               and mv.data >= v_ini
                             group by i.material_id) y
                      join mat_materiais ma on ma.id = y.material_id
                      left join mat_categorias c on c.id = ma.categoria_id)
  );
end $$;

-- Resumo geral (painel da etapa 1)
create or replace function mat_painel(p_token text, p_de date default null, p_ate date default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_de date := coalesce(p_de, date_trunc('month', current_date)::date);
  v_ate date := coalesce(p_ate, current_date);
begin
  perform plat_exigir(p_token, 'materiais', 'ver');
  return jsonb_build_object(
    'de', v_de, 'ate', v_ate,
    'compras_central', (select coalesce(sum(i.quantidade * i.custo_unitario), 0) from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                          where not mv.estornado and mv.tipo = 'entrada' and mv.data between v_de and v_ate),
    'compras_locais', (select coalesce(sum(i.quantidade * i.custo_unitario), 0) from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                         where not mv.estornado and mv.tipo = 'compra_local' and mv.data between v_de and v_ate),
    'custo_distribuido', (select coalesce(sum(i.quantidade * i.custo_unitario), 0) from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                            where not mv.estornado and mv.tipo = 'distribuicao' and mv.data between v_de and v_ate),
    'envios', (select count(*) from mat_movimentos mv where not mv.estornado and mv.tipo = 'distribuicao' and mv.data between v_de and v_ate),
    'por_farmacia', (select coalesce(jsonb_agg(jsonb_build_object('farmacia_id', x.farmacia_id, 'farmacia', f.nome, 'custo', x.custo, 'envios', x.envios)
                        order by x.custo desc), '[]')
                       from (select mv.farmacia_id, sum(i.quantidade * i.custo_unitario) custo, count(distinct mv.id) envios
                               from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                              where not mv.estornado and mv.tipo in ('distribuicao', 'compra_local') and mv.data between v_de and v_ate
                              group by mv.farmacia_id) x
                       left join farmacias f on f.id::text = x.farmacia_id),
    'mais_usados', (select coalesce(jsonb_agg(jsonb_build_object('material', ma.nome, 'unidade', ma.unidade, 'quantidade', x.qtd, 'custo', x.custo)
                       order by x.custo desc), '[]')
                      from (select i.material_id, sum(i.quantidade) qtd, sum(i.quantidade * i.custo_unitario) custo
                              from mat_movimentos mv join mat_movimento_itens i on i.movimento_id = mv.id
                             where not mv.estornado and mv.tipo in ('distribuicao', 'compra_local') and mv.data between v_de and v_ate
                             group by i.material_id order by 3 desc limit 10) x
                      join mat_materiais ma on ma.id = x.material_id),
    'estoque_baixo', (select coalesce(jsonb_agg(jsonb_build_object('material', m.nome, 'unidade', m.unidade, 'saldo', coalesce(s.saldo, 0),
                         'minimo', m.estoque_minimo) order by m.nome), '[]')
                        from mat_materiais m left join mat_saldos_central() s on s.material_id = m.id
                       where m.ativo and m.controla_estoque and m.estoque_minimo is not null and coalesce(s.saldo, 0) <= m.estoque_minimo)
  );
end $$;

-- ---------------------------------------------------------------------------------
-- 6. Quem pode chamar o quê
-- ---------------------------------------------------------------------------------
revoke all on function plat_sessao_usuario(text) from public, anon, authenticated;
revoke all on function plat_exigir(text, text, text) from public, anon, authenticated;
revoke all on function plat_auditar(text, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function mat_saldos_central() from public, anon, authenticated;

grant execute on function plat_login(text, text) to anon, authenticated;
grant execute on function plat_logout(text) to anon, authenticated;
grant execute on function plat_minhas_permissoes(text) to anon, authenticated;
grant execute on function plat_usuarios_listar(text) to anon, authenticated;
grant execute on function plat_permissao_definir(text, text, text, text) to anon, authenticated;
grant execute on function plat_auditoria_listar(text, int, text) to anon, authenticated;
grant execute on function mat_dados_base(text) to anon, authenticated;
grant execute on function mat_material_salvar(text, jsonb) to anon, authenticated;
grant execute on function mat_cadastro_simples_salvar(text, text, jsonb) to anon, authenticated;
grant execute on function mat_movimento_registrar(text, jsonb) to anon, authenticated;
grant execute on function mat_movimento_estornar(text, uuid, text) to anon, authenticated;
grant execute on function mat_movimentos_listar(text, jsonb) to anon, authenticated;
grant execute on function mat_precos_material(text, uuid) to anon, authenticated;
grant execute on function mat_farmacia_resumo(text, text, int) to anon, authenticated;
grant execute on function mat_painel(text, date, date) to anon, authenticated;

notify pgrst, 'reload schema';
