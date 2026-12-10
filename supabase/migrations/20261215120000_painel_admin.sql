-- =====================================================================
-- NOX4 CFO Digital — Painel de administração (System Admin)
-- 2026-12-15
--
-- Funções de leitura para o painel (visão geral, empresas, usuários,
-- assinaturas, checkouts, planos), ações administrativas com registro de
-- auditoria e a tabela admin_auditoria.
--
-- Todas as funções exigem System Admin (public.system_admins) e rodam com
-- SECURITY DEFINER: o front nunca lê as tabelas diretamente.
-- Nenhuma regra de cobrança, preço ou cálculo financeiro é alterada aqui.
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Auditoria das ações do System Admin
-- ---------------------------------------------------------------------
create table if not exists public.admin_auditoria (
  id bigint generated always as identity primary key,
  admin_id uuid not null,
  acao text not null,
  alvo_tipo text not null,
  alvo_id text,
  detalhes jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_auditoria_created_idx on public.admin_auditoria (created_at desc);

alter table public.admin_auditoria enable row level security;
revoke all on public.admin_auditoria from anon, authenticated;
grant all on public.admin_auditoria to service_role;

create or replace function public._exigir_system_admin()
returns void
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode acessar o painel de administração.';
  end if;
end;
$$;

revoke all on function public._exigir_system_admin() from public, anon;
grant execute on function public._exigir_system_admin() to authenticated;

create or replace function public._admin_registrar(p_acao text, p_alvo_tipo text, p_alvo_id text, p_detalhes jsonb)
returns void
language sql
volatile
security definer
set search_path to 'public'
as $$
  insert into public.admin_auditoria (admin_id, acao, alvo_tipo, alvo_id, detalhes)
  values (auth.uid(), p_acao, p_alvo_tipo, p_alvo_id, p_detalhes);
$$;

revoke all on function public._admin_registrar(text, text, text, jsonb) from public, anon, authenticated;

-- Valor mensal equivalente de uma assinatura (anual ÷ 12). Usa o valor
-- recorrente gravado na assinatura; se não houver, o preço do plano.
create or replace function public._admin_mensal_equivalente(p_sub public.subscriptions, p_plan public.plans)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(p_sub.billing_cycle, p_plan.billing_cycle) in ('yearly', 'annual', 'anual')
      then coalesce(p_sub.recurring_amount, p_plan.annual_price, p_plan.base_price * 12, 0) / 12
    else coalesce(p_sub.recurring_amount, p_plan.base_price, 0)
  end;
$$;

-- Assinatura "vigente" de cada empresa: a mais recente, priorizando as ativas.
create or replace view public._admin_assinatura_atual
with (security_invoker = true) as
select distinct on (s.organization_id)
       s.*,
       p.name as plano_nome,
       p.tier as plano_tier,
       public._admin_mensal_equivalente(s, p) as mensal_equivalente
  from public.subscriptions s
  left join public.plans p on p.id = s.plan_id
 order by s.organization_id,
          case when s.status in ('active', 'trialing', 'past_due', 'suspended') then 0 else 1 end,
          s.created_at desc;

revoke all on public._admin_assinatura_atual from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Visão geral
-- ---------------------------------------------------------------------
create or replace function public.admin_painel_resumo()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v jsonb;
  v_mes_inicio timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  perform public._exigir_system_admin();

  with atual as (
    select a.*, coalesce(o.is_test_account, false) as teste
      from public._admin_assinatura_atual a
      join public.organizations o on o.id = a.organization_id
  ),
  pagantes as (
    select * from atual where not teste and status in ('active', 'past_due', 'trialing')
  )
  select jsonb_build_object(
    'empresas_total', (select count(*) from public.organizations),
    'empresas_teste', (select count(*) from public.organizations where coalesce(is_test_account, false)),
    'empresas_novas_30d', (select count(*) from public.organizations where created_at > now() - interval '30 days'),
    'empresas_pagantes', (select count(*) from pagantes),
    'usuarios_total', (select count(*) from public.profiles),
    'usuarios_novos_30d', (select count(*) from public.profiles where created_at > now() - interval '30 days'),
    'membros_total', (select count(*) from public.organization_members),
    'convites_pendentes', (select count(*) from public.organization_invitations where status = 'pending'),
    'system_admins', (select count(*) from public.system_admins),
    'mrr', (select coalesce(sum(mensal_equivalente), 0) from pagantes where status in ('active', 'trialing')),
    'mrr_em_atraso', (select coalesce(sum(mensal_equivalente), 0) from atual where not teste and status in ('past_due', 'suspended')),
    'assinaturas_ativas', (select count(*) from atual where not teste and status in ('active', 'trialing')),
    'assinaturas_em_atraso', (select count(*) from atual where not teste and status in ('past_due', 'suspended')),
    'assinaturas_a_cancelar', (select count(*) from atual where not teste and status = 'active' and coalesce(cancel_at_period_end, false)),
    'cancelamentos_30d', (select count(*) from public.subscriptions s join public.organizations o on o.id = s.organization_id
                           where not coalesce(o.is_test_account, false) and s.status = 'cancelled'
                             and coalesce(s.cancelled_at, s.updated_at) > now() - interval '30 days'),
    'mrr_por_plano', (select coalesce(jsonb_agg(x order by x->>'plano'), '[]'::jsonb) from (
                        select jsonb_build_object('plano', coalesce(plano_tier, plano_nome, 'sem plano'),
                                                  'assinaturas', count(*),
                                                  'mrr', coalesce(sum(mensal_equivalente), 0)) x
                          from pagantes where status in ('active', 'trialing')
                         group by coalesce(plano_tier, plano_nome, 'sem plano')) t),
    'por_forma_pagamento', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
                        select coalesce(payment_option, billing_cycle, 'indefinido') k, count(*) n
                          from pagantes group by 1) t),
    'empresas_por_mes', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'novas', n) order by m), '[]'::jsonb) from (
                        select gs as m,
                               (select count(*) from public.organizations o
                                 where o.created_at >= gs and o.created_at < gs + interval '1 month') n
                          from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') gs) t),
    'checkouts_30d', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
                        select status, count(*) n from public.checkout_sessions
                         where created_at > now() - interval '30 days' group by status) t),
    'ia_custo_usd_mes', (select coalesce(sum(custo_usd), 0) from public.assistente_uso_ia where created_at >= v_mes_inicio),
    'ia_leituras_mes', (select count(distinct coalesce(request_id::text, id::text)) from public.assistente_uso_ia
                         where created_at >= v_mes_inicio and rota <> 'whatsapp-consulta'),
    'whatsapp_empresas', (select count(*) from public.organizations where coalesce(whatsapp_habilitado, false)),
    'whatsapp_numeros', (select count(*) from public.whatsapp_vinculos where revoked_at is null),
    'whatsapp_lancamentos_30d', (select count(*) from public.whatsapp_lancamentos_pendentes
                                  where status = 'confirmado' and resolved_at > now() - interval '30 days')
  ) into v;

  return v;
end;
$$;

revoke all on function public.admin_painel_resumo() from public, anon;
grant execute on function public.admin_painel_resumo() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Empresas
-- ---------------------------------------------------------------------
create or replace function public.admin_empresas_lista()
returns table (
  organization_id uuid,
  empresa text,
  documento text,
  segmento text,
  criada_em timestamptz,
  teste boolean,
  whatsapp boolean,
  limite_ia_proprio integer,
  membros integer,
  dono_nome text,
  dono_email text,
  plano text,
  status text,
  ciclo text,
  forma_pagamento text,
  mensal_equivalente numeric,
  periodo_fim timestamptz,
  atraso_desde timestamptz,
  cancela_no_fim boolean,
  link_fatura text,
  ultimo_lancamento timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select o.id,
         o.name::text,
         coalesce(nullif(o.cnpj, ''), nullif(o.document, ''))::text,
         o.segment::text,
         o.created_at,
         coalesce(o.is_test_account, false),
         coalesce(o.whatsapp_habilitado, false),
         o.ai_readings_limit,
         (select count(*)::integer from public.organization_members m where m.organization_id = o.id),
         dono.full_name::text,
         dono.email::text,
         coalesce(a.plano_tier, a.plano_nome)::text,
         a.status::text,
         a.billing_cycle::text,
         a.payment_option::text,
         a.mensal_equivalente,
         a.current_period_end,
         a.overdue_since,
         coalesce(a.cancel_at_period_end, false),
         a.last_invoice_url::text,
         greatest(
           (select max(e.created_at) from public.expenses e where e.company_id = o.id),
           (select max(r.created_at) from public.revenues r where r.company_id = o.id)
         )
    from public.organizations o
    left join public._admin_assinatura_atual a on a.organization_id = o.id
    left join lateral (
      select p.full_name, p.email
        from public.organization_members m
        join public.profiles p on p.id = m.user_id
       where m.organization_id = o.id and m.role = 'owner'
       order by m.created_at
       limit 1
    ) dono on true
   order by o.created_at desc;
end;
$$;

revoke all on function public.admin_empresas_lista() from public, anon;
grant execute on function public.admin_empresas_lista() to authenticated;

create or replace function public.admin_empresa_membros(p_organization_id uuid)
returns table (user_id uuid, nome text, email text, papel text, desde timestamptz, numeros_whatsapp integer)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select m.user_id, p.full_name::text, p.email::text, m.role::text, m.created_at,
         (select count(*)::integer from public.whatsapp_vinculos v
           where v.user_id = m.user_id and v.organization_id = m.organization_id and v.revoked_at is null)
    from public.organization_members m
    left join public.profiles p on p.id = m.user_id
   where m.organization_id = p_organization_id
   order by case m.role when 'owner' then 0 when 'finance' then 1 else 2 end, m.created_at;
end;
$$;

revoke all on function public.admin_empresa_membros(uuid) from public, anon;
grant execute on function public.admin_empresa_membros(uuid) to authenticated;

create or replace function public.admin_definir_conta_teste(p_organization_id uuid, p_teste boolean)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  update public.organizations set is_test_account = coalesce(p_teste, false) where id = p_organization_id;
  if not found then
    raise exception 'Empresa não encontrada.';
  end if;
  perform public._admin_registrar('definir_conta_teste', 'empresa', p_organization_id::text, jsonb_build_object('teste', coalesce(p_teste, false)));
end;
$$;

revoke all on function public.admin_definir_conta_teste(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_conta_teste(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Usuários
-- ---------------------------------------------------------------------
create or replace function public.admin_usuarios_lista()
returns table (user_id uuid, nome text, email text, criado_em timestamptz, system_admin boolean, empresas jsonb, numeros_whatsapp integer)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select p.id,
         p.full_name::text,
         p.email::text,
         p.created_at,
         exists (select 1 from public.system_admins sa where sa.user_id = p.id),
         coalesce((select jsonb_agg(jsonb_build_object('empresa', o.name, 'papel', m.role) order by o.name)
                     from public.organization_members m join public.organizations o on o.id = m.organization_id
                    where m.user_id = p.id), '[]'::jsonb),
         (select count(*)::integer from public.whatsapp_vinculos v where v.user_id = p.id and v.revoked_at is null)
    from public.profiles p
   order by p.created_at desc;
end;
$$;

revoke all on function public.admin_usuarios_lista() from public, anon;
grant execute on function public.admin_usuarios_lista() to authenticated;

create or replace function public.admin_definir_system_admin(p_user_id uuid, p_admin boolean)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  if coalesce(p_admin, false) then
    if not exists (select 1 from public.profiles where id = p_user_id) then
      raise exception 'Usuário não encontrado.';
    end if;
    insert into public.system_admins (user_id)
    select p_user_id where not exists (select 1 from public.system_admins where user_id = p_user_id);
  else
    if p_user_id = auth.uid() then
      raise exception 'Você não pode remover o seu próprio acesso de System Admin.';
    end if;
    delete from public.system_admins where user_id = p_user_id;
  end if;
  perform public._admin_registrar('definir_system_admin', 'usuario', p_user_id::text, jsonb_build_object('admin', coalesce(p_admin, false)));
end;
$$;

revoke all on function public.admin_definir_system_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_system_admin(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Assinaturas e checkouts
-- ---------------------------------------------------------------------
create or replace function public.admin_assinaturas_lista()
returns table (
  subscription_id uuid, organization_id uuid, empresa text, teste boolean, plano text, status text, ciclo text,
  forma_pagamento text, renovacao text, valor_recorrente numeric, mensal_equivalente numeric,
  inicio_periodo timestamptz, fim_periodo timestamptz, atraso_desde timestamptz, cancela_no_fim boolean,
  cancelada_em timestamptz, link_fatura text, contrato_versao text, contrato_aceito_em timestamptz,
  promo text, criada_em timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select s.id, s.organization_id, o.name::text, coalesce(o.is_test_account, false),
         coalesce(p.tier, p.name)::text, s.status::text, s.billing_cycle::text, s.payment_option::text,
         s.renewal_mode::text, s.recurring_amount, public._admin_mensal_equivalente(s, p),
         s.current_period_start, s.current_period_end, s.overdue_since, coalesce(s.cancel_at_period_end, false),
         s.cancelled_at, s.last_invoice_url::text, s.contract_version::text, s.contract_accepted_at,
         s.promo_label::text, s.created_at
    from public.subscriptions s
    left join public.organizations o on o.id = s.organization_id
    left join public.plans p on p.id = s.plan_id
   order by s.created_at desc;
end;
$$;

revoke all on function public.admin_assinaturas_lista() from public, anon;
grant execute on function public.admin_assinaturas_lista() to authenticated;

create or replace function public.admin_checkouts_lista(p_dias integer default 90)
returns table (
  checkout_id uuid, criado_em timestamptz, empresa text, email text, plano text, ciclo text, forma_pagamento text,
  valor numeric, status text, tipo text, promo text, link_fatura text, empresa_criada text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select c.id, c.created_at, c.company_name::text, c.billing_email::text, coalesce(p.tier, p.name)::text,
         c.billing_cycle::text, c.payment_option::text, c.amount, c.status::text, c.kind::text,
         c.promo_label::text, c.invoice_url::text, o.name::text
    from public.checkout_sessions c
    left join public.plans p on p.id = c.plan_id
    left join public.organizations o on o.id = c.organization_id
   where c.created_at > now() - make_interval(days => greatest(coalesce(p_dias, 90), 1))
   order by c.created_at desc;
end;
$$;

revoke all on function public.admin_checkouts_lista(integer) from public, anon;
grant execute on function public.admin_checkouts_lista(integer) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Planos (consulta + ativar/desativar; preços não são editados aqui)
-- ---------------------------------------------------------------------
create or replace function public.admin_planos_lista()
returns table (
  plan_id uuid, nome text, tier text, ciclo text, ativo boolean, preco_mensal numeric, preco_anual_pix numeric,
  preco_anual_cartao numeric, parcelas_cartao integer, usuarios_ilimitados boolean, usuarios_inclusos integer,
  max_empresas integer, leituras_ia integer, promo text, promo_preco numeric, promo_fim timestamptz,
  assinaturas_ativas integer
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select p.id, p.name::text, p.tier::text, p.billing_cycle::text, coalesce(p.active, false), p.base_price,
         p.annual_price, p.annual_card_price, p.annual_card_installments, coalesce(p.unlimited_users, false),
         p.included_users, p.max_organizations, p.ai_monthly_readings, p.promo_label::text, p.promo_price,
         p.promo_ends_at,
         (select count(*)::integer from public.subscriptions s where s.plan_id = p.id and s.status in ('active', 'trialing', 'past_due'))
    from public.plans p
   order by coalesce(p.tier_order, 99), p.billing_cycle, p.name;
end;
$$;

revoke all on function public.admin_planos_lista() from public, anon;
grant execute on function public.admin_planos_lista() to authenticated;

create or replace function public.admin_definir_plano_ativo(p_plan_id uuid, p_ativo boolean)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  update public.plans set active = coalesce(p_ativo, false) where id = p_plan_id;
  if not found then
    raise exception 'Plano não encontrado.';
  end if;
  perform public._admin_registrar('definir_plano_ativo', 'plano', p_plan_id::text, jsonb_build_object('ativo', coalesce(p_ativo, false)));
end;
$$;

revoke all on function public.admin_definir_plano_ativo(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_plano_ativo(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Auditoria
-- ---------------------------------------------------------------------
create or replace function public.admin_auditoria_lista(p_limite integer default 200)
returns table (quando timestamptz, admin_nome text, acao text, alvo_tipo text, alvo text, detalhes jsonb)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public._exigir_system_admin();
  return query
  select a.created_at,
         coalesce(p.full_name, p.email, a.admin_id::text)::text,
         a.acao, a.alvo_tipo,
         coalesce(
           case a.alvo_tipo
             when 'empresa' then (select o.name from public.organizations o where o.id::text = a.alvo_id)
             when 'plano' then (select coalesce(pl.tier, pl.name) || ' (' || pl.billing_cycle || ')' from public.plans pl where pl.id::text = a.alvo_id)
             when 'usuario' then (select coalesce(pu.full_name, pu.email) from public.profiles pu where pu.id::text = a.alvo_id)
           end,
           a.alvo_id)::text,
         a.detalhes
    from public.admin_auditoria a
    left join public.profiles p on p.id = a.admin_id
   order by a.created_at desc
   limit least(greatest(coalesce(p_limite, 200), 1), 1000);
end;
$$;

revoke all on function public.admin_auditoria_lista(integer) from public, anon;
grant execute on function public.admin_auditoria_lista(integer) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Ações já existentes passam a registrar auditoria
--    (mesmas funções de 20261208120000 e 20261214120000, com o registro no fim)
-- ---------------------------------------------------------------------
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
  perform public._admin_registrar('definir_limite_ia', 'empresa', p_organization_id::text, jsonb_build_object('limite', p_limite));
end;
$$;

revoke all on function public.admin_definir_limite_ia(uuid, integer) from public, anon;
grant execute on function public.admin_definir_limite_ia(uuid, integer) to authenticated;

create or replace function public.admin_definir_whatsapp(p_organization_id uuid, p_habilitado boolean)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode liberar o WhatsApp.';
  end if;
  update public.organizations set whatsapp_habilitado = coalesce(p_habilitado, false) where id = p_organization_id;
  if not found then
    raise exception 'Empresa não encontrada.';
  end if;
  -- Ao bloquear, os códigos ainda não usados deixam de valer. Os vínculos ficam
  -- guardados, mas o servidor não responde enquanto a empresa estiver bloqueada.
  if not coalesce(p_habilitado, false) then
    update public.whatsapp_codigos_vinculo set expires_at = now()
     where organization_id = p_organization_id and used_at is null and expires_at > now();
  end if;
  perform public._admin_registrar('definir_whatsapp', 'empresa', p_organization_id::text, jsonb_build_object('habilitado', coalesce(p_habilitado, false)));
end;
$$;

revoke all on function public.admin_definir_whatsapp(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_whatsapp(uuid, boolean) to authenticated;
