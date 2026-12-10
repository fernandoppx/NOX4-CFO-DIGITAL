-- =====================================================================
-- NOX4 CFO Digital — Site de administração separado (admin.nox4.com.br)
-- 2026-12-17
--
-- O painel sai do app dos clientes e passa a ter login com segundo fator
-- (código do autenticador, MFA TOTP do Supabase).
--
-- Regra: quem é System Admin e JÁ CADASTROU o autenticador só consegue usar
-- as funções admin_* com a sessão confirmada pelo código (aal2). Antes do
-- cadastro nada muda, para não trancar ninguém fora; o site de administração
-- obriga o cadastro no primeiro acesso.
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

create or replace function public._admin_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'auth'
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
         where f.user_id = auth.uid() and f.status = 'verified'
      );
$$;

revoke all on function public._admin_mfa_ok() from public, anon;
grant execute on function public._admin_mfa_ok() to authenticated;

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
  if not public._admin_mfa_ok() then
    raise exception 'Confirme o código do autenticador em admin.nox4.com.br para usar o painel.';
  end if;
end;
$$;

revoke all on function public._exigir_system_admin() from public, anon;
grant execute on function public._exigir_system_admin() to authenticated;
