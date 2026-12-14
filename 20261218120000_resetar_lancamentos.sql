-- =====================================================================
-- NOX4 CFO Digital — Resetar lançamentos de uma empresa (testes)
-- 2026-12-18
--
-- Apaga TODAS as receitas e despesas (entradas e saídas) de uma empresa.
-- Mantém plano de contas, clientes, produtos, centros de resultado,
-- contas bancárias, orçamento, equipe e regras do assistente.
-- Opcionalmente limpa também o histórico de conversa do assistente.
--
-- Segurança:
--   - Só System Admin (public.system_admins) consegue executar.
--   - Exige o nome exato da empresa como confirmação.
--   - Registra a ação em public.admin_auditoria (quem, quando, quantos).
--   - O front baixa um CSV de backup ANTES de chamar esta função.
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- Depende de 20261215120000_painel_admin.sql (_exigir_system_admin e _admin_registrar).
-- =====================================================================

create or replace function public.admin_resetar_lancamentos(
  p_company_id uuid,
  p_confirmacao_nome text,
  p_limpar_assistente boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_nome text;
  v_receitas integer := 0;
  v_despesas integer := 0;
  v_mensagens integer := 0;
begin
  perform public._exigir_system_admin();

  select name into v_nome from public.organizations where id = p_company_id;
  if v_nome is null then
    raise exception 'Empresa não encontrada.';
  end if;

  if lower(btrim(coalesce(p_confirmacao_nome, ''))) <> lower(btrim(v_nome)) then
    raise exception 'O nome digitado não confere com o nome da empresa.';
  end if;

  delete from public.revenues where company_id = p_company_id;
  get diagnostics v_receitas = row_count;

  delete from public.expenses where company_id = p_company_id;
  get diagnostics v_despesas = row_count;

  if coalesce(p_limpar_assistente, false) then
    delete from public.assistente_mensagens where company_id = p_company_id;
    get diagnostics v_mensagens = row_count;
  end if;

  perform public._admin_registrar(
    'resetar_lancamentos',
    'empresa',
    p_company_id::text,
    jsonb_build_object(
      'empresa', v_nome,
      'receitas_apagadas', v_receitas,
      'despesas_apagadas', v_despesas,
      'mensagens_assistente_apagadas', v_mensagens
    )
  );

  return jsonb_build_object(
    'receitas', v_receitas,
    'despesas', v_despesas,
    'mensagens_assistente', v_mensagens
  );
end;
$$;

revoke all on function public.admin_resetar_lancamentos(uuid, text, boolean) from public, anon;
grant execute on function public.admin_resetar_lancamentos(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Usuários ilimitados em todos os planos (decisão já tomada).
-- O plano "NOX4 Teste interno" ainda aparecia com 2 usuários incluídos e
-- cobrança de usuário adicional na tela Plano e Cobrança. A tela já esconde
-- esses cards quando unlimited_users = true.
-- ---------------------------------------------------------------------
update public.plans
   set unlimited_users = true,
       included_users = 9999,
       extra_user_price = 0
 where coalesce(unlimited_users, false) = false;
