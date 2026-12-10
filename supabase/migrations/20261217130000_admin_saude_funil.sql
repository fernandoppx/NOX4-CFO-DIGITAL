-- =====================================================================
-- NOX4 CFO Digital — Admin: saúde dos clientes, custo de IA em R$ e funil
-- 2026-12-17
--
-- Só leitura (mais a cotação do dólar, que o admin informa). Exige System Admin
-- com o segundo fator (public._exigir_system_admin).
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

-- Configurações do painel (hoje só a cotação usada para converter o custo da IA).
create table if not exists public.admin_config (
  chave text primary key,
  valor jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.admin_config enable row level security;
revoke all on public.admin_config from anon, authenticated;
grant all on public.admin_config to service_role;

create or replace function public.admin_definir_cotacao_usd(p_cotacao numeric)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  if p_cotacao is null or p_cotacao <= 0 or p_cotacao > 50 then
    raise exception 'Cotação inválida.';
  end if;
  insert into public.admin_config (chave, valor, updated_at, updated_by)
  values ('cotacao_usd_brl', to_jsonb(p_cotacao), now(), auth.uid())
  on conflict (chave) do update set valor = excluded.valor, updated_at = now(), updated_by = auth.uid();
  perform public._admin_registrar('definir_cotacao_usd', 'config', 'cotacao_usd_brl', jsonb_build_object('cotacao', p_cotacao));
end;
$$;
revoke all on function public.admin_definir_cotacao_usd(numeric) from public, anon;
grant execute on function public.admin_definir_cotacao_usd(numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Saúde de cada empresa: receita, custo de IA no mês, atividade.
-- ---------------------------------------------------------------------
create or replace function public.admin_clientes_saude()
returns table (
  organization_id uuid,
  empresa text,
  teste boolean,
  plano text,
  status text,
  mensal_equivalente numeric,
  ia_custo_usd_mes numeric,
  ia_leituras_mes integer,
  cotacao_usd_brl numeric,
  ultimo_acesso timestamptz,
  lancamentos_30d integer,
  whatsapp_lancamentos_30d integer,
  numeros_whatsapp integer,
  membros integer,
  criada_em timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public', 'auth'
as $$
declare
  v_mes_inicio timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_cotacao numeric := (select (valor #>> '{}')::numeric from public.admin_config where chave = 'cotacao_usd_brl');
begin
  perform public._exigir_system_admin();
  return query
  select o.id,
         o.name::text,
         coalesce(o.is_test_account, false),
         coalesce(a.plano_tier, a.plano_nome)::text,
         a.status::text,
         a.mensal_equivalente,
         coalesce((select sum(u.custo_usd) from public.assistente_uso_ia u
                    where u.organization_id = o.id and u.created_at >= v_mes_inicio), 0)::numeric,
         (select count(distinct coalesce(u.request_id::text, u.id::text))::integer from public.assistente_uso_ia u
           where u.organization_id = o.id and u.created_at >= v_mes_inicio and u.rota <> 'whatsapp-consulta'),
         v_cotacao,
         (select max(au.last_sign_in_at) from public.organization_members m
            join auth.users au on au.id = m.user_id where m.organization_id = o.id),
         ((select count(*) from public.expenses e where e.company_id = o.id and e.created_at > now() - interval '30 days')
          + (select count(*) from public.revenues r where r.company_id = o.id and r.created_at > now() - interval '30 days'))::integer,
         (select count(*)::integer from public.whatsapp_lancamentos_pendentes w
           where w.organization_id = o.id and w.status = 'confirmado' and w.resolved_at > now() - interval '30 days'),
         (select count(*)::integer from public.whatsapp_vinculos v where v.organization_id = o.id and v.revoked_at is null),
         (select count(*)::integer from public.organization_members m where m.organization_id = o.id),
         o.created_at
    from public.organizations o
    left join public._admin_assinatura_atual a on a.organization_id = o.id
   order by o.created_at desc;
end;
$$;
revoke all on function public.admin_clientes_saude() from public, anon;
grant execute on function public.admin_clientes_saude() to authenticated;

-- ---------------------------------------------------------------------
-- Funil: quem se cadastrou e não comprou.
--   cadastro_sem_empresa : criou login e não criou/entrou em empresa
--   empresa_sem_assinatura: tem empresa (não teste) e nunca teve assinatura paga
--   checkout_nao_pago    : abriu o checkout e não pagou (últimos p_dias)
-- ---------------------------------------------------------------------
create or replace function public.admin_funil(p_dias integer default 90)
returns table (etapa text, quando timestamptz, nome text, email text, empresa text, detalhe text)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_desde timestamptz := now() - make_interval(days => greatest(coalesce(p_dias, 90), 1));
begin
  perform public._exigir_system_admin();
  return query
  select 'cadastro_sem_empresa'::text, p.created_at, p.full_name::text, p.email::text, null::text, null::text
    from public.profiles p
   where p.created_at > v_desde
     and not exists (select 1 from public.organization_members m where m.user_id = p.id)
     and not exists (select 1 from public.system_admins s where s.user_id = p.id)
  union all
  select 'empresa_sem_assinatura'::text, o.created_at, dono.full_name::text, dono.email::text, o.name::text, null::text
    from public.organizations o
    left join lateral (
      select pr.full_name, pr.email from public.organization_members m
        join public.profiles pr on pr.id = m.user_id
       where m.organization_id = o.id and m.role = 'owner' order by m.created_at limit 1
    ) dono on true
   where o.created_at > v_desde
     and not coalesce(o.is_test_account, false)
     and not exists (select 1 from public.subscriptions s where s.organization_id = o.id
                      and s.status in ('active', 'trialing', 'past_due', 'suspended', 'cancelled'))
  union all
  select 'checkout_nao_pago'::text, c.created_at, null::text, c.billing_email::text, c.company_name::text,
         concat_ws(' · ', coalesce(pl.tier, pl.name), c.billing_cycle, c.status)::text
    from public.checkout_sessions c
    left join public.plans pl on pl.id = c.plan_id
   where c.created_at > v_desde
     and coalesce(c.status, '') not in ('paid', 'provisioned')
  order by 2 desc;
end;
$$;
revoke all on function public.admin_funil(integer) from public, anon;
grant execute on function public.admin_funil(integer) to authenticated;
