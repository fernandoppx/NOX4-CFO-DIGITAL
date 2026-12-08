-- =====================================================================
-- NOX4 CFO Digital — Franquia de IA: ciclo pelo dia da assinatura,
-- limite próprio por empresa e painel do administrador
-- 2026-12-08
--
-- O que muda:
--   1. O saldo de leituras renova no dia em que a empresa assinou o plano
--      (empresa de teste: dia em que foi cadastrada), e não mais no dia 1.
--      Em meses sem esse dia (ex.: 31), renova no último dia do mês.
--   2. Empresa de teste passa a ter 150 leituras por ciclo (antes 400).
--   3. O System Admin pode definir um limite próprio para qualquer empresa,
--      sem mexer no código (coluna organizations.ai_readings_limit).
--   4. Funções só para o System Admin: leituras e custo estimado de IA por
--      empresa (ciclo atual e por mês).
--
-- A Edge Function "assistant" não precisa mudar por causa deste arquivo:
-- assistente_franquia_ia continua devolvendo as mesmas colunas.
-- Rode no Supabase: SQL Editor > New query > colar > Run.
-- =====================================================================

-- 0. Marca de empresa de teste (já criada pela migração 20261124090000_acesso_teste;
--    repetida aqui porque as funções abaixo dependem dela)
alter table public.organizations add column if not exists is_test_account boolean not null default false;

-- 1. Limite próprio por empresa (nulo = segue o plano)
alter table public.organizations add column if not exists ai_readings_limit integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'organizations_ai_readings_limit_check'
  ) then
    alter table public.organizations
      add constraint organizations_ai_readings_limit_check
      check (ai_readings_limit is null or ai_readings_limit >= 0);
  end if;
end $$;

comment on column public.organizations.ai_readings_limit is
  'Limite de leituras com IA por ciclo definido pelo System Admin. Nulo = franquia do plano.';

-- 2. Ciclo mensal ancorado num dia (horário de Brasília)
create or replace function public.ia_ciclo(p_ancora timestamptz, p_agora timestamptz default now())
returns table (inicio timestamptz, proximo timestamptz)
language plpgsql
stable
set search_path = public
as $$
declare
  v_dia integer := coalesce(extract(day from (p_ancora at time zone 'America/Sao_Paulo'))::integer, 1);
  v_hoje date := (p_agora at time zone 'America/Sao_Paulo')::date;
  v_mes date := date_trunc('month', v_hoje)::date;
  v_ini date;
  v_prox_mes date;
  v_prox date;
begin
  v_ini := v_mes + (least(v_dia, extract(day from (v_mes + interval '1 month' - interval '1 day'))::integer) - 1);
  if v_ini > v_hoje then
    v_mes := (v_mes - interval '1 month')::date;
    v_ini := v_mes + (least(v_dia, extract(day from (v_mes + interval '1 month' - interval '1 day'))::integer) - 1);
  end if;
  v_prox_mes := (v_mes + interval '1 month')::date;
  v_prox := v_prox_mes + (least(v_dia, extract(day from (v_prox_mes + interval '1 month' - interval '1 day'))::integer) - 1);

  return query select (v_ini::timestamp at time zone 'America/Sao_Paulo'),
                      (v_prox::timestamp at time zone 'America/Sao_Paulo');
end;
$$;

revoke all on function public.ia_ciclo(timestamptz, timestamptz) from public, anon;
grant execute on function public.ia_ciclo(timestamptz, timestamptz) to authenticated, service_role;

-- 3. Franquia da empresa (mesmas colunas de antes)
-- Ordem para achar o limite:
--   0) limite próprio definido pelo System Admin (organizations.ai_readings_limit);
--   1) assinatura ativa da própria empresa;
--   2) assinatura ativa de outra empresa do mesmo Proprietário (empresas extras do plano Grupo);
--   3) empresa de teste: 150 leituras;
--   4) empresa de um System Admin sem assinatura: sem limite;
--   5) qualquer outro caso: franquia do Essencial (150).
-- O ciclo começa no dia da assinatura usada no passo 1 ou 2; nos demais casos,
-- no dia em que a empresa foi cadastrada.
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
             and u.created_at >= v_inicio),
         v_plano,
         v_inicio,
         v_proximo;
end;
$$;

revoke all on function public.assistente_franquia_ia(uuid) from public, anon, authenticated;
grant execute on function public.assistente_franquia_ia(uuid) to service_role;

-- 4. System Admin: definir ou remover o limite próprio de uma empresa
create or replace function public.admin_definir_limite_ia(p_organization_id uuid, p_limite integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode alterar o limite de leituras.';
  end if;
  if p_limite is not null and p_limite < 0 then
    raise exception 'O limite não pode ser negativo.';
  end if;
  update public.organizations set ai_readings_limit = p_limite where id = p_organization_id;
  if not found then
    raise exception 'Empresa não encontrada.';
  end if;
end;
$$;

revoke all on function public.admin_definir_limite_ia(uuid, integer) from public, anon;
grant execute on function public.admin_definir_limite_ia(uuid, integer) to authenticated;

-- 5. System Admin: franquia do ciclo atual de cada empresa
create or replace function public.admin_ia_franquias()
returns table (
  organization_id uuid,
  empresa text,
  teste boolean,
  limite_proprio integer,
  limite integer,
  usadas integer,
  plano text,
  inicio_ciclo timestamptz,
  proximo_ciclo timestamptz,
  custo_usd_ciclo numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode ver o consumo de IA.';
  end if;

  return query
  select o.id,
         o.name::text,
         coalesce(o.is_test_account, false),
         o.ai_readings_limit,
         f.limite,
         f.usadas,
         f.plano,
         f.inicio_mes,
         f.proximo_mes,
         coalesce((select sum(u.custo_usd) from public.assistente_uso_ia u
                    where u.organization_id = o.id and u.created_at >= f.inicio_mes), 0)
    from public.organizations o
    cross join lateral public.assistente_franquia_ia(o.id) f
   order by o.name;
end;
$$;

revoke all on function public.admin_ia_franquias() from public, anon;
grant execute on function public.admin_ia_franquias() to authenticated;

-- 6. System Admin: leituras e custo estimado por empresa e por mês (mês civil)
create or replace function public.admin_ia_uso_mensal(p_meses integer default 6)
returns table (
  organization_id uuid,
  empresa text,
  mes text,
  leituras integer,
  chamadas integer,
  chamadas_reserva integer,
  custo_usd numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_desde timestamptz :=
    (date_trunc('month', now() at time zone 'America/Sao_Paulo')
      - make_interval(months => greatest(coalesce(p_meses, 6), 1) - 1)) at time zone 'America/Sao_Paulo';
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode ver o consumo de IA.';
  end if;

  return query
  select u.organization_id,
         coalesce(o.name, '(empresa removida)')::text,
         to_char(u.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM'),
         count(distinct coalesce(u.request_id, u.id))::integer,
         count(*)::integer,
         -- Chamadas fora do modelo principal (Sonnet de reserva ou Gemini).
         count(*) filter (where u.provedor = 'gemini' or u.modelo not ilike '%haiku%')::integer,
         coalesce(sum(u.custo_usd), 0)
    from public.assistente_uso_ia u
    left join public.organizations o on o.id = u.organization_id
   where u.created_at >= v_desde
   group by 1, 2, 3
   order by 3 desc, 7 desc;
end;
$$;

revoke all on function public.admin_ia_uso_mensal(integer) from public, anon;
grant execute on function public.admin_ia_uso_mensal(integer) to authenticated;
