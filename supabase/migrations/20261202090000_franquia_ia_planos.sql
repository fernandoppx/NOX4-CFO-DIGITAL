-- Franquia mensal de leituras com IA do Assistente de Lançamentos, por plano.
-- Essencial 150, Profissional 400, Grupo 1.000 leituras por empresa por mês
-- (mês civil, horário de Brasília). Uma leitura = um pedido ao Assistente
-- (texto, comprovante ou extrato), mesmo que use mais de uma chamada de IA.
-- Ao atingir a franquia, a Edge Function bloqueia novas leituras até o dia 1.

alter table public.plans add column if not exists ai_monthly_readings integer;

update public.plans set ai_monthly_readings = 150 where tier = 'essencial';
update public.plans set ai_monthly_readings = 400 where tier = 'profissional';
update public.plans set ai_monthly_readings = 1000 where tier = 'grupo';

-- Identifica as chamadas de IA de um mesmo pedido.
alter table public.assistente_uso_ia add column if not exists request_id uuid;

-- Franquia da empresa e quanto já foi usado no mês.
--   limite nulo = sem limite (empresa interna de um System Admin).
-- Ordem para achar o plano:
--   1) assinatura ativa da própria empresa;
--   2) assinatura ativa de outra empresa do mesmo Proprietário (empresas extras do plano Grupo);
--   3) empresa de teste: franquia do Profissional;
--   4) empresa de um System Admin sem assinatura: sem limite;
--   5) qualquer outro caso: franquia do Essencial.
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
  v_found boolean := false;
  v_inicio timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_proximo timestamptz := (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo';
begin
  select p.ai_monthly_readings, p.tier, true into v_limite, v_plano, v_found
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id
   where s.organization_id = p_organization_id
     and s.status in ('active', 'trialing', 'past_due')
   order by p.tier_order desc nulls last
   limit 1;

  if not coalesce(v_found, false) then
    select p.ai_monthly_readings, p.tier, true into v_limite, v_plano, v_found
      from public.organization_members m
      join public.organization_members m2 on m2.user_id = m.user_id and m2.role = 'owner'
      join public.subscriptions s on s.organization_id = m2.organization_id
      join public.plans p on p.id = s.plan_id
     where m.organization_id = p_organization_id
       and m.role = 'owner'
       and s.status in ('active', 'trialing', 'past_due')
     order by p.tier_order desc nulls last
     limit 1;
  end if;

  if not coalesce(v_found, false) then
    if exists (select 1 from public.organizations o where o.id = p_organization_id and o.is_test_account) then
      v_limite := 400; v_plano := 'teste';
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
