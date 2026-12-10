-- =====================================================================
-- NOX4 CFO Digital — WhatsApp: liberação por empresa
-- 2026-12-14
--
-- O vínculo (código gerado no app por usuário logado) passa a ser a liberação do
-- número; a lista fixa WHATSAPP_ALLOWED_NUMBERS deixa de ser obrigatória.
-- Para abrir aos poucos, cada empresa precisa ser liberada pelo System Admin
-- (organizations.whatsapp_habilitado). Empresas que já têm número vinculado no
-- piloto ficam liberadas automaticamente.
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

alter table public.organizations
  add column if not exists whatsapp_habilitado boolean not null default false;

comment on column public.organizations.whatsapp_habilitado is
  'WhatsApp do NOX4 liberado para a empresa (definido pelo System Admin).';

-- Piloto: quem já usa continua usando.
update public.organizations o
   set whatsapp_habilitado = true
 where not o.whatsapp_habilitado
   and exists (select 1 from public.whatsapp_vinculos v where v.organization_id = o.id and v.revoked_at is null);

-- ---------------------------------------------------------------------
-- App: a empresa está liberada? (qualquer membro pode perguntar)
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_empresa_habilitada(p_organization_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.organization_members where organization_id = p_organization_id and user_id = auth.uid()
  ) then
    return false;
  end if;
  return coalesce((select whatsapp_habilitado from public.organizations where id = p_organization_id), false);
end;
$$;

revoke all on function public.whatsapp_empresa_habilitada(uuid) from public, anon;
grant execute on function public.whatsapp_empresa_habilitada(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- System Admin: listar empresas e liberar/bloquear o WhatsApp
-- ---------------------------------------------------------------------
create or replace function public.admin_whatsapp_empresas()
returns table (organization_id uuid, empresa text, habilitado boolean, numeros_ativos integer, ultima_mensagem timestamptz)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.system_admins where user_id = auth.uid()) then
    raise exception 'Apenas o System Admin pode ver esta lista.';
  end if;
  return query
  select o.id,
         o.name::text,
         coalesce(o.whatsapp_habilitado, false),
         (select count(*)::integer from public.whatsapp_vinculos v where v.organization_id = o.id and v.revoked_at is null),
         (select max(v.last_message_at) from public.whatsapp_vinculos v where v.organization_id = o.id)
    from public.organizations o
   order by coalesce(o.whatsapp_habilitado, false) desc, o.name;
end;
$$;

revoke all on function public.admin_whatsapp_empresas() from public, anon;
grant execute on function public.admin_whatsapp_empresas() to authenticated;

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
end;
$$;

revoke all on function public.admin_definir_whatsapp(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_whatsapp(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Gerar e consumir código: só para empresa liberada.
-- Mesmas funções de 20261211120000, com a checagem a mais.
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
  if not coalesce((select whatsapp_habilitado from public.organizations where id = p_organization_id), false) then
    raise exception 'O WhatsApp ainda não foi liberado para esta empresa. Fale com o suporte do NOX4.';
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

  -- A empresa precisa estar liberada para o WhatsApp.
  if not coalesce((select o.whatsapp_habilitado from public.organizations o where o.id = v_code.organization_id), false) then
    update public.whatsapp_codigos_vinculo set used_at = now() where id = v_code.id;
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
