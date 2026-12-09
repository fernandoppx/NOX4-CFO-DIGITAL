-- =====================================================================
-- NOX4 CFO Digital — Etapa 2: planos, cobrança e bloqueio por atraso
-- 2026-12-09
--
-- O que muda:
--   1. Preços novos, a preço cheio e sem promoção:
--        Essencial    R$ 97/mês  · anual R$ 970 no Pix  · anual 12x de R$ 88,92 no cartão (R$ 1.067)
--        Profissional R$ 197/mês · anual R$ 1.970 no Pix · anual 12x de R$ 180,58 no cartão (R$ 2.167)
--        Grupo        R$ 397/mês · anual R$ 3.970 no Pix · anual 12x de R$ 363,92 no cartão (R$ 4.367)
--   2. Usuários ilimitados em todos os planos (sem cobrança de usuário adicional).
--   3. Formas de pagamento: mensal só no cartão (recorrente), anual no Pix (renova sozinho
--      todo ano) ou anual no cartão em 12x (renovação manual, com aviso 30 dias antes).
--   4. O ciclo começa no dia da contratação (acabou o dia fixo de renovação e a cobrança proporcional).
--   5. Atraso: aviso imediato e bloqueio do acesso depois de 7 dias sem pagamento.
--      Empresas de teste e empresas de System Admin nunca são bloqueadas.
--
-- Depende das Edge Functions asaas-start-checkout e asaas-webhook desta mesma etapa.
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colunas novas
-- ---------------------------------------------------------------------
alter table public.plans add column if not exists annual_card_price numeric(10,2);
alter table public.plans add column if not exists annual_card_installments integer;
alter table public.plans add column if not exists unlimited_users boolean not null default false;

-- Forma de pagamento escolhida no checkout:
--   card_monthly = mensal no cartão (assinatura recorrente no Asaas)
--   pix_yearly   = anual no Pix (assinatura anual no Asaas)
--   card_12x     = anual no cartão em 12x (parcelamento; renovação manual)
alter table public.checkout_sessions add column if not exists payment_option text;
alter table public.checkout_sessions add column if not exists asaas_installment_id text;
-- new = nova contratação; renewal = renovação do anual 12x de uma empresa que já existe
alter table public.checkout_sessions add column if not exists kind text not null default 'new';
alter table public.checkout_sessions add column if not exists target_subscription_id uuid references public.subscriptions(id) on delete set null;
alter table public.checkout_sessions add column if not exists invoice_url text;

alter table public.subscriptions add column if not exists payment_option text;
alter table public.subscriptions add column if not exists provider_installment_id text;
alter table public.subscriptions add column if not exists renewal_mode text not null default 'auto';
alter table public.subscriptions add column if not exists overdue_since timestamptz;
alter table public.subscriptions add column if not exists last_invoice_url text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'checkout_sessions_payment_option_check') then
    alter table public.checkout_sessions add constraint checkout_sessions_payment_option_check
      check (payment_option is null or payment_option in ('card_monthly', 'pix_yearly', 'card_12x'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'checkout_sessions_kind_check') then
    alter table public.checkout_sessions add constraint checkout_sessions_kind_check
      check (kind in ('new', 'renewal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_renewal_mode_check') then
    alter table public.subscriptions add constraint subscriptions_renewal_mode_check
      check (renewal_mode in ('auto', 'manual'));
  end if;
end $$;

create index if not exists checkout_sessions_installment_idx on public.checkout_sessions (asaas_installment_id);
create index if not exists subscriptions_installment_idx on public.subscriptions (provider_installment_id);

-- Eventos do Asaas já processados por esta etapa (pagamento + evento), para não
-- estender o período duas vezes quando o Asaas reenvia o mesmo aviso.
create table if not exists public.asaas_eventos_processados (
  payment_id text not null,
  event text not null,
  processed_at timestamptz not null default now(),
  primary key (payment_id, event)
);
alter table public.asaas_eventos_processados enable row level security;
revoke all on public.asaas_eventos_processados from anon, authenticated;
grant all on public.asaas_eventos_processados to service_role;

-- ---------------------------------------------------------------------
-- 2. Preços novos (planos com tier: essencial, profissional, grupo)
--    included_users = 9999 funciona como "ilimitado" para os gatilhos de
--    cobrança de usuários que já existem; a tela usa unlimited_users.
-- ---------------------------------------------------------------------
update public.plans p
   set base_price = v.base_price,
       annual_price = v.annual_price,
       annual_card_price = v.annual_card_price,
       annual_card_installments = v.installments,
       included_users = 9999,
       extra_user_price = 0,
       unlimited_users = true,
       promo_label = null,
       promo_price = null,
       promo_cycles = null,
       promo_starts_at = null,
       promo_ends_at = null
  from (values
    ('essencial',    'monthly',  97.00::numeric, null::numeric, null::numeric, null::integer),
    ('essencial',    'yearly',   80.83,  970.00, 1067.00, 12),
    ('profissional', 'monthly', 197.00,   null,    null,   null),
    ('profissional', 'yearly',  164.17, 1970.00, 2167.00, 12),
    ('grupo',        'monthly', 397.00,   null,    null,   null),
    ('grupo',        'yearly',  330.83, 3970.00, 4367.00, 12)
  ) as v(tier, cycle, base_price, annual_price, annual_card_price, installments)
 where p.tier = v.tier
   and p.billing_cycle = v.cycle;

-- ---------------------------------------------------------------------
-- 3. Data de fim do ciclo a partir de hoje (horário de Brasília)
-- ---------------------------------------------------------------------
create or replace function public.nox4_fim_ciclo(p_inicio date, p_ciclo text)
returns date
language sql
immutable
as $$
  select case when p_ciclo = 'yearly'
              then (p_inicio + interval '1 year')::date
              else (p_inicio + interval '1 month')::date end;
$$;

-- ---------------------------------------------------------------------
-- 4. Liberação da empresa depois do primeiro pagamento (nova contratação)
-- ---------------------------------------------------------------------
create or replace function public.provision_paid_checkout(p_checkout_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_checkout public.checkout_sessions%rowtype;
  v_plan public.plans%rowtype;
  v_organization_id uuid;
  v_billing_cycle text;
  v_today date;
  v_recurring_amount numeric;
  v_option text;
begin
  select * into v_checkout from public.checkout_sessions where id = p_checkout_id for update;
  if not found then
    raise exception 'Checkout não encontrado.';
  end if;

  if v_checkout.status = 'provisioned' and v_checkout.organization_id is not null then
    return v_checkout.organization_id;
  end if;

  if v_checkout.status <> 'paid' then
    raise exception 'Checkout ainda não está pago. Status atual: %', v_checkout.status;
  end if;

  if coalesce(v_checkout.kind, 'new') <> 'new' then
    raise exception 'Este checkout é de renovação; use renovar_assinatura_paga.';
  end if;

  select * into v_plan from public.plans where id = v_checkout.plan_id;
  if not found then
    raise exception 'Plano do checkout não encontrado.';
  end if;

  v_billing_cycle := coalesce(v_checkout.billing_cycle, 'monthly');
  if v_billing_cycle not in ('monthly', 'yearly') then
    raise exception 'Ciclo de cobrança inválido: %', v_billing_cycle;
  end if;

  v_option := coalesce(v_checkout.payment_option,
                       case when v_billing_cycle = 'yearly' then 'pix_yearly' else 'card_monthly' end);
  v_today := (now() at time zone 'America/Sao_Paulo')::date;

  v_recurring_amount := case
    when v_option = 'card_12x' then coalesce(v_plan.annual_card_price, v_plan.annual_price)
    when v_billing_cycle = 'yearly' then v_plan.annual_price
    else v_plan.base_price
  end;
  if v_recurring_amount is null or v_recurring_amount <= 0 then
    raise exception 'Plano não possui valor válido.';
  end if;

  insert into public.organizations (name, document, cnpj, currency, created_by)
  values (v_checkout.company_name, v_checkout.cpf_cnpj, v_checkout.cpf_cnpj, 'BRL', v_checkout.user_id)
  returning id into v_organization_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_organization_id, v_checkout.user_id, 'owner');

  insert into public.subscriptions (
    organization_id, plan_id, billing_cycle, status, provider,
    provider_customer_id, provider_subscription_id, provider_installment_id,
    payment_option, renewal_mode,
    trial_ends_at, current_period_start, current_period_end,
    billed_users_count, extra_users_count, recurring_amount, last_invoice_url
  ) values (
    v_organization_id, v_checkout.plan_id, v_billing_cycle, 'active', 'asaas',
    v_checkout.asaas_customer_id, v_checkout.asaas_subscription_id, v_checkout.asaas_installment_id,
    v_option, case when v_option = 'card_12x' then 'manual' else 'auto' end,
    null, now(), (public.nox4_fim_ciclo(v_today, v_billing_cycle)::timestamp at time zone 'America/Sao_Paulo'),
    1, 0, v_recurring_amount, v_checkout.invoice_url
  );

  update public.checkout_sessions
     set organization_id = v_organization_id, status = 'provisioned', updated_at = now()
   where id = v_checkout.id;

  return v_organization_id;
end;
$$;

revoke all on function public.provision_paid_checkout(uuid) from public, anon, authenticated;
grant execute on function public.provision_paid_checkout(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 5. Renovação paga do anual 12x (ou anual Pix avulso): mais 1 ano
-- ---------------------------------------------------------------------
create or replace function public.renovar_assinatura_paga(p_checkout_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_checkout public.checkout_sessions%rowtype;
  v_sub public.subscriptions%rowtype;
  v_base date;
begin
  select * into v_checkout from public.checkout_sessions where id = p_checkout_id for update;
  if not found then
    raise exception 'Checkout não encontrado.';
  end if;
  if v_checkout.kind <> 'renewal' or v_checkout.target_subscription_id is null then
    raise exception 'Checkout não é de renovação.';
  end if;
  if v_checkout.status = 'provisioned' then
    return v_checkout.organization_id;
  end if;
  if v_checkout.status <> 'paid' then
    raise exception 'Renovação ainda não está paga. Status atual: %', v_checkout.status;
  end if;

  select * into v_sub from public.subscriptions where id = v_checkout.target_subscription_id for update;
  if not found then
    raise exception 'Assinatura da renovação não encontrada.';
  end if;

  -- Soma 1 ano a partir do fim do período atual (ou de hoje, se já venceu).
  v_base := greatest(
    coalesce((v_sub.current_period_end at time zone 'America/Sao_Paulo')::date, (now() at time zone 'America/Sao_Paulo')::date),
    (now() at time zone 'America/Sao_Paulo')::date
  );

  update public.subscriptions
     set status = 'active',
         overdue_since = null,
         plan_id = v_checkout.plan_id,
         billing_cycle = 'yearly',
         payment_option = v_checkout.payment_option,
         renewal_mode = case when v_checkout.payment_option = 'card_12x' then 'manual' else renewal_mode end,
         provider_installment_id = coalesce(v_checkout.asaas_installment_id, provider_installment_id),
         current_period_start = now(),
         current_period_end = ((v_base + interval '1 year')::date::timestamp at time zone 'America/Sao_Paulo'),
         last_invoice_url = coalesce(v_checkout.invoice_url, last_invoice_url),
         updated_at = now()
   where id = v_sub.id;

  update public.checkout_sessions
     set organization_id = v_sub.organization_id, status = 'provisioned', updated_at = now()
   where id = v_checkout.id;

  return v_sub.organization_id;
end;
$$;

revoke all on function public.renovar_assinatura_paga(uuid) from public, anon, authenticated;
grant execute on function public.renovar_assinatura_paga(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 6. Situação de acesso da empresa (o app chama ao abrir a empresa)
--    bloqueado: true quando a empresa deve ver só a tela de regularização.
--    aviso: 'atraso' (até 7 dias), 'renovacao' (anual 12x nos últimos 30 dias)
-- ---------------------------------------------------------------------
create or replace function public.situacao_acesso(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_sub public.subscriptions%rowtype;
  v_now timestamptz := now();
  v_carencia interval := interval '7 days';
  v_isento boolean;
  v_dias integer;
begin
  if auth.uid() is null then
    raise exception 'Acesso negado.';
  end if;
  if not exists (select 1 from public.organization_members where organization_id = p_organization_id and user_id = auth.uid())
     and not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Acesso negado.';
  end if;

  -- Nunca bloqueia: empresas de teste e empresas cujo Proprietário é System Admin.
  select coalesce(o.is_test_account, false)
         or exists (
           select 1 from public.organization_members m
             join public.system_admins sa on sa.user_id = m.user_id
            where m.organization_id = o.id and m.role = 'owner')
    into v_isento
    from public.organizations o where o.id = p_organization_id;

  select * into v_sub from public.subscriptions where organization_id = p_organization_id;

  if not found or coalesce(v_isento, false) then
    return jsonb_build_object('bloqueado', false, 'aviso', null);
  end if;

  -- Atraso de pagamento
  if v_sub.status in ('past_due', 'suspended') then
    v_dias := greatest(0, 7 - floor(extract(epoch from (v_now - coalesce(v_sub.overdue_since, v_now))) / 86400)::integer);
    return jsonb_build_object(
      'bloqueado', v_sub.status = 'suspended' or v_now - coalesce(v_sub.overdue_since, v_now) >= v_carencia,
      'aviso', 'atraso',
      'motivo', 'pagamento_atrasado',
      'atraso_desde', v_sub.overdue_since,
      'dias_para_bloqueio', v_dias,
      'link_pagamento', v_sub.last_invoice_url
    );
  end if;

  -- Assinatura cancelada: acesso até o fim do período pago
  if v_sub.status = 'cancelled' then
    return jsonb_build_object(
      'bloqueado', v_sub.current_period_end is not null and v_now > v_sub.current_period_end,
      'aviso', null,
      'motivo', 'cancelada',
      'vence_em', v_sub.current_period_end
    );
  end if;

  -- Anual no cartão em 12x: renovação manual
  if v_sub.renewal_mode = 'manual' and v_sub.current_period_end is not null then
    if v_now > v_sub.current_period_end + v_carencia then
      return jsonb_build_object('bloqueado', true, 'aviso', 'renovacao', 'motivo', 'renovacao_vencida',
                                'vence_em', v_sub.current_period_end, 'renovacao_disponivel', true);
    elsif v_now > v_sub.current_period_end - interval '30 days' then
      return jsonb_build_object('bloqueado', false, 'aviso', 'renovacao', 'motivo', 'renovacao_proxima',
                                'vence_em', v_sub.current_period_end, 'renovacao_disponivel', true);
    end if;
  end if;

  return jsonb_build_object('bloqueado', false, 'aviso', null);
end;
$$;

revoke all on function public.situacao_acesso(uuid) from public, anon;
grant execute on function public.situacao_acesso(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. System Admin: renovações do anual 12x que vencem nos próximos 30 dias
-- ---------------------------------------------------------------------
create or replace function public.admin_renovacoes_proximas()
returns table (organization_id uuid, empresa text, plano text, vence_em timestamptz, status text, billing_email text)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode ver as renovações.';
  end if;
  return query
  select s.organization_id, o.name::text, p.name::text, s.current_period_end, s.status, s.billing_email
    from public.subscriptions s
    join public.organizations o on o.id = s.organization_id
    join public.plans p on p.id = s.plan_id
   where s.renewal_mode = 'manual'
     and s.current_period_end < now() + interval '30 days'
   order by s.current_period_end;
end;
$$;

revoke all on function public.admin_renovacoes_proximas() from public, anon;
grant execute on function public.admin_renovacoes_proximas() to authenticated;

-- Conferência: planos ativos depois da migração
select name, tier, billing_cycle, base_price, annual_price, annual_card_price, annual_card_installments,
       unlimited_users, extra_user_price, promo_price, active
  from public.plans
 where tier is not null
 order by tier_order, billing_cycle;
