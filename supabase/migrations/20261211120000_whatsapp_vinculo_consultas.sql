-- =====================================================================
-- NOX4 CFO Digital — WhatsApp, etapa 2A
-- 2026-12-11
--
-- Vinculação segura número de WhatsApp ↔ usuário ↔ empresa e contexto curto
-- de conversa para as consultas somente leitura.
--
-- Fluxo de vinculação:
--   1. No app (Configurações → WhatsApp), o usuário gera um código de 6 dígitos
--      para a empresa ativa (whatsapp_gerar_codigo_vinculo). Vale 10 minutos e
--      só uma vez. O banco guarda apenas o hash do código.
--   2. Do celular, o usuário envia "vincular 123456" ao número do NOX4.
--   3. A Vercel Function confere o código (whatsapp_consumir_codigo, só com a
--      chave de serviço) e cria o vínculo daquele número com o usuário e a empresa.
--
-- Tabelas novas sem políticas de RLS para o front: só a chave de serviço lê e
-- grava; o app usa as funções abaixo, que conferem auth.uid().
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. Vínculos ativos e históricos
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_vinculos (
  id uuid primary key default gen_random_uuid(),
  numero text not null check (numero ~ '^[0-9]{10,15}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_message_at timestamptz
);

comment on table public.whatsapp_vinculos is
  'Vínculo número de WhatsApp (só dígitos, formato canônico com 9º dígito) ↔ usuário ↔ empresa. Um número tem no máximo um vínculo ativo.';

create unique index if not exists whatsapp_vinculos_numero_ativo_uidx
  on public.whatsapp_vinculos (numero) where revoked_at is null;
create index if not exists whatsapp_vinculos_user_org_idx
  on public.whatsapp_vinculos (user_id, organization_id);

-- ---------------------------------------------------------------------
-- 2. Códigos de vinculação (só o hash SHA-256 do código)
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_codigos_vinculo (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create index if not exists whatsapp_codigos_hash_idx on public.whatsapp_codigos_vinculo (code_hash);
create index if not exists whatsapp_codigos_user_idx on public.whatsapp_codigos_vinculo (user_id, created_at);

-- ---------------------------------------------------------------------
-- 3. Tentativas de código inválido (limite contra força bruta)
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_tentativas_vinculo (
  id bigint generated always as identity primary key,
  numero_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists whatsapp_tentativas_idx on public.whatsapp_tentativas_vinculo (numero_hash, created_at);

-- ---------------------------------------------------------------------
-- 4. Contexto curto de conversa (apaga sozinho após 24 h pela aplicação)
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_contexto (
  id bigint generated always as identity primary key,
  vinculo_id uuid not null references public.whatsapp_vinculos(id) on delete cascade,
  papel text not null check (papel in ('user', 'assistant')),
  conteudo text not null,
  created_at timestamptz not null default now()
);

comment on table public.whatsapp_contexto is
  'Últimas mensagens da conversa (para entender "e no mês passado?"). As respostas do NOX4 são guardadas só como o nome da consulta, sem valores. Mantém no máximo 24 h.';

create index if not exists whatsapp_contexto_vinculo_idx on public.whatsapp_contexto (vinculo_id, created_at desc);

-- RLS ligado e sem políticas: anon e authenticated não acessam as tabelas.
alter table public.whatsapp_vinculos enable row level security;
alter table public.whatsapp_codigos_vinculo enable row level security;
alter table public.whatsapp_tentativas_vinculo enable row level security;
alter table public.whatsapp_contexto enable row level security;

revoke all on public.whatsapp_vinculos, public.whatsapp_codigos_vinculo,
              public.whatsapp_tentativas_vinculo, public.whatsapp_contexto
  from anon, authenticated;
grant all on public.whatsapp_vinculos, public.whatsapp_codigos_vinculo,
             public.whatsapp_tentativas_vinculo, public.whatsapp_contexto
  to service_role;

-- ---------------------------------------------------------------------
-- 5. App: gerar código de vinculação para a empresa ativa
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_gerar_codigo_vinculo(p_organization_id uuid)
returns table (codigo text, expira_em timestamptz)
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_codigo text;
  v_hash text;
  v_tentativa integer := 0;
  v_expira timestamptz := now() + interval '10 minutes';
begin
  if v_uid is null then
    raise exception 'Sessão expirada. Entre novamente.';
  end if;
  if not exists (
    select 1 from public.organization_members
     where organization_id = p_organization_id and user_id = v_uid
  ) then
    raise exception 'Você não pertence a esta empresa.';
  end if;
  if (select count(*) from public.whatsapp_codigos_vinculo
       where user_id = v_uid and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Muitos códigos gerados na última hora. Tente de novo mais tarde.';
  end if;

  -- Um código válido por usuário e empresa: o anterior expira na hora
  -- (a linha fica para o limite de códigos por hora).
  update public.whatsapp_codigos_vinculo
     set expires_at = now()
   where user_id = v_uid and organization_id = p_organization_id
     and used_at is null and expires_at > now();

  loop
    v_tentativa := v_tentativa + 1;
    v_codigo := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    v_hash := encode(extensions.digest(v_codigo, 'sha256'), 'hex');
    exit when not exists (
      select 1 from public.whatsapp_codigos_vinculo
       where code_hash = v_hash and used_at is null and expires_at > now()
    );
    if v_tentativa > 20 then
      raise exception 'Não foi possível gerar o código. Tente de novo.';
    end if;
  end loop;

  insert into public.whatsapp_codigos_vinculo (code_hash, user_id, organization_id, expires_at)
  values (v_hash, v_uid, p_organization_id, v_expira);

  return query select v_codigo, v_expira;
end;
$$;

revoke all on function public.whatsapp_gerar_codigo_vinculo(uuid) from public, anon;
grant execute on function public.whatsapp_gerar_codigo_vinculo(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. App: meus números vinculados nesta empresa (número mascarado)
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_meus_vinculos(p_organization_id uuid)
returns table (id uuid, numero_mascarado text, created_at timestamptz, last_message_at timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  select v.id,
         '+' || left(v.numero, 4) || ' •••••-' || right(v.numero, 4),
         v.created_at,
         v.last_message_at
    from public.whatsapp_vinculos v
   where v.user_id = auth.uid()
     and v.organization_id = p_organization_id
     and v.revoked_at is null
   order by v.created_at desc;
$$;

revoke all on function public.whatsapp_meus_vinculos(uuid) from public, anon;
grant execute on function public.whatsapp_meus_vinculos(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. App: desvincular um número meu
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_desvincular(p_vinculo_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'Sessão expirada. Entre novamente.';
  end if;
  update public.whatsapp_vinculos
     set revoked_at = now()
   where id = p_vinculo_id and user_id = auth.uid() and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    delete from public.whatsapp_contexto where vinculo_id = p_vinculo_id;
  end if;
  return v_n > 0;
end;
$$;

revoke all on function public.whatsapp_desvincular(uuid) from public, anon;
grant execute on function public.whatsapp_desvincular(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Servidor (chave de serviço): consumir o código e criar o vínculo
--    Atômico: trava o código, marca como usado e troca o vínculo do número.
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_consumir_codigo(p_code_hash text, p_numero text)
returns table (vinculo_id uuid, organization_id uuid, user_id uuid)
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_code public.whatsapp_codigos_vinculo%rowtype;
  v_id uuid;
begin
  if p_numero !~ '^[0-9]{10,15}$' then
    return;
  end if;

  select * into v_code
    from public.whatsapp_codigos_vinculo c
   where c.code_hash = p_code_hash and c.used_at is null and c.expires_at > now()
   order by c.created_at desc
   limit 1
   for update;
  if not found then
    return;
  end if;

  -- O usuário ainda precisa pertencer à empresa no momento da vinculação.
  if not exists (
    select 1 from public.organization_members m
     where m.organization_id = v_code.organization_id and m.user_id = v_code.user_id
  ) then
    update public.whatsapp_codigos_vinculo set used_at = now() where id = v_code.id;
    return;
  end if;

  update public.whatsapp_codigos_vinculo set used_at = now() where id = v_code.id;
  update public.whatsapp_vinculos set revoked_at = now()
   where numero = p_numero and revoked_at is null;
  insert into public.whatsapp_vinculos (numero, user_id, organization_id)
  values (p_numero, v_code.user_id, v_code.organization_id)
  returning id into v_id;

  return query select v_id, v_code.organization_id, v_code.user_id;
end;
$$;

revoke all on function public.whatsapp_consumir_codigo(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_consumir_codigo(text, text) to service_role;

-- ---------------------------------------------------------------------
-- 9. Servidor (chave de serviço): situação de acesso da empresa para o
--    usuário vinculado. Reusa public.situacao_acesso sem duplicar a regra:
--    roda com a identidade do usuário (auth.uid()) só dentro desta transação.
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_situacao_acesso(p_organization_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  return public.situacao_acesso(p_organization_id);
end;
$$;

revoke all on function public.whatsapp_situacao_acesso(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_situacao_acesso(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------
-- 10. Franquia de leituras: perguntas de texto pelo WhatsApp não contam.
--     O custo continua registrado em assistente_uso_ia (rota 'whatsapp-consulta')
--     e aparece no painel de consumo do System Admin. Comprovantes enviados
--     pelo WhatsApp (próxima etapa) contam como leitura, igual ao app.
--     Mesma função de 20261208120000, só com o filtro da rota.
-- ---------------------------------------------------------------------
create or replace function public.assistente_franquia_ia(p_organization_id uuid)
returns table (limite integer, usadas integer, plano text, inicio_mes timestamptz, proximo_mes timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limite integer;
  v_plano text;
  v_ancora timestamptz;
  v_found boolean := false;
  v_override integer;
  v_org_criada timestamptz;
  v_is_teste boolean := false;
  v_inicio timestamptz;
  v_proximo timestamptz;
begin
  select o.ai_readings_limit, o.created_at, coalesce(o.is_test_account, false)
    into v_override, v_org_criada, v_is_teste
    from public.organizations o
   where o.id = p_organization_id;

  select p.ai_monthly_readings, p.tier, s.created_at, true
    into v_limite, v_plano, v_ancora, v_found
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id
   where s.organization_id = p_organization_id
     and s.status in ('active', 'trialing', 'past_due')
   order by p.tier_order desc nulls last, s.created_at desc
   limit 1;

  if not coalesce(v_found, false) then
    select p.ai_monthly_readings, p.tier, s.created_at, true
      into v_limite, v_plano, v_ancora, v_found
      from public.organization_members m
      join public.organization_members m2 on m2.user_id = m.user_id and m2.role = 'owner'
      join public.subscriptions s on s.organization_id = m2.organization_id
      join public.plans p on p.id = s.plan_id
     where m.organization_id = p_organization_id
       and m.role = 'owner'
       and s.status in ('active', 'trialing', 'past_due')
     order by p.tier_order desc nulls last, s.created_at desc
     limit 1;
  end if;

  if not coalesce(v_found, false) then
    v_ancora := v_org_criada;
    if v_is_teste then
      v_limite := 150; v_plano := 'teste';
    elsif exists (
      select 1 from public.organization_members m
        join public.system_admins sa on sa.user_id = m.user_id
       where m.organization_id = p_organization_id and m.role = 'owner'
    ) then
      v_limite := null; v_plano := 'interno';
    else
      v_limite := 150; v_plano := 'essencial';
    end if;
  end if;

  if v_override is not null then
    v_limite := v_override;
  end if;

  select c.inicio, c.proximo into v_inicio, v_proximo from public.ia_ciclo(v_ancora) c;

  return query
  select v_limite,
         (select count(distinct coalesce(u.request_id, u.id))::integer
            from public.assistente_uso_ia u
           where u.organization_id = p_organization_id
             and u.created_at >= v_inicio
             -- Perguntas de texto pelo WhatsApp não contam como leitura (etapa 2A).
             and u.rota <> 'whatsapp-consulta'),
         v_plano,
         v_inicio,
         v_proximo;
end;
$$;

revoke all on function public.assistente_franquia_ia(uuid) from public, anon, authenticated;
grant execute on function public.assistente_franquia_ia(uuid) to service_role;
