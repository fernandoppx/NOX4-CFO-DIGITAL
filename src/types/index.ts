export type AppRole = 'system_admin' | 'owner' | 'finance';

export type OrgRole = 'owner' | 'finance' | 'viewer';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'cancelled'
  | 'suspended';

export interface Plan {
  id: string;
  name: string;
  description?: string;
  max_organizations: number;
  included_users: number;
  extra_user_price: number;
  price?: number;
  base_price?: number;
  annual_price?: number;
  billing_cycle?: 'monthly' | 'yearly' | string;
  active?: boolean;
  created_at?: string;
  /** Agrupa as versões mensal e anual do mesmo plano (essencial, profissional, grupo) */
  tier?: string | null;
  tier_order?: number | null;
  /** Plano em destaque na vitrine */
  highlight?: boolean | null;
  extra_company_price?: number | null;
  /** Franquia mensal de leituras com IA do Assistente de Lançamentos, por empresa. */
  ai_monthly_readings?: number | null;
  /** Anual no cartão: valor total e número de parcelas (o Pix usa annual_price). */
  annual_card_price?: number | null;
  annual_card_installments?: number | null;
  /** Usuários ilimitados (Etapa 2). Quando true, included_users é ignorado. */
  unlimited_users?: boolean | null;
  /** Promoção (ex.: Black Friday): valor cobrado por ciclo durante promo_cycles ciclos */
  promo_label?: string | null;
  promo_price?: number | null;
  promo_cycles?: number | null;
  promo_starts_at?: string | null;
  promo_ends_at?: string | null;
}

export interface Subscription {
  id: string;
  organization_id: string;
  plan_id: string;
  status: SubscriptionStatus;
  current_period_end?: string | null;
  created_at?: string;
  plan?: Plan;
  payment_option?: 'card_monthly' | 'pix_yearly' | 'card_12x' | null;
  renewal_mode?: 'auto' | 'manual' | null;
  overdue_since?: string | null;
  last_invoice_url?: string | null;
}

export type CompanyRole =
  | 'owner'
  | 'finance'
  | 'viewer'
  | 'admin'
  | 'manager'
  | 'financial_analyst';

export interface OrganizationInvitation {
  id: string;
  organization_id: string;
  email: string;
  role: 'finance' | 'viewer' | string;
  name?: string;
  invited_by?: string;
  status: 'pending' | 'accepted' | 'cancelled';
  created_at: string;
  accepted_at?: string | null;
}

export interface OrganizationMember {
  id?: string;
  organization_id: string;
  user_id: string;
  role: 'owner' | 'finance' | 'viewer' | CompanyRole;
  created_at?: string;
  user_email?: string;
  user_name?: string;
}

export interface Company {
  id: string;
  name: string;
  document: string; // CNPJ / CPF
  cnpj?: string;
  segment: string;
  currency?: string;
  created_at: string;
  logo?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: CompanyRole;
  avatar?: string;
  company_id?: string;
  company_ids?: string[];
  status?: 'active' | 'inactive' | 'pending';
  phone?: string;
  created_at: string;
}

export interface Client {
  id: string;
  company_id: string;
  name: string;
  document: string;
  email: string;
  phone: string;
  status: 'active' | 'inactive' | 'ACTIVE' | 'INACTIVE' | 'CHURNED' | 'PROSPECT';
  segment?: string;
  contract_start_date: string;
  contract_value?: number;
  mrr?: number;
  created_at: string;
}

export interface Product {
  id: string;
  company_id: string;
  name: string;
  type: 'service' | 'product' | 'subscription' | 'consulting' | string;
  description: string;
  price: number;
  cost_estimate?: number;
  is_recurring?: boolean;
  active: boolean;
  cost_center_id?: string;
  created_at: string;
}

export interface CostCenter {
  id: string;
  company_id: string;
  name: string;
  type: 'operational' | 'commercial' | 'administrative' | 'shared' | string;
  code: string;
  description?: string;
  active: boolean;
  created_at?: string;
}

export type TransactionStatus =
  | 'pending'
  | 'received'
  | 'paid'
  | 'overdue'
  | 'cancelled';

export interface RevenueCategory {
  id: string;
  company_id: string;
  name: string;
  type: 'services' | 'products' | 'recurring' | 'non_recurring' | 'other_operational' | 'financial' | string;
  active: boolean;
}

export type ExpenseGroup =
  | 'deductions'
  | 'cost_of_services'
  | 'commercial'
  | 'administrative'
  | 'operational'
  | 'depreciation'
  | 'financial'
  | 'taxes_profit'
  | 'equity';

export interface ExpenseCategory {
  id: string;
  company_id: string;
  name: string;
  group: ExpenseGroup;
  type: 'fixed' | 'variable' | string;
  active: boolean;
}

export type CategoryType =
  | 'REVENUE'
  | 'VARIABLE_COST'
  | 'OPERATIONAL_EXPENSE'
  | 'FINANCIAL'
  | 'TAX'
  | string;

export interface Category {
  id: string;
  company_id?: string;
  name: string;
  type: CategoryType;
  code?: string;
  group?: ExpenseGroup | string;
  description?: string;
  active?: boolean;
}

export type TransactionOrigin =
  | 'manual'
  | 'assistente_texto'
  | 'assistente_comprovante'
  | 'assistente_extrato'
  | 'importacao_csv';

export type StandardPaymentMethod =
  | 'pix'
  | 'boleto'
  | 'credit_card'
  | 'debit_card'
  | 'wire_transfer'
  | 'auto_debit'
  | 'cash'
  | 'other'
  | 'unspecified';

export interface Revenue {
  id: string;
  company_id: string;
  client_id?: string;
  product_id?: string;
  cost_center_id?: string;
  category_id: string;
  description: string;
  /** Regime de Competência (YYYY-MM-DD): Determina a competência contábil na DRE */
  competence_date: string;
  /** Data de Vencimento do Título (YYYY-MM-DD) */
  due_date: string;
  /** Regime de Caixa (YYYY-MM-DD): Data em que o recurso entrou no banco / Fluxo de Caixa */
  received_date?: string;
  /** Campo espelho para compatibilidade legada */
  payment_date?: string;
  gross_amount: number;
  discount_amount?: number;
  tax_amount: number;
  fee_amount?: number;
  commission_amount?: number;
  other_deductions?: number;
  net_amount: number;
  status: TransactionStatus;
  payment_method?: StandardPaymentMethod | string;
  is_recurring?: boolean;
  is_financial?: boolean;
  notes?: string;
  conta_bancaria_id?: string | null;
  origem?: TransactionOrigin | string;
  anexo_url?: string | null;
  criado_por?: string | null;
  hash_deduplicacao?: string | null;
  created_at: string;
}

export interface Expense {
  id: string;
  company_id: string;
  cost_center_id?: string;
  category_id: string;
  supplier: string;
  description: string;
  /** Regime de Competência (YYYY-MM-DD): Determina a competência contábil na DRE */
  competence_date: string;
  /** Data de Vencimento do Título (YYYY-MM-DD) */
  due_date: string;
  /** Regime de Caixa (YYYY-MM-DD): Data em que o recurso saiu do banco / Fluxo de Caixa */
  paid_date?: string;
  /** Campo espelho para compatibilidade legada */
  payment_date?: string;
  amount: number;
  cost_nature?: 'FIXED' | 'VARIABLE' | 'fixed' | 'variable';
  status: TransactionStatus;
  payment_method?: StandardPaymentMethod | string;
  is_recurring?: boolean;
  is_equity_movement?: boolean; // Se true, movimento patrimonial (sócios/capital), fora do DRE
  notes?: string;
  conta_bancaria_id?: string | null;
  origem?: TransactionOrigin | string;
  anexo_url?: string | null;
  criado_por?: string | null;
  hash_deduplicacao?: string | null;
  created_at: string;
}

export interface AccountsReceivable {
  id: string;
  company_id: string;
  client_id?: string;
  revenue_id?: string;
  description: string;
  amount: number;
  due_date: string;
  received_date?: string;
  status: 'pending' | 'received' | 'overdue' | 'cancelled';
}

export interface AccountsPayable {
  id: string;
  company_id: string;
  expense_id?: string;
  supplier: string;
  description: string;
  amount: number;
  due_date: string;
  paid_date?: string;
  status: 'pending' | 'paid' | 'overdue' | 'cancelled';
}

export interface Partner {
  id: string;
  company_id: string;
  name: string;
  document: string;
  ownership_percentage?: number;
  equity_percentage?: number;
  prolabore_amount?: number;
  role?: string;
  active?: boolean;
  email?: string;
  phone?: string;
  created_at?: string;
}

export interface PartnerTransaction {
  id: string;
  company_id: string;
  partner_id: string;
  type: 'pro_labore' | 'profit_distribution' | 'capital_contribution' | 'capital_withdrawal';
  description: string;
  amount: number;
  date: string;
}

export interface Budget {
  id: string;
  company_id: string;
  name?: string;
  reference_month?: string; // YYYY-MM
  year_month?: string;
  category_id?: string;
  budgeted_amount?: number;
  actual_amount?: number;
  status?: 'draft' | 'active' | 'closed';
  items?: BudgetItem[];
  created_at?: string;
}

export interface BudgetItem {
  id: string;
  budget_id: string;
  category_id: string;
  category_name: string;
  group: ExpenseGroup | 'revenue';
  type: 'revenue' | 'expense';
  planned_amount: number;
  actual_amount?: number;
  variance_amount?: number;
  variance_percent?: number;
}

export interface BankAccount {
  id: string;
  company_id: string;
  name: string;
  bank: string;
  account_type: 'checking' | 'investment' | 'cash';
  agency?: string;
  account_number: string;
  opening_balance: number;
  initial_balance?: number;
  current_balance: number;
  active: boolean;
}

export interface Transaction {
  id: string;
  company_id: string;
  bank_account_id: string;
  type: 'inflow' | 'outflow' | 'transfer';
  category_id?: string;
  description: string;
  amount: number;
  date: string;
  status: 'cleared' | 'pending';
  is_equity?: boolean;
}

export interface AIInsight {
  id: string;
  company_id: string;
  reference_date: string;
  type: 'cash_risk' | 'margin_drop' | 'cost_spike' | 'concentration' | 'budget_deviation' | 'growth' | 'general';
  title: string;
  content: string;
  severity: 'INFO' | 'ATENÇÃO' | 'CRÍTICO';
  metrics?: Record<string, number | string>;
  created_at: string;
}

// DRE Line Item Representation
export interface DRELineItem {
  id: string;
  code: string;
  name: string;
  level: number;
  amount: number;
  percentage_of_net: number; // % sobre Receita Líquida
  percentage_of_gross?: number; // % sobre Receita Bruta
  is_header?: boolean;
  is_total?: boolean;
  is_deduction?: boolean;
  children?: DRELineItem[];
  previous_amount?: number;
  mom_growth_percent?: number;
  budgeted_amount?: number;
  budget_variance_percent?: number;
}

// Complete DRE Structure
export interface DREStatement {
  company_id: string;
  period: string; // YYYY-MM
  period_label: string;
  gross_revenue: number;
  deductions: number;
  deductions_total?: number;
  net_revenue: number;
  cost_of_services: number;
  gross_profit: number;
  gross_margin: number;
  commercial_expenses: number;
  administrative_expenses: number;
  operational_expenses: number;
  total_operating_expenses: number;
  operating_profit: number; // EBITDA
  operating_margin: number;
  depreciation: number;
  ebit: number;
  financial_income: number;
  financial_expenses: number;
  financial_result: number;
  profit_before_taxes: number;
  taxes_on_profit: number;
  net_profit: number;
  net_margin: number;
  lines: DRELineItem[];
}

// Cash Flow Statement Structure
export interface CashFlowPeriod {
  period_key: string; // YYYY-MM-DD or YYYY-MM or Week
  period_label: string;
  opening_balance: number;
  operational_inflows: number;
  operational_outflows: number;
  net_operational: number;
  investment_flows: number;
  financing_flows: number;
  net_period_change: number;
  closing_balance: number;
  inflows_details: Array<{ description: string; amount: number; category: string }>;
  outflows_details: Array<{ description: string; amount: number; category: string }>;
}

export interface FinancialIndicators {
  gross_revenue: number;
  net_revenue: number;
  mom_growth: number;
  yoy_growth: number | null;
  gross_margin: number;
  gross_margin_percent?: number;
  contribution_margin: number;
  contribution_margin_percent?: number;
  contribution_margin_value: number;
  operating_margin: number;
  operating_margin_percent?: number;
  net_margin: number;
  net_margin_percent?: number;
  average_ticket: number;
  active_clients: number;
  mrr: number;
  arr: number;
  churn_rate: number;
  cac: number;
  cac_payback_months?: number | null;
  ltv: number;
  ltv_cac_ratio: number;
  break_even_point: number;
  breakeven_point_monthly?: number;
  fixed_costs_total: number;
  variable_costs_total?: number;
  burn_rate: number;
  burn_rate_monthly?: number;
  /** null = empresa não está queimando caixa no mês */
  runway_months: number | null;
  payroll_to_revenue_percent: number;
  expenses_to_revenue_percent: number;
  costs_to_revenue_percent: number;
  cash_balance: number;
  /** Regime de caixa: recebido no mês */
  cash_in_month?: number;
  /** Regime de caixa: pago no mês (sem movimentações de sócios) */
  cash_out_month?: number;
  /** Recebido − pago no mês */
  cash_result_month?: number;
  accounts_receivable_total: number;
  accounts_payable_total: number;
  default_rate_percent: number;
  pmr_days?: number | null;
  pmp_days?: number | null;
  /** 0–100; null quando ainda não há lançamentos */
  health_score?: number | null;
}

// ============================================================================
// ASSISTENTE DE LANÇAMENTOS (Fases 1, 2 e 3)
// ============================================================================

export interface ClassificationRule {
  id: string;
  company_id: string;
  padrao: string;
  tipo: 'expense' | 'revenue';
  category_id: string;
  cost_center_id?: string | null;
  cost_nature?: 'FIXED' | 'VARIABLE' | string | null;
  payment_method?: StandardPaymentMethod | string | null;
  criado_por?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DuplicateMatchInfo {
  existingId: string;
  existingType: 'expense' | 'revenue';
  description: string;
  amount: number;
  date: string;
  status: string;
  reason: string;
}

export type AssistantEntryCardState = 'pendente' | 'lancado' | 'descartado' | 'desfeito';

export interface AssistantProposedEntry {
  tempId: string;
  kind: 'expense' | 'revenue';
  description: string;
  supplier?: string;
  client_id?: string;
  client_name?: string;
  product_id?: string;
  category_id: string;
  cost_center_id?: string;
  conta_bancaria_id?: string;
  amount: number;
  gross_amount?: number;
  tax_percent?: number;
  commission_percent?: number;
  other_deductions?: number;
  cost_nature?: 'FIXED' | 'VARIABLE';
  payment_method: StandardPaymentMethod;
  competence_date: string;
  due_date: string;
  paid_date?: string;
  received_date?: string;
  status: TransactionStatus;
  is_equity_movement?: boolean;
  notes?: string;
  anexo_url?: string | null;
  origem: TransactionOrigin;
  hash_deduplicacao?: string;
  document_masked?: string;
  invoice_number?: string;
  source_bank?: string;
  installment_label?: string;
  ai_suggested_category_id?: string;
  ai_suggested_cost_center_id?: string;
  matched_rule_id?: string;
  duplicate_warning?: DuplicateMatchInfo | null;
  duplicate_override?: boolean;
  duplicate_existing_id?: string;
  duplicate_existing_kind?: 'expense' | 'revenue';
  duplicate_existing_competence_date?: string;
  card_state?: AssistantEntryCardState;
  confirmed_id?: string;
  confirmed_at?: string;
  discarded?: boolean;
  undone_at?: string;
  rule_prompt_handled?: boolean;
  rule_saved?: boolean;
}

export interface StatementReviewRow {
  rowId: string;
  date: string;
  originalDescription: string;
  amount: number;
  direction: 'outflow' | 'inflow' | 'transfer';
  entryKind: 'expense' | 'revenue' | 'transfer';
  supplierOrClientName: string;
  client_id?: string;
  product_id?: string;
  category_id: string;
  cost_center_id?: string;
  cost_nature: 'FIXED' | 'VARIABLE';
  payment_method: StandardPaymentMethod;
  is_equity_movement: boolean;
  situation: 'novo' | 'ja_lancado' | 'precisa_atencao';
  situationReason?: string;
  matchedTransactionId?: string;
  matchedTransactionType?: 'expense' | 'revenue';
  matchedTransactionDescription?: string;
  matchedPendingSettlement?: boolean;
  actionMode: 'create' | 'settle' | 'ignore';
  selected: boolean;
  hash_deduplicacao: string;
  notes?: string;
  matched_rule_id?: string;
}

export interface StatementBatchSummary {
  bankAccountId: string;
  bankAccountName: string;
  fileName: string;
  fileFormat: 'OFX' | 'CSV' | 'PDF';
  anexoUrl?: string | null;
  openingBalance?: number | null;
  closingBalance?: number | null;
  balanceMismatchWarning?: string | null;
  detectedBankInfo?: {
    bank?: string;
    agency?: string;
    accountNumber?: string;
  };
  rows: StatementReviewRow[];
  processedAt?: string;
  processedStats?: {
    createdExpenses: number;
    createdRevenues: number;
    settledCount: number;
    totalOutflows: number;
    totalInflows: number;
    systemBalanceAfter: number;
    statementClosingBalance?: number | null;
    balanceDifference?: number | null;
  };
}

export interface AssistantMessagePayload {
  type: 'text_proposal' | 'receipt_proposal' | 'statement_review' | 'clarification' | 'info';
  entries?: AssistantProposedEntry[];
  statement?: StatementBatchSummary;
  retryable?: boolean;
  retryText?: string;
  errorCode?: string;
  attachmentMeta?: {
    path: string;
    fileName: string;
    mimeType: string;
    size: number;
  };
}

export interface AssistantMessageRecord {
  id: string;
  company_id: string;
  user_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  payload_json?: AssistantMessagePayload | null;
  attachment_url?: string | null;
  created_at: string;
}

