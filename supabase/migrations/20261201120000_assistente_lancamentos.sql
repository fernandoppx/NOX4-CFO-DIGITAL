-- ==============================================================================
-- NOX4 CFO - Migração: Assistente de Lançamentos (Fases 1, 2 e 3)
-- Compatível com arquitetura multiempresa + RLS por organization_id (company_id)
-- ==============================================================================

-- 1. TABELA BANK_ACCOUNTS (Contas Bancárias vinculadas à empresa)
CREATE TABLE IF NOT EXISTS public.bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  bank TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'checking' CHECK (account_type IN ('checking', 'investment', 'cash')),
  agency TEXT,
  account_number TEXT NOT NULL DEFAULT '',
  opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  current_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_bank_accounts_company_id ON public.bank_accounts(company_id);

ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Bank accounts select policy" ON public.bank_accounts;
CREATE POLICY "Bank accounts select policy"
  ON public.bank_accounts
  FOR SELECT
  TO authenticated
  USING (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = bank_accounts.company_id
      AND om.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Bank accounts write policy" ON public.bank_accounts;
CREATE POLICY "Bank accounts write policy"
  ON public.bank_accounts
  FOR ALL
  TO authenticated
  USING (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = bank_accounts.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  )
  WITH CHECK (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = bank_accounts.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  );

-- 2. NOVAS COLUNAS NÃO-QUEBRANTES EM PUBLIC.EXPENSES E PUBLIC.REVENUES
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS conta_bancaria_id UUID REFERENCES public.bank_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS anexo_url TEXT,
  ADD COLUMN IF NOT EXISTS criado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hash_deduplicacao TEXT,
  ADD COLUMN IF NOT EXISTS payment_method TEXT;

ALTER TABLE public.revenues
  ADD COLUMN IF NOT EXISTS conta_bancaria_id UUID REFERENCES public.bank_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS anexo_url TEXT,
  ADD COLUMN IF NOT EXISTS criado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hash_deduplicacao TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'expenses_origem_check'
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_origem_check
      CHECK (origem IN ('manual', 'assistente_texto', 'assistente_comprovante', 'assistente_extrato', 'importacao_csv'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'revenues_origem_check'
  ) THEN
    ALTER TABLE public.revenues
      ADD CONSTRAINT revenues_origem_check
      CHECK (origem IN ('manual', 'assistente_texto', 'assistente_comprovante', 'assistente_extrato', 'importacao_csv'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_expenses_company_hash ON public.expenses(company_id, hash_deduplicacao);
CREATE INDEX IF NOT EXISTS idx_revenues_company_hash ON public.revenues(company_id, hash_deduplicacao);

-- 3. TABELA ASSISTENTE_MENSAGENS (Histórico persistente de conversas por empresa e usuário)
CREATE TABLE IF NOT EXISTS public.assistente_mensagens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  payload_json JSONB,
  attachment_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_assistente_mensagens_lookup
  ON public.assistente_mensagens(company_id, user_id, created_at);

ALTER TABLE public.assistente_mensagens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Assistente mensagens select policy" ON public.assistente_mensagens;
CREATE POLICY "Assistente mensagens select policy"
  ON public.assistente_mensagens
  FOR SELECT
  TO authenticated
  USING (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = assistente_mensagens.company_id
      AND om.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Assistente mensagens write policy" ON public.assistente_mensagens;
CREATE POLICY "Assistente mensagens write policy"
  ON public.assistente_mensagens
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND (
      public.is_system_admin()
      OR EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = assistente_mensagens.company_id
        AND om.user_id = auth.uid()
        AND om.role IN ('owner', 'finance')
      )
    )
  );

DROP POLICY IF EXISTS "Assistente mensagens update policy" ON public.assistente_mensagens;
CREATE POLICY "Assistente mensagens update policy"
  ON public.assistente_mensagens
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = assistente_mensagens.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  );

DROP POLICY IF EXISTS "Assistente mensagens delete policy" ON public.assistente_mensagens;
CREATE POLICY "Assistente mensagens delete policy"
  ON public.assistente_mensagens
  FOR DELETE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = assistente_mensagens.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  );

-- 4. TABELA REGRAS_CLASSIFICACAO (Aprendizado de classificação por empresa)
CREATE TABLE IF NOT EXISTS public.regras_classificacao (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  padrao TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'expense' CHECK (tipo IN ('expense', 'revenue')),
  category_id UUID NOT NULL,
  cost_center_id UUID,
  cost_nature TEXT,
  payment_method TEXT,
  criado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_regras_classificacao_company
  ON public.regras_classificacao(company_id, tipo);

ALTER TABLE public.regras_classificacao ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Regras classificacao select policy" ON public.regras_classificacao;
CREATE POLICY "Regras classificacao select policy"
  ON public.regras_classificacao
  FOR SELECT
  TO authenticated
  USING (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = regras_classificacao.company_id
      AND om.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Regras classificacao write policy" ON public.regras_classificacao;
CREATE POLICY "Regras classificacao write policy"
  ON public.regras_classificacao
  FOR ALL
  TO authenticated
  USING (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = regras_classificacao.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  )
  WITH CHECK (
    public.is_system_admin()
    OR EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = regras_classificacao.company_id
      AND om.user_id = auth.uid()
      AND om.role IN ('owner', 'finance')
    )
  );

-- 5. BUCKET PRIVADO DO SUPABASE STORAGE (assistente-anexos)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'assistente-anexos',
  'assistente-anexos',
  false,
  10485760,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/heic',
    'image/heif',
    'application/pdf',
    'text/csv',
    'text/plain',
    'application/x-ofx',
    'application/vnd.intu.ofx'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 10485760;

DROP POLICY IF EXISTS "Assistente anexos select org members" ON storage.objects;
CREATE POLICY "Assistente anexos select org members"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'assistente-anexos'
    AND (
      public.is_system_admin()
      OR EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id::text = (storage.foldername(name))[1]
        AND om.user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Assistente anexos insert org editors" ON storage.objects;
CREATE POLICY "Assistente anexos insert org editors"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'assistente-anexos'
    AND (
      public.is_system_admin()
      OR EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id::text = (storage.foldername(name))[1]
        AND om.user_id = auth.uid()
        AND om.role IN ('owner', 'finance')
      )
    )
  );

DROP POLICY IF EXISTS "Assistente anexos delete org editors" ON storage.objects;
CREATE POLICY "Assistente anexos delete org editors"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'assistente-anexos'
    AND (
      public.is_system_admin()
      OR EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id::text = (storage.foldername(name))[1]
        AND om.user_id = auth.uid()
        AND om.role IN ('owner', 'finance')
      )
    )
  );

-- 6. RPC TRANSACIONAL ATÔMICA PARA IMPORTAÇÃO EM LOTE DE EXTRATO (FASE 3)
-- Tudo é gravado em uma única transação SQL (tudo ou nada).
CREATE OR REPLACE FUNCTION public.processar_lote_extrato(
  p_company_id UUID,
  p_conta_bancaria_id UUID DEFAULT NULL,
  p_anexo_url TEXT DEFAULT NULL,
  p_novas_despesas JSONB DEFAULT '[]'::jsonb,
  p_novas_receitas JSONB DEFAULT '[]'::jsonb,
  p_baixas_despesas JSONB DEFAULT '[]'::jsonb,
  p_baixas_receitas JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_has_permission BOOLEAN := false;
  v_item JSONB;
  v_inserted_expenses UUID[] := '{}';
  v_inserted_revenues UUID[] := '{}';
  v_settled_expenses INT := 0;
  v_settled_revenues INT := 0;
  v_new_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Acesso negado: usuário não autenticado.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = p_company_id
    AND om.user_id = v_user_id
    AND om.role IN ('owner', 'finance')
  ) INTO v_has_permission;

  IF NOT v_has_permission THEN
    RAISE EXCEPTION 'Permissão negada: apenas Proprietário ou Financeiro podem lançar extratos.';
  END IF;

  -- Inserir novas despesas do extrato
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_novas_despesas, '[]'::jsonb))
  LOOP
    INSERT INTO public.expenses (
      company_id,
      category_id,
      cost_center_id,
      supplier,
      description,
      amount,
      cost_nature,
      competence_date,
      due_date,
      paid_date,
      status,
      payment_method,
      is_equity_movement,
      notes,
      conta_bancaria_id,
      origem,
      anexo_url,
      criado_por,
      hash_deduplicacao
    )
    VALUES (
      p_company_id,
      (v_item->>'category_id')::uuid,
      NULLIF(v_item->>'cost_center_id', '')::uuid,
      NULLIF(v_item->>'supplier', ''),
      v_item->>'description',
      (v_item->>'amount')::numeric,
      COALESCE(NULLIF(v_item->>'cost_nature', ''), 'VARIABLE'),
      (v_item->>'competence_date')::date,
      (v_item->>'due_date')::date,
      NULLIF(v_item->>'paid_date', '')::date,
      COALESCE(NULLIF(v_item->>'status', ''), 'paid'),
      NULLIF(v_item->>'payment_method', ''),
      COALESCE((v_item->>'is_equity_movement')::boolean, false),
      NULLIF(v_item->>'notes', ''),
      COALESCE(NULLIF(v_item->>'conta_bancaria_id', '')::uuid, p_conta_bancaria_id),
      'assistente_extrato',
      COALESCE(NULLIF(v_item->>'anexo_url', ''), p_anexo_url),
      v_user_id,
      NULLIF(v_item->>'hash_deduplicacao', '')
    )
    RETURNING id INTO v_new_id;

    v_inserted_expenses := array_append(v_inserted_expenses, v_new_id);
  END LOOP;

  -- Inserir novas receitas do extrato
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_novas_receitas, '[]'::jsonb))
  LOOP
    INSERT INTO public.revenues (
      company_id,
      client_id,
      product_id,
      cost_center_id,
      category_id,
      description,
      gross_amount,
      tax_amount,
      commission_amount,
      other_deductions,
      net_amount,
      competence_date,
      due_date,
      received_date,
      status,
      payment_method,
      notes,
      conta_bancaria_id,
      origem,
      anexo_url,
      criado_por,
      hash_deduplicacao
    )
    VALUES (
      p_company_id,
      NULLIF(v_item->>'client_id', '')::uuid,
      NULLIF(v_item->>'product_id', '')::uuid,
      NULLIF(v_item->>'cost_center_id', '')::uuid,
      (v_item->>'category_id')::uuid,
      v_item->>'description',
      (v_item->>'gross_amount')::numeric,
      COALESCE((v_item->>'tax_amount')::numeric, 0),
      COALESCE((v_item->>'commission_amount')::numeric, 0),
      COALESCE((v_item->>'other_deductions')::numeric, 0),
      (v_item->>'net_amount')::numeric,
      (v_item->>'competence_date')::date,
      (v_item->>'due_date')::date,
      NULLIF(v_item->>'received_date', '')::date,
      COALESCE(NULLIF(v_item->>'status', ''), 'received'),
      NULLIF(v_item->>'payment_method', ''),
      NULLIF(v_item->>'notes', ''),
      COALESCE(NULLIF(v_item->>'conta_bancaria_id', '')::uuid, p_conta_bancaria_id),
      'assistente_extrato',
      COALESCE(NULLIF(v_item->>'anexo_url', ''), p_anexo_url),
      v_user_id,
      NULLIF(v_item->>'hash_deduplicacao', '')
    )
    RETURNING id INTO v_new_id;

    v_inserted_revenues := array_append(v_inserted_revenues, v_new_id);
  END LOOP;

  -- Dar baixa em despesas existentes em aberto
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_baixas_despesas, '[]'::jsonb))
  LOOP
    UPDATE public.expenses
    SET
      status = 'paid',
      paid_date = COALESCE(NULLIF(v_item->>'paid_date', '')::date, CURRENT_DATE),
      conta_bancaria_id = COALESCE(conta_bancaria_id, p_conta_bancaria_id),
      anexo_url = COALESCE(anexo_url, p_anexo_url),
      hash_deduplicacao = COALESCE(hash_deduplicacao, NULLIF(v_item->>'hash_deduplicacao', ''))
    WHERE id = (v_item->>'id')::uuid
      AND company_id = p_company_id;

    v_settled_expenses := v_settled_expenses + 1;
  END LOOP;

  -- Dar baixa em receitas existentes em aberto
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_baixas_receitas, '[]'::jsonb))
  LOOP
    UPDATE public.revenues
    SET
      status = 'received',
      received_date = COALESCE(NULLIF(v_item->>'received_date', '')::date, CURRENT_DATE),
      conta_bancaria_id = COALESCE(conta_bancaria_id, p_conta_bancaria_id),
      anexo_url = COALESCE(anexo_url, p_anexo_url),
      hash_deduplicacao = COALESCE(hash_deduplicacao, NULLIF(v_item->>'hash_deduplicacao', ''))
    WHERE id = (v_item->>'id')::uuid
      AND company_id = p_company_id;

    v_settled_revenues := v_settled_revenues + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'inserted_expense_ids', v_inserted_expenses,
    'inserted_revenue_ids', v_inserted_revenues,
    'settled_expenses', v_settled_expenses,
    'settled_revenues', v_settled_revenues
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.processar_lote_extrato(UUID, UUID, TEXT, JSONB, JSONB, JSONB, JSONB) TO authenticated;

-- ==============================================================================
-- Ajustes aplicados em produção em 01/12/2026 junto com esta migração:
-- a tabela bank_accounts já existia sem estas colunas, e as tabelas novas
-- precisavam de permissão explícita para o papel authenticated (RLS continua valendo).
-- ==============================================================================
ALTER TABLE public.bank_accounts
  ADD COLUMN IF NOT EXISTS agency TEXT,
  ADD COLUMN IF NOT EXISTS current_balance NUMERIC(14,2) NOT NULL DEFAULT 0;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistente_mensagens, public.regras_classificacao TO authenticated;
