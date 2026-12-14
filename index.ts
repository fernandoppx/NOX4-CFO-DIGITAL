// @ts-nocheck
// ARQUIVO GERADO — não edite à mão. Regere com: npm run build:assistant-fn
// Fontes: src/types/index.ts, src/lib/assistantUtils.ts, src/server/assistantService.ts
//         e supabase/functions-src/assistant.ts
import { GoogleGenAI, Type } from 'npm:@google/genai@2.4.0';
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { AsyncLocalStorage } from 'node:async_hooks';

// ---- src/types/index.ts ----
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


// ---- src/lib/financialEngine.ts (normalizeTransactionStatus) ----
export function normalizeTransactionStatus(
  status?: string
): 'pending' | 'received' | 'paid' | 'overdue' | 'cancelled' {
  if (!status) return 'pending';
  const s = String(status).trim().toLowerCase();
  if (s === 'received' || s === 'recebido') return 'received';
  if (s === 'paid' || s === 'pago') return 'paid';
  if (s === 'overdue' || s === 'atrasado' || s === 'vencido') return 'overdue';
  if (s === 'cancelled' || s === 'cancelado') return 'cancelled';
  return 'pending';
}

// ---- src/lib/assistantUtils.ts ----

export const PAYMENT_METHOD_OPTIONS: Array<{ value: StandardPaymentMethod; label: string }> = [
  { value: 'pix', label: 'Pix' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'credit_card', label: 'Cartão de crédito' },
  { value: 'debit_card', label: 'Cartão de débito' },
  { value: 'wire_transfer', label: 'Transferência/TED' },
  { value: 'auto_debit', label: 'Débito automático' },
  { value: 'cash', label: 'Dinheiro' },
  { value: 'other', label: 'Outra' },
  { value: 'unspecified', label: 'Não informada' },
];

export const PAYMENT_METHOD_LABELS: Record<string, string> = PAYMENT_METHOD_OPTIONS.reduce(
  (acc, item) => {
    acc[item.value] = item.label;
    return acc;
  },
  {} as Record<string, string>
);

export function getPaymentMethodLabel(method?: string | null): string {
  if (!method) return 'Não informada';
  return PAYMENT_METHOD_LABELS[method] || method;
}

export function normalizePaymentMethod(raw?: string | null): StandardPaymentMethod {
  if (!raw) return 'unspecified';
  const s = raw.trim().toLowerCase();
  if (s === 'pix') return 'pix';
  if (s === 'boleto' || s.includes('boleto')) return 'boleto';
  if (s === 'credit_card' || s.includes('crédito') || s.includes('credito') || s === 'cartao') return 'credit_card';
  if (s === 'debit_card' || s === 'debit' || s.includes('débito') && !s.includes('autom')) return 'debit_card';
  if (s === 'auto_debit' || s.includes('débito autom') || s.includes('debito autom')) return 'auto_debit';
  if (s === 'wire_transfer' || s.includes('ted') || s.includes('doc') || s.includes('transfer')) return 'wire_transfer';
  if (s === 'cash' || s.includes('dinheiro') || s.includes('espécie')) return 'cash';
  if (s === 'other' || s === 'outra' || s === 'outro') return 'other';
  if (s === 'unspecified' || s.includes('não informada') || s.includes('nao informada')) return 'unspecified';
  return 'other';
}

/**
 * LGPD: Mascara CPF de pessoa física mantendo apenas os dígitos do meio (***.123.456-**).
 * Mantém CNPJs (14 dígitos) legíveis, pois são dados públicos empresariais.
 */
export function maskCpfLgpd(doc?: string | null): string {
  if (!doc) return '';
  const digits = doc.replace(/\D/g, '');
  if (digits.length === 11) {
    return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  }
  if (digits.length === 14) {
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  return doc;
}

/**
 * Scrub de qualquer CPF (com ou sem pontuação) encontrado dentro de textos/descrições.
 */
export function maskCpfsInText(text?: string | null): string {
  if (!text) return '';
  // Match formatted CPFs 000.000.000-00
  let masked = text.replace(/\b(\d{3})\.(\d{3})\.(\d{3})-(\d{2})\b/g, '***.$2.$3-**');
  // Match raw 11-digit CPFs (avoid matching 14-digit CNPJ or longer numbers)
  masked = masked.replace(/(?<!\d)(\d{3})(\d{3})(\d{3})(\d{2})(?!\d)/g, '***.$2.$3-**');
  return masked;
}

export function normalizeMatchText(text?: string | null): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Hash determinístico síncrono (compatível com Browser e Node) para deduplicação de lançamentos.
 */
export function computeDeduplicationHash(
  companyId: string,
  bankAccountId: string | null | undefined,
  date: string,
  amount: number,
  description: string
): string {
  const normalizedDesc = normalizeMatchText(description).slice(0, 80);
  const canonical = [
    companyId || 'org',
    bankAccountId || 'no_acc',
    (date || '').slice(0, 10),
    Math.abs(Number(amount) || 0).toFixed(2),
    normalizedDesc,
  ].join('|');

  // Dual 32-bit FNV-1a for 64-bit collision resistance
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `nox4_${part1}${part2}`;
}

export function diffDays(dateA?: string | null, dateB?: string | null): number {
  if (!dateA || !dateB) return 9999;
  const a = new Date(`${dateA.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${dateB.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 9999;
  return Math.abs(Math.round((a - b) / 86400000));
}

export function hasTextSimilarity(a?: string | null, b?: string | null): boolean {
  const na = normalizeMatchText(a);
  const nb = normalizeMatchText(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;

  const stopWords = new Set(['de', 'da', 'do', 'dos', 'das', 'para', 'com', 'pix', 'pag', 'pagamento', 'ltda', 'me', 'sa']);
  const tokensA = na.split(' ').filter((t) => t.length >= 3 && !stopWords.has(t));
  const tokensB = nb.split(' ').filter((t) => t.length >= 3 && !stopWords.has(t));
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setB = new Set(tokensB);
  const matches = tokensA.filter((t) => setB.has(t));
  return matches.length >= 1;
}

/**
 * Verifica duplicidade antes de confirmar lançamento (Fases 1 e 2):
 * Mesmo hash OU (mesmo valor + data dentro de ±2 dias + fornecedor/descrição parecido).
 */
export function findDuplicateMatchesForEntry(
  candidate: {
    kind: 'expense' | 'revenue';
    amount: number;
    date: string;
    supplierOrClient?: string;
    description: string;
    hash_deduplicacao?: string | null;
  },
  existingExpenses: Expense[],
  existingRevenues: Revenue[]
): DuplicateMatchInfo | null {
  const candAmount = Math.abs(Number(candidate.amount) || 0);
  if (candAmount <= 0) return null;

  if (candidate.kind === 'expense') {
    for (const exp of existingExpenses) {
      if (normalizeTransactionStatus(exp.status) === 'cancelled') continue;
      if (candidate.hash_deduplicacao && exp.hash_deduplicacao === candidate.hash_deduplicacao) {
        return {
          existingId: exp.id,
          existingType: 'expense',
          description: exp.description,
          amount: exp.amount,
          date: exp.paid_date || exp.due_date || exp.competence_date,
          status: exp.status,
          reason: 'Lançamento idêntico encontrado pelo código de deduplicação.',
        };
      }

      const sameAmount = Math.abs((exp.amount || 0) - candAmount) <= 0.01;
      const expDate = exp.paid_date || exp.due_date || exp.competence_date;
      const closeDate = diffDays(candidate.date, expDate) <= 2;
      const similar =
        hasTextSimilarity(candidate.supplierOrClient, exp.supplier) ||
        hasTextSimilarity(candidate.description, exp.description) ||
        hasTextSimilarity(candidate.supplierOrClient, exp.description);

      if (sameAmount && closeDate && similar) {
        return {
          existingId: exp.id,
          existingType: 'expense',
          description: exp.description,
          amount: exp.amount,
          date: expDate,
          status: exp.status,
          reason: `Já existe uma despesa semelhante de R$ ${exp.amount.toFixed(2)} em ${expDate}.`,
        };
      }
    }
  } else {
    for (const rev of existingRevenues) {
      if (normalizeTransactionStatus(rev.status) === 'cancelled') continue;
      if (candidate.hash_deduplicacao && rev.hash_deduplicacao === candidate.hash_deduplicacao) {
        return {
          existingId: rev.id,
          existingType: 'revenue',
          description: rev.description,
          amount: rev.net_amount ?? rev.gross_amount,
          date: rev.received_date || rev.due_date || rev.competence_date,
          status: rev.status,
          reason: 'Receita idêntica encontrada pelo código de deduplicação.',
        };
      }

      const revAmt = rev.gross_amount ?? rev.net_amount ?? 0;
      const sameAmount = Math.abs(revAmt - candAmount) <= 0.01 || Math.abs((rev.net_amount ?? 0) - candAmount) <= 0.01;
      const revDate = rev.received_date || rev.due_date || rev.competence_date;
      const closeDate = diffDays(candidate.date, revDate) <= 2;
      const similar =
        hasTextSimilarity(candidate.description, rev.description) ||
        hasTextSimilarity(candidate.supplierOrClient, rev.description);

      if (sameAmount && closeDate && similar) {
        return {
          existingId: rev.id,
          existingType: 'revenue',
          description: rev.description,
          amount: revAmt,
          date: revDate,
          status: rev.status,
          reason: `Já existe uma receita semelhante de R$ ${revAmt.toFixed(2)} em ${revDate}.`,
        };
      }
    }
  }

  return null;
}

export interface StatementMatchResult {
  matched: boolean;
  type?: 'expense' | 'revenue';
  id?: string;
  description?: string;
  isSettled: boolean;
  isPending: boolean;
  reason?: string;
}

/**
 * Conciliação de linha de extrato (Fase 3):
 * Verifica hash exato OU mesmo valor + data ±3 dias + conta igual ou vazia.
 */
export function findStatementMatchForRow(
  row: {
    date: string;
    amount: number;
    direction: 'outflow' | 'inflow' | 'transfer';
    hash_deduplicacao: string;
    bankAccountId: string;
  },
  existingExpenses: Expense[],
  existingRevenues: Revenue[]
): StatementMatchResult {
  const absAmount = Math.abs(row.amount);

  if (row.direction === 'outflow') {
    for (const exp of existingExpenses) {
      const st = normalizeTransactionStatus(exp.status);
      if (st === 'cancelled') continue;

      if (exp.hash_deduplicacao && exp.hash_deduplicacao === row.hash_deduplicacao) {
        return {
          matched: true,
          type: 'expense',
          id: exp.id,
          description: exp.description,
          isSettled: st === 'paid',
          isPending: st === 'pending' || st === 'overdue',
          reason: 'Hash idêntico já lançado',
        };
      }

      const sameAmount = Math.abs((exp.amount || 0) - absAmount) <= 0.01;
      const expDate = exp.paid_date || exp.due_date || exp.competence_date;
      const closeDate = diffDays(row.date, expDate) <= 3;
      const sameOrEmptyAccount = !exp.conta_bancaria_id || exp.conta_bancaria_id === row.bankAccountId;

      if (sameAmount && closeDate && sameOrEmptyAccount) {
        return {
          matched: true,
          type: 'expense',
          id: exp.id,
          description: exp.description,
          isSettled: st === 'paid',
          isPending: st === 'pending' || st === 'overdue',
          reason: st === 'paid'
            ? `Já pago em ${expDate} (${exp.description})`
            : `Título em aberto: "${exp.description}" (venc. ${exp.due_date})`,
        };
      }
    }
  } else if (row.direction === 'inflow') {
    for (const rev of existingRevenues) {
      const st = normalizeTransactionStatus(rev.status);
      if (st === 'cancelled') continue;

      if (rev.hash_deduplicacao && rev.hash_deduplicacao === row.hash_deduplicacao) {
        return {
          matched: true,
          type: 'revenue',
          id: rev.id,
          description: rev.description,
          isSettled: st === 'received',
          isPending: st === 'pending' || st === 'overdue',
          reason: 'Hash idêntico já lançado',
        };
      }

      const revAmt = rev.net_amount ?? rev.gross_amount ?? 0;
      const sameAmount =
        Math.abs(revAmt - absAmount) <= 0.01 || Math.abs((rev.gross_amount ?? 0) - absAmount) <= 0.01;
      const revDate = rev.received_date || rev.due_date || rev.competence_date;
      const closeDate = diffDays(row.date, revDate) <= 3;
      const sameOrEmptyAccount = !rev.conta_bancaria_id || rev.conta_bancaria_id === row.bankAccountId;

      if (sameAmount && closeDate && sameOrEmptyAccount) {
        return {
          matched: true,
          type: 'revenue',
          id: rev.id,
          description: rev.description,
          isSettled: st === 'received',
          isPending: st === 'pending' || st === 'overdue',
          reason: st === 'received'
            ? `Já recebido em ${revDate} (${rev.description})`
            : `Título a receber em aberto: "${rev.description}" (venc. ${rev.due_date})`,
        };
      }
    }
  }

  return { matched: false, isSettled: false, isPending: false };
}

/**
 * Busca regra aprendida de classificação pela empresa (prioriza padrão mais específico/longo).
 */
export function matchClassificationRule(
  text: string,
  rules: ClassificationRule[],
  tipo: 'expense' | 'revenue'
): ClassificationRule | null {
  const normText = normalizeMatchText(text);
  if (!normText || !rules.length) return null;

  const candidates = rules
    .filter((r) => r.tipo === tipo && r.padrao && r.category_id)
    .map((r) => ({ rule: r, normPattern: normalizeMatchText(r.padrao) }))
    .filter((item) => item.normPattern.length >= 2 && normText.includes(item.normPattern))
    .sort((a, b) => b.normPattern.length - a.normPattern.length);

  return candidates[0]?.rule || null;
}

/**
 * Adiciona N meses a uma data ISO YYYY-MM-DD preservando dia do mês (ajustado para fim do mês quando necessário).
 */
export function addMonthsISO(isoDate: string, monthsToAdd: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = Number(dStr);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) return isoDate;

  const targetMonth = new Date(Date.UTC(y, m + monthsToAdd, 1));
  const lastDay = new Date(
    Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDay);

  const yy = targetMonth.getUTCFullYear();
  const mm = String(targetMonth.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Expande compras parceladas ("6x de 800 no cartão") em N lançamentos futuros mensais.
 */
export function expandInstallments(
  base: AssistantProposedEntry,
  installmentCount: number,
  companyId: string
): AssistantProposedEntry[] {
  const count = Math.max(1, Math.min(48, Math.floor(installmentCount)));
  if (count <= 1) return [base];

  const baseDesc = base.description.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
  const startDate = base.due_date || base.competence_date;
  const result: AssistantProposedEntry[] = [];

  for (let i = 0; i < count; i++) {
    const due = addMonthsISO(startDate, i);
    const label = `(${i + 1}/${count})`;
    const description = `${baseDesc} ${label}`;
    const hash = computeDeduplicationHash(
      companyId,
      base.conta_bancaria_id,
      due,
      base.amount,
      description
    );
    result.push({
      ...base,
      tempId: `${base.tempId}_inst_${i + 1}`,
      description,
      competence_date: due,
      due_date: due,
      paid_date: undefined,
      status: 'pending',
      payment_method: base.payment_method === 'unspecified' ? 'credit_card' : base.payment_method,
      installment_label: label,
      hash_deduplicacao: hash,
      card_state: 'pendente',
    });
  }

  return result;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function getAssistantEntryCardState(
  entry: Pick<AssistantProposedEntry, 'card_state' | 'confirmed_id' | 'discarded'>
): AssistantEntryCardState {
  if (entry.card_state === 'desfeito') return 'desfeito';
  if (entry.card_state === 'lancado' || Boolean(entry.confirmed_id)) return 'lancado';
  if (entry.card_state === 'descartado' || Boolean(entry.discarded)) return 'descartado';
  return 'pendente';
}

export function isPendingCardStale(
  entry: Pick<AssistantProposedEntry, 'card_state' | 'confirmed_id' | 'discarded'>,
  messageCreatedAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (getAssistantEntryCardState(entry) !== 'pendente') return false;
  if (!messageCreatedAt) return false;
  const createdMs = new Date(messageCreatedAt).getTime();
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs > SEVEN_DAYS_MS;
}

export function sanitizeStorageFileName(fileName: string): string {
  const clean = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return clean.slice(-80) || 'arquivo';
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateAttachmentFile(
  file: File,
  mode: 'receipt' | 'statement'
): { valid: boolean; error?: string; detectedFormat?: 'IMAGE' | 'PDF' | 'OFX' | 'CSV' } {
  if (!file) {
    return { valid: false, error: 'Nenhum arquivo selecionado.' };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { valid: false, error: 'O arquivo ultrapassa o limite máximo de 10 MB.' };
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();

  if (mode === 'receipt') {
    if (mime === 'application/pdf' || ext === 'pdf') {
      return { valid: true, detectedFormat: 'PDF' };
    }
    if (
      ['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif'].includes(mime) ||
      ['jpg', 'jpeg', 'png', 'heic', 'heif'].includes(ext)
    ) {
      return { valid: true, detectedFormat: 'IMAGE' };
    }
    return {
      valid: false,
      error: 'Formato não aceito para comprovante. Envie foto (JPG, PNG, HEIC) ou PDF até 10 MB.',
    };
  }

  // statement mode
  if (ext === 'ofx' || mime.includes('ofx')) {
    return { valid: true, detectedFormat: 'OFX' };
  }
  if (ext === 'csv' || ext === 'txt' || mime === 'text/csv' || mime === 'text/plain') {
    return { valid: true, detectedFormat: 'CSV' };
  }
  if (ext === 'pdf' || mime === 'application/pdf') {
    return { valid: true, detectedFormat: 'PDF' };
  }

  return {
    valid: false,
    error: 'Formato de extrato inválido. Envie OFX, CSV ou PDF até 10 MB.',
  };
}

// ---- src/server/assistantService.ts ----

const MODEL_NAME = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_AI_TIMEOUT_MS = 30000;

export const AI_OVERLOAD_USER_MESSAGE =
  'A IA está sobrecarregada agora. Tente novamente em alguns segundos.';
export const AI_QUOTA_USER_MESSAGE =
  'O limite de uso da IA foi atingido. Tente mais tarde ou fale com o administrador.';

export type AiOverloadCode = 'AI_OVERLOAD' | 'AI_QUOTA';

export class AiOverloadError extends Error {
  public readonly statusCode = 503;
  public readonly retryable = true;
  public readonly code: AiOverloadCode;
  public readonly failedModels: string[];
  public readonly lastModelError?: string;
  constructor(
    message = AI_OVERLOAD_USER_MESSAGE,
    options?: {
      code?: AiOverloadCode;
      failedModels?: string[];
      lastModelError?: string;
    }
  ) {
    super(message);
    this.name = 'AiOverloadError';
    this.code = options?.code || 'AI_OVERLOAD';
    this.failedModels = options?.failedModels || [];
    this.lastModelError = options?.lastModelError;
  }
}

export function isQuotaRateLimitError(err: any): boolean {
  if (!err) return false;
  if (err instanceof AiOverloadError) return err.code === 'AI_QUOTA';
  const status = Number(err?.status ?? err?.statusCode ?? err?.code ?? err?.error?.code ?? 0);
  if (status === 429) return true;

  const rawMsg = String(err?.message || err || '').toLowerCase();
  return (
    rawMsg.includes('429') ||
    rawMsg.includes('resource_exhausted') ||
    rawMsg.includes('quota') ||
    rawMsg.includes('rate limit') ||
    rawMsg.includes('too many requests')
  );
}

export function isTransientAiError(err: any): boolean {
  if (!err) return false;
  if (err instanceof AiOverloadError) return true;
  if (isQuotaRateLimitError(err)) return true;
  const status = Number(err?.status ?? err?.statusCode ?? err?.code ?? err?.error?.code ?? 0);
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;

  const rawMsg = String(err?.message || err || '').toLowerCase();
  return (
    rawMsg.includes('503') ||
    rawMsg.includes('429') ||
    rawMsg.includes('high demand') ||
    rawMsg.includes('unavailable') ||
    rawMsg.includes('overloaded') ||
    rawMsg.includes('resource_exhausted') ||
    rawMsg.includes('timeout') ||
    rawMsg.includes('timed out') ||
    rawMsg.includes('aborted') ||
    rawMsg.includes('etimedout') ||
    rawMsg.includes('econnreset')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const MAX_429_RETRY_WAIT_MS = 2500;

function computeRetryWaitMs(err: any, configuredDelayMs: number): number {
  if (isQuotaRateLimitError(err)) {
    return Math.min(configuredDelayMs, MAX_429_RETRY_WAIT_MS);
  }
  return configuredDelayMs;
}

function formatErrorForLog(err: any): string {
  const status = err?.status ?? err?.statusCode ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || 'unknown error').slice(0, 240);
  return status ? `status=${status} ${msg}` : msg;
}


// ---------------------------------------------------------------------------
// Provedor Claude (Anthropic). Quando ANTHROPIC_API_KEY está configurada, o
// Claude é o modelo principal e o Gemini vira reserva. As chamadas continuam no
// formato do Gemini (contents/config/responseSchema); aqui elas são traduzidas
// para a Messages API, e a resposta volta no formato { text } que o resto do
// código já espera. Saída estruturada via ferramenta forçada (tool_choice).
//
// Ordem dos modelos (nomes trocáveis pelos Secrets do Supabase, sem mexer no código):
//   1) CLAUDE_MODEL           (padrão: Claude Haiku)  — todas as leituras;
//   2) CLAUDE_FALLBACK_MODEL  (padrão: Claude Sonnet) — só quando o Haiku falha
//                                ou devolve a leitura incompleta;
//   3) Gemini (GEMINI_MODEL / GEMINI_FALLBACK_MODEL)   — reserva final.
// ---------------------------------------------------------------------------
const DEFAULT_CLAUDE_MODEL = 'claude-haiku-5-5';
const DEFAULT_CLAUDE_FALLBACK_MODEL = 'claude-sonnet-5-5';
const CLAUDE_MIN_TIMEOUT_MS = 60000;

export function isClaudeConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export function claudeModelName(): string {
  return process.env.CLAUDE_MODEL?.trim() || DEFAULT_CLAUDE_MODEL;
}

/** Modelo Claude de reserva. Use "none" no secret para desligar a reserva. */
export function claudeFallbackModelName(): string | null {
  const raw = process.env.CLAUDE_FALLBACK_MODEL?.trim();
  if (raw && ['none', 'off', '0', 'false'].includes(raw.toLowerCase())) return null;
  const model = raw || DEFAULT_CLAUDE_FALLBACK_MODEL;
  return model === claudeModelName() ? null : model;
}

export function geminiSchemaToJsonSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  const out: any = {};
  const rawType = typeof schema.type === 'string' ? schema.type.toLowerCase() : undefined;
  if (rawType) out.type = schema.nullable ? [rawType, 'null'] : rawType;
  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  if (schema.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = geminiSchemaToJsonSchema(v);
    }
  }
  if (schema.items) out.items = geminiSchemaToJsonSchema(schema.items);
  if (Array.isArray(schema.required)) out.required = schema.required;
  return out;
}

function partToClaudeBlock(part: any): any | null {
  if (!part) return null;
  if (typeof part.text === 'string') return part.text ? { type: 'text', text: part.text } : null;
  const inline = part.inlineData;
  if (inline?.data) {
    const mime = String(inline.mimeType || '').toLowerCase();
    if (mime === 'application/pdf') {
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: inline.data } };
    }
    if (mime.startsWith('image/')) {
      return { type: 'image', source: { type: 'base64', media_type: mime, data: inline.data } };
    }
  }
  return null;
}

/** Converte contents do Gemini em messages do Claude (alternando user/assistant). */
export function geminiContentsToClaudeMessages(contents: any): any[] {
  const list = typeof contents === 'string'
    ? [{ role: 'user', parts: [{ text: contents }] }]
    : Array.isArray(contents) ? contents : [contents];
  const messages: any[] = [];
  for (const c of list) {
    const role = c?.role === 'model' || c?.role === 'assistant' ? 'assistant' : 'user';
    const parts = typeof c === 'string' ? [{ text: c }] : Array.isArray(c?.parts) ? c.parts : [];
    const blocks = parts.map(partToClaudeBlock).filter(Boolean);
    if (blocks.length === 0) continue;
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  }
  while (messages.length && messages[0].role !== 'user') messages.shift();
  return messages;
}


// ---------------------------------------------------------------------------
// Medição de consumo de IA. Cada chamada (Claude ou Gemini) registra tokens e
// custo estimado no coletor da requisição atual; a Edge Function grava no banco.
// ---------------------------------------------------------------------------
export interface AiUsageRecord {
  provider: 'claude' | 'gemini';
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const usageStore = new AsyncLocalStorage<AiUsageRecord[]>();

/** Executa fn coletando o consumo de IA em `sink` (preenchido mesmo se fn falhar). */
export function withAiUsageCollector<T>(sink: AiUsageRecord[], fn: () => Promise<T>): Promise<T> {
  return usageStore.run(sink, fn);
}

// Preço por 1 milhão de tokens em USD (tabela pública da Anthropic, dez/2026).
const CLAUDE_PRICES_PER_MTOK: Record<string, { input: number; output: number; longInput?: number; longOutput?: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, longInput: 0.5, longOutput: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
};

export function estimateClaudeCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = CLAUDE_PRICES_PER_MTOK[model] || CLAUDE_PRICES_PER_MTOK[DEFAULT_CLAUDE_FALLBACK_MODEL] // modelo desconhecido: estima pelo mais caro;
  const long = inputTokens > 100000 && price.longInput !== undefined;
  const inPrice = long ? price.longInput! : price.input;
  const outPrice = long ? price.longOutput! : price.output;
  return (inputTokens * inPrice + outputTokens * outPrice) / 1_000_000;
}

function recordAiUsage(rec: AiUsageRecord) {
  try {
    usageStore.getStore()?.push(rec);
  } catch {
    // medição nunca derruba o lançamento
  }
}

class ClaudeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Leitura incompleta do Claude (cortada por limite de tokens ou sem a resposta estruturada). */
export class ClaudeIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClaudeIncompleteError';
  }
}

async function callClaude(params: {
  contents: any;
  config?: any;
  timeoutMs: number;
  model?: string;
}): Promise<{ text: string }> {
  const config = params.config || {};
  const body: any = {
    model: params.model || claudeModelName(),
    max_tokens: Number(process.env.CLAUDE_MAX_TOKENS || 8192),
    messages: geminiContentsToClaudeMessages(params.contents),
  };
  if (config.systemInstruction) body.system = String(config.systemInstruction);
  const hasSchema = Boolean(config.responseSchema);
  if (hasSchema) {
    body.tools = [{
      name: 'responder',
      description: 'Devolve a resposta estruturada pedida.',
      input_schema: geminiSchemaToJsonSchema(config.responseSchema),
    }];
    body.tool_choice = { type: 'tool', name: 'responder' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(params.timeoutMs, CLAUDE_MIN_TIMEOUT_MS));
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': String(process.env.ANTHROPIC_API_KEY).trim(),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    if (!res.ok) {
      // 529 = sobrecarga da Anthropic; tratamos como 503 para cair no fluxo de reserva.
      const status = res.status === 529 ? 503 : res.status;
      throw new ClaudeApiError(status, `Claude HTTP ${res.status}: ${raw.slice(0, 300)}`);
    }
    const data = JSON.parse(raw);
    const u = data?.usage || {};
    const inputTokens =
      Number(u.input_tokens || 0) + Number(u.cache_creation_input_tokens || 0) + Number(u.cache_read_input_tokens || 0);
    const outputTokens = Number(u.output_tokens || 0);
    recordAiUsage({
      provider: 'claude',
      model: body.model,
      inputTokens,
      outputTokens,
      costUsd: estimateClaudeCostUsd(body.model, inputTokens, outputTokens),
    });
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    if (data?.stop_reason === 'max_tokens') {
      throw new ClaudeIncompleteError(`Claude "${body.model}" cortou a resposta (limite de tokens).`);
    }
    if (hasSchema) {
      const tool = blocks.find((b) => b?.type === 'tool_use');
      if (!tool) throw new ClaudeIncompleteError('Claude não devolveu a resposta estruturada.');
      return { text: JSON.stringify(tool.input ?? {}) };
    }
    return { text: blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('') };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw new Error('AI_TIMEOUT_CLAUDE');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithTimeout(
  ai: GoogleGenAI,
  params: { model: string; contents: any; config?: any },
  timeoutMs: number
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('AI_TIMEOUT_30S'));
    }, timeoutMs);
  });

  try {
    const callPromise = ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config: {
        ...(params.config || {}),
        abortSignal: controller.signal,
      },
    });
    const res: any = await Promise.race([callPromise, timeoutPromise]);
    const um = res?.usageMetadata || {};
    recordAiUsage({
      provider: 'gemini',
      model: params.model,
      inputTokens: Number(um.promptTokenCount || 0),
      outputTokens: Number(um.candidatesTokenCount || 0) + Number(um.thoughtsTokenCount || 0),
      costUsd: 0, // plano gratuito do Gemini
    });
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function callGeminiWithResilience(params: {
  ai: GoogleGenAI;
  primaryModel?: string;
  contents: any;
  config?: any;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  fallbackRetryDelaysMs?: number[];
  onModelUsed?: (meta: { model: string; tier: 'principal' | 'fallback' }) => void;
}) {
  const primaryModel = (params.primaryModel || MODEL_NAME).trim() || MODEL_NAME;
  const fallbackModel = (process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL);
  const timeoutMs = params.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const retryDelays = params.retryDelaysMs ?? [1500, 3000]; // até 2 novas tentativas com espera crescente
  const fallbackDelays = params.fallbackRetryDelaysMs ?? [1500];

  let lastError: any = null;
  const failedModels = new Set<string>();
  const attemptErrors: any[] = [];

  // Claude como principal quando configurado: Haiku -> Sonnet -> Gemini.
  if (isClaudeConfigured()) {
    const claudeChain: Array<{ model: string; tier: 'principal' | 'fallback'; delays: number[] }> = [
      { model: claudeModelName(), tier: 'principal', delays: [1500] },
    ];
    const claudeFallback = claudeFallbackModelName();
    if (claudeFallback) claudeChain.push({ model: claudeFallback, tier: 'fallback', delays: [] });

    chain: for (const step of claudeChain) {
      for (let attempt = 0; attempt <= step.delays.length; attempt++) {
        try {
          const res = await callClaude({
            contents: params.contents,
            config: params.config,
            timeoutMs,
            model: step.model,
          });
          params.onModelUsed?.({ model: step.model, tier: step.tier });
          return res as any;
        } catch (err: any) {
          lastError = err;
          attemptErrors.push(err);
          failedModels.add(step.model);
          console.warn(
            `[Assistant AI] Claude "${step.model}" falhou (tentativa ${attempt + 1}/${step.delays.length + 1}): ${formatErrorForLog(err)}`
          );
          // Chave inválida ou sem permissão: o outro modelo Claude falharia igual; vai direto para o Gemini.
          if (err instanceof ClaudeApiError && (err.status === 401 || err.status === 403)) break chain;
          const transient = isTransientAiError(err) || err?.message === 'AI_TIMEOUT_CLAUDE';
          // Leitura incompleta ou erro não transitório: passa para o próximo modelo sem repetir.
          if (!transient) break;
          if (attempt < step.delays.length) await sleepMs(step.delays[attempt]);
        }
      }
    }
    if (!params.ai) {
      throw new AiOverloadError(AI_OVERLOAD_USER_MESSAGE, {
        code: 'AI_OVERLOAD',
        failedModels: Array.from(failedModels),
        lastModelError: formatErrorForLog(lastError),
      });
    }
    console.warn('[Assistant AI] Claude indisponível; usando Gemini como reserva final.');
  }

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      const res = await generateWithTimeout(
        params.ai,
        { model: primaryModel, contents: params.contents, config: params.config },
        timeoutMs
      );
      params.onModelUsed?.({ model: primaryModel, tier: 'principal' });
      return res;
    } catch (err: any) {
      lastError = err;
      attemptErrors.push(err);
      failedModels.add(primaryModel);
      console.warn(
        `[Assistant AI] Modelo principal "${primaryModel}" falhou (tentativa ${attempt + 1}/${
          retryDelays.length + 1
        }): ${formatErrorForLog(err)}`
      );
      if (!isTransientAiError(err)) {
        throw err;
      }
      if (attempt < retryDelays.length) {
        await sleepMs(computeRetryWaitMs(err, retryDelays[attempt]));
      }
    }
  }

  // Fallback para modelo alternativo estável configurável por GEMINI_FALLBACK_MODEL
  if (fallbackModel && fallbackModel !== primaryModel) {
    console.warn(
      `[Assistant AI] Modelo principal "${primaryModel}" esgotou tentativas; tentando modelo fallback "${fallbackModel}".`
    );
    for (let attempt = 0; attempt <= fallbackDelays.length; attempt++) {
      try {
        const res = await generateWithTimeout(
          params.ai,
          { model: fallbackModel, contents: params.contents, config: params.config },
          timeoutMs
        );
        console.info(
          `[Assistant AI] Modelo fallback "${fallbackModel}" respondeu com sucesso na tentativa ${attempt + 1}.`
        );
        params.onModelUsed?.({ model: fallbackModel, tier: 'fallback' });
        return res;
      } catch (err: any) {
        lastError = err;
        attemptErrors.push(err);
        failedModels.add(fallbackModel);
        console.warn(
          `[Assistant AI] Modelo fallback "${fallbackModel}" falhou (tentativa ${attempt + 1}/${
            fallbackDelays.length + 1
          }): ${formatErrorForLog(err)}`
        );
        if (!isTransientAiError(err)) {
          throw err;
        }
        if (attempt < fallbackDelays.length) {
          await sleepMs(computeRetryWaitMs(err, fallbackDelays[attempt]));
        }
      }
    }
  } else {
    console.warn(
      `[Assistant AI] Modelo fallback "${fallbackModel}" não foi acionado pois coincide com o modelo principal "${primaryModel}".`
    );
  }

  if (isTransientAiError(lastError)) {
    const failedList = Array.from(failedModels);
    const lastErrSummary = formatErrorForLog(lastError);
    const allQuotaErrors =
      attemptErrors.length > 0 && attemptErrors.every((e) => isQuotaRateLimitError(e));
    const code: AiOverloadCode = allQuotaErrors ? 'AI_QUOTA' : 'AI_OVERLOAD';
    const userMsg = allQuotaErrors ? AI_QUOTA_USER_MESSAGE : AI_OVERLOAD_USER_MESSAGE;

    console.error(
      `[Assistant AI] AiOverloadError (${code}): todos os modelos falharam [${failedList.join(' -> ')}]. Último erro: ${lastErrSummary}`
    );
    throw new AiOverloadError(userMsg, {
      code,
      failedModels: failedList,
      lastModelError: lastErrSummary,
    });
  }
  throw lastError;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val?: string | null): val is string {
  return Boolean(val && UUID_REGEX.test(val.trim()));
}

let cachedAI: GoogleGenAI | null = null;
export function getAIClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    // Com o Claude configurado o Gemini é opcional (só reserva).
    if (isClaudeConfigured()) return null as unknown as GoogleGenAI;
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  if (!cachedAI) {
    cachedAI = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAI;
}

export interface AuthenticatedOrgContext {
  userId: string;
  userRole: 'owner' | 'finance';
  companyId: string;
  supabase: SupabaseClient;
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  costCenters: CostCenter[];
  clients: Client[];
  products: Product[];
  bankAccounts: BankAccount[];
  rules: ClassificationRule[];
  recentSuppliers: Array<{ supplier: string; category_id: string; cost_center_id?: string | null }>;
}

/**
 * Valida sessão Supabase Auth do usuário, verifica vínculo com a organização ativa
 * e garante que o papel seja 'owner' ou 'finance' ('viewer' é bloqueado no servidor).
 */
export async function authenticateAndLoadOrgContext(
  authHeader: string | undefined,
  companyId: string
): Promise<{ ok: true; context: AuthenticatedOrgContext } | { ok: false; status: number; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sessão não autenticada.' };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Token de autenticação inválido.' };
  }

  if (!isValidUuid(companyId)) {
    return { ok: false, status: 400, error: 'Identificador da empresa inválido.' };
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseAnonKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, status: 500, error: 'Configuração do Supabase ausente no servidor.' };
  }

  const userSupabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: userData, error: authError } = await userSupabase.auth.getUser(token);
  if (authError || !userData?.user?.id) {
    return { ok: false, status: 401, error: 'Sessão expirada ou inválida. Faça login novamente.' };
  }

  const userId = userData.user.id;

  // Verifica vínculo e papel na organização ativa (respeitando RLS)
  const { data: memberRow, error: memberError } = await userSupabase
    .from('organization_members')
    .select('role')
    .eq('organization_id', companyId)
    .eq('user_id', userId)
    .maybeSingle();

  if (memberError || !memberRow) {
    return {
      ok: false,
      status: 403,
      error: 'Você não pertence à empresa ativa selecionada.',
    };
  }

  const normalizedRole = String(memberRow.role || '').toLowerCase();
  if (normalizedRole !== 'owner' && normalizedRole !== 'finance') {
    return {
      ok: false,
      status: 403,
      error:
        'Perfil Visualizador possui acesso apenas de leitura. Somente Proprietário ou Financeiro podem registrar lançamentos.',
    };
  }

  // Carrega dados reais da empresa sob RLS
  const [
    expCatsRes,
    revCatsRes,
    costCentersRes,
    clientsRes,
    productsRes,
    bankAccountsRes,
    rulesRes,
    recentExpRes,
  ] = await Promise.all([
    userSupabase.from('expense_categories').select('*').eq('company_id', companyId),
    userSupabase.from('revenue_categories').select('*').eq('company_id', companyId),
    userSupabase.from('cost_centers').select('*').eq('company_id', companyId),
    userSupabase.from('clients').select('id, company_id, name, document, status').eq('company_id', companyId),
    userSupabase.from('products').select('id, company_id, name, type, price, active').eq('company_id', companyId),
    userSupabase.from('bank_accounts').select('*').eq('company_id', companyId),
    userSupabase.from('regras_classificacao').select('*').eq('company_id', companyId),
    userSupabase
      .from('expenses')
      .select('supplier, category_id, cost_center_id')
      .eq('company_id', companyId)
      .not('supplier', 'is', null)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  const expenseCategories = ((expCatsRes.data as ExpenseCategory[]) || []).filter((c) => c.active !== false);
  const revenueCategories = ((revCatsRes.data as RevenueCategory[]) || []).filter((c) => c.active !== false);
  const costCenters = ((costCentersRes.data as CostCenter[]) || []).filter((c) => c.active !== false);
  const clients = (clientsRes.data as Client[]) || [];
  const products = (productsRes.data as Product[]) || [];
  const bankAccounts = bankAccountsRes.error ? [] : ((bankAccountsRes.data as BankAccount[]) || []);
  const rules = rulesRes.error ? [] : ((rulesRes.data as ClassificationRule[]) || []);

  const seenSuppliers = new Set<string>();
  const recentSuppliers: Array<{ supplier: string; category_id: string; cost_center_id?: string | null }> = [];
  if (!recentExpRes.error && Array.isArray(recentExpRes.data)) {
    for (const row of recentExpRes.data as any[]) {
      const sup = String(row.supplier || '').trim();
      if (sup && !seenSuppliers.has(sup.toLowerCase())) {
        seenSuppliers.add(sup.toLowerCase());
        recentSuppliers.push({
          supplier: sup,
          category_id: row.category_id,
          cost_center_id: row.cost_center_id,
        });
      }
    }
  }

  return {
    ok: true,
    context: {
      userId,
      userRole: normalizedRole as 'owner' | 'finance',
      companyId,
      supabase: userSupabase,
      expenseCategories,
      revenueCategories,
      costCenters,
      clients,
      products,
      bankAccounts,
      rules,
      recentSuppliers: recentSuppliers.slice(0, 15),
    },
  };
}

/**
 * Verificação de sessão + papel para rotas /api/cfo-ai/*.
 * Se companyId for informado, delega para authenticateAndLoadOrgContext;
 * caso contrário, exige token JWT válido e papel owner/finance em alguma organização do usuário.
 */
export async function authenticateCfoAiSession(
  authHeader: string | undefined,
  companyId?: string
): Promise<{ ok: true; userId: string } | { ok: false; status: number; error: string }> {
  if (companyId && isValidUuid(companyId)) {
    const res = await authenticateAndLoadOrgContext(authHeader, companyId);
    if (!('context' in res)) {
      return res;
    }
    return { ok: true, userId: res.context.userId };
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sessão não autenticada.' };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Token de autenticação inválido.' };
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseAnonKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, status: 500, error: 'Configuração do Supabase ausente no servidor.' };
  }

  const userSupabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: authError } = await userSupabase.auth.getUser(token);
  if (authError || !userData?.user?.id) {
    return { ok: false, status: 401, error: 'Sessão expirada ou inválida. Faça login novamente.' };
  }

  const { data: memberships, error: memberError } = await userSupabase
    .from('organization_members')
    .select('role')
    .eq('user_id', userData.user.id);

  if (memberError || !Array.isArray(memberships) || memberships.length === 0) {
    return { ok: false, status: 403, error: 'Você não pertence a nenhuma empresa cadastrada.' };
  }

  const hasWriteRole = memberships.some((m: any) => {
    const r = String(m?.role || '').toLowerCase();
    return r === 'owner' || r === 'finance';
  });

  if (!hasWriteRole) {
    return {
      ok: false,
      status: 403,
      error: 'Perfil Visualizador não tem permissão para executar esta operação.',
    };
  }

  return { ok: true, userId: userData.user.id };
}

function buildContextPromptBlock(ctx: AuthenticatedOrgContext, todayIso: string): string {
  const expCats = ctx.expenseCategories.map((c) => ({
    id: c.id,
    name: c.name,
    group: c.group,
    nature: c.type,
  }));
  const revCats = ctx.revenueCategories.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
  }));
  const ccs = ctx.costCenters.map((c) => ({ id: c.id, name: c.name, code: c.code }));
  const cls = ctx.clients.map((c) => ({ id: c.id, name: c.name }));
  const prods = ctx.products.map((p) => ({ id: p.id, name: p.name }));
  const banks = ctx.bankAccounts
    .filter((b) => b.active !== false)
    .map((b) => ({
      id: b.id,
      name: b.name,
      bank: b.bank,
      account_number: b.account_number,
    }));
  const rules = ctx.rules.map((r) => ({
    padrao: r.padrao,
    tipo: r.tipo,
    category_id: r.category_id,
    cost_center_id: r.cost_center_id,
    cost_nature: r.cost_nature,
    payment_method: r.payment_method,
  }));

  return `
DATA DE HOJE (REFERÊNCIA): ${todayIso}

CATEGORIAS DE DESPESA DA EMPRESA (use estritamente estes UUIDs para kind="expense"):
${JSON.stringify(expCats)}

CATEGORIAS DE RECEITA DA EMPRESA (use estritamente estes UUIDs para kind="revenue"):
${JSON.stringify(revCats)}

CENTROS DE RESULTADO:
${JSON.stringify(ccs)}

CLIENTES CADASTRADOS:
${JSON.stringify(cls)}

PRODUTOS/SERVIÇOS CADASTRADOS:
${JSON.stringify(prods)}

CONTAS BANCÁRIAS DA EMPRESA:
${JSON.stringify(banks)}

REGRAS APRENDIDAS DA EMPRESA (PRIORIDADE MÁXIMA quando o padrão bater com fornecedor/descrição):
${JSON.stringify(rules)}

HISTÓRICO RECENTE DE FORNECEDORES:
${JSON.stringify(ctx.recentSuppliers)}
`;
}

export function normalizeTextForMatching(val?: string | null): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeCategoryId(params: {
  proposedId?: string | null;
  proposedName?: string | null;
  kind: 'expense' | 'revenue';
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  rules: ClassificationRule[];
  textForRule: string;
  modelMeta?: { model: string; tier: 'principal' | 'fallback' };
  companyId?: string;
}): { categoryId: string; matchedRuleId?: string; matchedByName?: boolean } {
  const validList =
    params.kind === 'expense' ? params.expenseCategories : params.revenueCategories;

  // 1. Regra aprendida tem prioridade quando fornecedor/descrição bate
  const rule = matchClassificationRule(params.textForRule, params.rules, params.kind);
  if (rule && validList.some((c) => c.id === rule.category_id)) {
    return { categoryId: rule.category_id, matchedRuleId: rule.id };
  }

  // 2. UUID exato presente na lista da empresa
  const rawId = typeof params.proposedId === 'string' ? params.proposedId.trim() : '';
  if (rawId && validList.some((c) => c.id === rawId)) {
    return { categoryId: rawId };
  }

  const modelLabel = `${params.modelMeta?.model || MODEL_NAME} (${params.modelMeta?.tier || 'principal'})`;
  if (rawId) {
    console.warn(
      `[Assistant] IA retornou category_id inválido "${rawId}" | kind=${params.kind} | company=${params.companyId || 'n/a'} | modelo=${modelLabel} | category_name="${params.proposedName || ''}"`
    );
  }

  // 3. Tenta casar pelo nome (sem acento, case-insensitive) usando category_name ou o próprio proposedId
  const candidateNames = [params.proposedName, rawId].filter(
    (n): n is string => Boolean(n && n.trim())
  );
  for (const candidate of candidateNames) {
    const normCandidate = normalizeTextForMatching(candidate);
    if (!normCandidate) continue;

    const exact = validList.find((c) => normalizeTextForMatching(c.name) === normCandidate);
    if (exact) {
      return { categoryId: exact.id, matchedByName: true };
    }

    if (normCandidate.length >= 4) {
      const partials = validList.filter((c) => {
        const normCat = normalizeTextForMatching(c.name);
        return normCat.includes(normCandidate) || normCandidate.includes(normCat);
      });
      if (partials.length === 1) {
        return { categoryId: partials[0].id, matchedByName: true };
      }
    }
  }

  if (!rawId) {
    console.warn(
      `[Assistant] IA não retornou category_id nem category_name válido | kind=${params.kind} | company=${params.companyId || 'n/a'} | modelo=${modelLabel} | category_name="${params.proposedName || ''}"`
    );
  }

  // Nunca usar validList[0] como fallback silencioso
  return { categoryId: '' };
}

export function sanitizeCostCenterId(params: {
  proposedId?: string | null;
  costCenters: CostCenter[];
  modelMeta?: { model: string; tier: 'principal' | 'fallback' };
  companyId?: string;
}): string | undefined {
  const raw = typeof params.proposedId === 'string' ? params.proposedId.trim() : '';
  if (!raw) return undefined;

  const byId = params.costCenters.find((c) => c.id === raw);
  if (byId) return byId.id;

  const modelLabel = `${params.modelMeta?.model || MODEL_NAME} (${params.modelMeta?.tier || 'principal'})`;
  console.warn(
    `[Assistant] IA retornou cost_center_id inválido "${raw}" | company=${params.companyId || 'n/a'} | modelo=${modelLabel}`
  );

  const normRaw = normalizeTextForMatching(raw);
  if (normRaw) {
    const byName = params.costCenters.find(
      (c) =>
        normalizeTextForMatching(c.name) === normRaw ||
        (c.code && normalizeTextForMatching(c.code) === normRaw)
    );
    if (byName) return byName.id;
  }

  return undefined;
}

export function sanitizeBankAccountId(params: {
  proposedId?: string | null;
  bankAccounts: BankAccount[];
  modelMeta?: { model: string; tier: 'principal' | 'fallback' };
  companyId?: string;
}): string | undefined {
  const activeBanks = params.bankAccounts.filter((b) => b.active !== false);
  const raw = typeof params.proposedId === 'string' ? params.proposedId.trim() : '';

  if (raw) {
    const byId = activeBanks.find((b) => b.id === raw);
    if (byId) return byId.id;

    const modelLabel = `${params.modelMeta?.model || MODEL_NAME} (${params.modelMeta?.tier || 'principal'})`;
    console.warn(
      `[Assistant] IA retornou conta_bancaria_id inválido "${raw}" | company=${params.companyId || 'n/a'} | modelo=${modelLabel}`
    );

    const normRaw = normalizeTextForMatching(raw);
    if (normRaw) {
      const byName = activeBanks.find(
        (b) =>
          normalizeTextForMatching(b.name) === normRaw ||
          (b.bank && normalizeTextForMatching(b.bank) === normRaw)
      );
      if (byName) return byName.id;
    }
  }

  return activeBanks.length === 1 ? activeBanks[0].id : undefined;
}

function sanitizeOptionalUuid<T extends { id: string }>(
  proposedId: string | undefined | null,
  list: T[]
): string | undefined {
  if (!proposedId) return undefined;
  return list.some((item) => item.id === proposedId) ? proposedId : undefined;
}

/**
 * Rede de segurança para o texto mostrado ao usuário: troca códigos internos em inglês
 * que a IA às vezes repete ("pagamento via unspecified") pelos termos em português.
 */
export function translateInternalCodes(text: string): string {
  const map: Array<[RegExp, string]> = [
    [/\bpagamento\s+(?:via|com|por|em)\s+unspecified\b/gi, 'forma de pagamento não informada'],
    [/\b(?:via|com|por|em)\s+unspecified\b/gi, 'sem forma de pagamento informada'],
    [/\bunspecified\b/gi, 'não informada'],
    [/\bcredit_card\b/gi, 'cartão de crédito'],
    [/\bdebit_card\b/gi, 'cartão de débito'],
    [/\bwire_transfer\b/gi, 'transferência'],
    [/\bauto_debit\b/gi, 'débito automático'],
    [/\bcash\b/gi, 'dinheiro'],
    [/\bstatus\s+(?:"|')?paid(?:"|')?/gi, 'status pago'],
    [/\bstatus\s+(?:"|')?pending(?:"|')?/gi, 'status a pagar'],
    [/\bstatus\s+(?:"|')?received(?:"|')?/gi, 'status recebido'],
    [/\(paid\)/gi, ''],
    [/\(pending\)/gi, ''],
    [/\bFIXED\b/g, 'fixo'],
    [/\bVARIABLE\b/g, 'variável'],
  ];
  let out = text || '';
  for (const [re, rep] of map) out = out.replace(re, rep);
  return out.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim();
}

/**
 * Garante preservação de prefixos, códigos e identificadores digitados antes do verbo de ação
 * (ex: "TESTE CLAUDE paguei 350 de freelancer" -> preserva "TESTE CLAUDE").
 */
export function preserveUserPrefixesInDescription(
  originalMessage: string,
  aiDescription: string
): string {
  const msg = (originalMessage || '').trim();
  const desc = (aiDescription || '').trim();
  if (!msg || !desc) return desc || 'Lançamento';

  // Respostas de acompanhamento ("CONFIRMO", "sim", "débito", nome de categoria) não trazem
  // o valor do lançamento: a descrição vem do pedido original no histórico e nada desta
  // mensagem deve virar prefixo (ex.: evitava "CONFIRMO - GASOLINA").
  if (!/\d/.test(msg)) return desc;

  // Verifica prefixo antes de verbos/palavras de lançamento comuns
  const verbMatch = msg.match(
    /^(.+?)\s+(?:paguei|pago|gastei|comprei|recebi|faturei|transferi|pix|boleto|lança(?:r)?|registrar?)\b/i
  );
  if (verbMatch && verbMatch[1]) {
    const prefix = verbMatch[1].trim().replace(/[-:–—]+$/, '').trim();
    const isJustNoise = /^(hoje|ontem|amanhã|dia\s+\d+|eu|nós|aqui|por\s+favor|pfv|r\$|\d+[\d.,]*)$/i.test(
      prefix
    );
    if (
      prefix.length >= 2 &&
      prefix.length <= 60 &&
      !isJustNoise &&
      !desc.toLowerCase().includes(prefix.toLowerCase())
    ) {
      return `${prefix} - ${desc}`;
    }
  }

  // Tokens em CAIXA ALTA ou códigos alfanuméricos (ex: NF-123, PROJ_X).
  // Unicode-aware: "DÉBITO" não pode virar o token "BITO".
  // Se o usuário escreve a mensagem inteira em maiúsculas, palavras em caixa alta não são
  // códigos (ex: "40 REAIS GASOLINA HOJE"); aí só valem códigos com número ou separador.
  const letters = msg.match(/\p{L}/gu) || [];
  const upper = msg.match(/\p{Lu}/gu) || [];
  const mostlyUppercase = letters.length >= 6 && upper.length / letters.length > 0.6;
  const tokenRegex = mostlyUppercase
    ? /(?<![\p{L}\p{N}_-])(?:[\p{Lu}\p{N}]+[-_/][\p{Lu}\p{N}_-]+)(?![\p{L}\p{N}_-])/gu
    : /(?<![\p{L}\p{N}_-])(?:\p{Lu}{3,}|[\p{Lu}\p{N}]+[-_/][\p{Lu}\p{N}_-]+)(?![\p{L}\p{N}_-])/gu;
  const codeTokens = msg.match(tokenRegex) || [];
  const ignoredCodes = new Set([
    'PIX', 'TED', 'DOC', 'BOLETO', 'NF', 'CNPJ', 'CPF', 'DRE', 'BRL', 'NOX4',
    'REAIS', 'HOJE', 'ONTEM', 'SIM', 'NÃO', 'NAO', 'OK', 'CONFIRMO', 'CONFIRMA', 'CONFIRMADO',
    'PAGO', 'PAGA', 'PAGUEI', 'DÉBITO', 'DEBITO', 'CRÉDITO', 'CREDITO', 'CARTÃO', 'CARTAO',
  ]);
  const missingCodes = codeTokens.filter(
    (tok) => !ignoredCodes.has(tok) && !desc.toLowerCase().includes(tok.toLowerCase())
  );

  if (missingCodes.length > 0) {
    return `${missingCodes.join(' ')} - ${desc}`;
  }

  return desc;
}

const PROPOSED_ENTRY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    kind: { type: Type.STRING, description: '"expense" ou "revenue"' },
    description: { type: Type.STRING },
    supplier: { type: Type.STRING, nullable: true },
    client_id: { type: Type.STRING, nullable: true },
    product_id: { type: Type.STRING, nullable: true },
    category_id: { type: Type.STRING, nullable: true },
    category_name: {
      type: Type.STRING,
      nullable: true,
      description: 'Nome exato da categoria escolhida no Plano de Contas da empresa',
    },
    cost_center_id: { type: Type.STRING, nullable: true },
    conta_bancaria_id: { type: Type.STRING, nullable: true },
    amount: { type: Type.NUMBER },
    cost_nature: { type: Type.STRING, description: '"FIXED" ou "VARIABLE"' },
    payment_method: {
      type: Type.STRING,
      description:
        'Um de: pix, boleto, credit_card, debit_card, wire_transfer, auto_debit, cash, other, unspecified',
    },
    competence_date: { type: Type.STRING, description: 'YYYY-MM-DD' },
    due_date: { type: Type.STRING, description: 'YYYY-MM-DD' },
    paid_date: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD se status for paid' },
    received_date: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD se status for received' },
    status: { type: Type.STRING, description: '"paid", "pending", "overdue", "received" ou "cancelled"' },
    is_equity_movement: { type: Type.BOOLEAN },
    installment_count: { type: Type.INTEGER, nullable: true, description: 'Número de parcelas se compra parcelada (ex: 6)' },
    notes: { type: Type.STRING, nullable: true },
  },
  required: [
    'kind',
    'description',
    'amount',
    'cost_nature',
    'payment_method',
    'competence_date',
    'due_date',
    'status',
    'is_equity_movement',
  ],
};

// ============================================================================
// FASE 1: INTERPRETAÇÃO DE TEXTO LIVRE
// ============================================================================
export async function handleInterpretText(params: {
  ctx: AuthenticatedOrgContext;
  message: string;
  history?: Array<{ role: string; content: string }>;
  todayDate?: string;
}) {
  const { ctx, message, history = [], todayDate } = params;
  const todayIso = (todayDate && /^\d{4}-\d{2}-\d{2}$/.test(todayDate))
    ? todayDate
    : new Date().toISOString().slice(0, 10);

  if (ctx.expenseCategories.length === 0 && ctx.revenueCategories.length === 0) {
    return {
      reply:
        'Esta empresa ainda não possui categorias cadastradas no Plano de Contas DRE. Cadastre ao menos uma categoria em Configurações > Plano de Contas DRE antes de lançar.',
      needsClarification: true,
      entries: [] as AssistantProposedEntry[],
    };
  }

  const systemInstruction = `Você é o Assistente de Lançamentos do sistema financeiro NOX4.
Responda SEMPRE em português do Brasil, de forma curta e direta.

REGRAS CRÍTICAS E OBRIGATÓRIAS:
1. NUNCA INVENTAR DADOS. Se faltar valor, data ambígua ou informação essencial que não dê para deduzir com segurança, defina needsClarification=true, entries=[] e pergunte no campo "reply". Valor monetário NUNCA é estimado.
2. Entender formatos brasileiros: "1.250,50", "R$ 1250", "1,2k" (1200), "350 reais".
3. Entender datas relativas: "hoje" (${todayIso}), "ontem", "dia 5", "05/11", "semana passada". Se a data for ambígua (ex: "semana passada" sem dia específico, ou "dia 5" quando não fica claro o mês), peça confirmação em "reply" com needsClarification=true.
4. Data padrão: se o usuário não mencionar data específica e não houver ambiguidade (ex: "Paguei 350 de freelancer no Pix"), use hoje (${todayIso}) para competência e vencimento.
5. Status padrão: "paid" quando o texto indicar pagamento realizado ("paguei", "no Pix", "debitou", "transferi", "comprovante") ou "received" se for entrada recebida; "pending" quando indicar futuro ("vence dia...", "boleto a pagar", "parcelado", "a receber").
6. Múltiplos gastos na mesma mensagem (ex: "uber 32 e almoço 85"): retorne múltiplos itens em "entries".
7. Compras parceladas (ex: "comprei notebook 6x de 800 no cartão"): retorne 1 item com amount=800 (valor da parcela), installment_count=6, status="pending", payment_method="credit_card", description="Notebook" (o sistema expandirá as 6 parcelas mensais). Se o usuário disser "6x total 4800", divida corretamente (4800/6 = 800 por parcela). Se houver dúvida se o valor é total ou da parcela, pergunte antes.
8. Movimentação de sócios: se mencionar "retirada de sócio", "distribuição de lucros", "dividendos" ou "empréstimo de sócio", marque is_equity_movement=true.
9. Use EXCLUSIVAMENTE UUIDs reais listados no contexto abaixo para category_id, cost_center_id, client_id, product_id e conta_bancaria_id, e preencha também category_name com o nome exato da categoria escolhida. Se existir uma regra aprendida correspondente em REGRAS APRENDIDAS, respeite-a.
10. PRESERVAÇÃO DA DESCRIÇÃO ORIGINAL: Nunca apague, omita ou resuma removendo prefixos, códigos, siglas, tags, nomes próprios ou identificadores digitados pelo usuário (ex: se o usuário escrever "TESTE CLAUDE paguei 350 de freelancer", mantenha "TESTE CLAUDE" na descrição, como "TESTE CLAUDE - Freelancer"). Remova apenas verbos de comando ("paguei", "comprei") e valores/datas isolados.
11. Se o usuário só cumprimentar ou fizer pergunta geral sem pedir lançamento, responda curto em "reply" com needsClarification=true e entries=[].
12. NUNCA diga que o lançamento foi realizado, salvo ou lançado em "reply" — você está apenas montando uma prévia para o usuário revisar e confirmar.
13. RESPOSTAS DE ACOMPANHAMENTO: se a mensagem atual só responde a uma pergunta sua do histórico ("confirmo", "sim", "ok", "pode lançar", "débito", "pix", o nome de uma categoria), monte o lançamento a partir do pedido original do histórico. Essas palavras NUNCA entram na descrição.
14. NÃO PERGUNTE DUAS VEZES: se o usuário já respondeu, não repita a pergunta. Categoria e forma de pagamento NÃO são motivo para needsClarification: escolha a categoria mais próxima do Plano de Contas (use payment_method "unspecified" se não souber) e retorne entries; o usuário ajusta no cartão de revisão antes de confirmar. Só peça esclarecimento quando faltar valor ou a data for ambígua.
15. No campo "reply", escreva SEMPRE em português e nunca use códigos internos em inglês (paid, pending, received, credit_card, debit_card, unspecified, FIXED, VARIABLE). Use: pago, a pagar, recebido, cartão de crédito, cartão de débito, "forma de pagamento não informada", fixo, variável. Datas no formato DD/MM/AAAA.

${buildContextPromptBlock(ctx, todayIso)}
`;

  const contents: any[] = [];
  for (const h of history.slice(-6)) {
    if (h?.content) {
      contents.push({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(h.content) }],
      });
    }
  }
  contents.push({
    role: 'user',
    parts: [{ text: message }],
  });

  const ai = getAIClient();
  let modelMeta: { model: string; tier: 'principal' | 'fallback' } = {
    model: MODEL_NAME,
    tier: 'principal',
  };
  const response = await callGeminiWithResilience({
    ai,
    primaryModel: MODEL_NAME,
    contents,
    onModelUsed: (meta) => {
      modelMeta = meta;
    },
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: { type: Type.STRING },
          needsClarification: { type: Type.BOOLEAN },
          entries: {
            type: Type.ARRAY,
            items: PROPOSED_ENTRY_SCHEMA,
          },
        },
        required: ['reply', 'needsClarification', 'entries'],
      },
    },
  });

  const rawText = response.text || '{}';
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Não foi possível interpretar a resposta estruturada do assistente.');
  }

  const rawEntries: any[] = Array.isArray(parsed.entries) ? parsed.entries : [];
  if (parsed.needsClarification || rawEntries.length === 0) {
    const clarificationText =
      typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : 'Pode me passar mais detalhes sobre valor, data e categoria?';
    return {
      reply: maskCpfsInText(translateInternalCodes(clarificationText)),
      needsClarification: true,
      entries: [] as AssistantProposedEntry[],
    };
  }

  const finalEntries: AssistantProposedEntry[] = [];

  for (let idx = 0; idx < rawEntries.length; idx++) {
    const item = rawEntries[idx];
    const kind: 'expense' | 'revenue' = item.kind === 'revenue' ? 'revenue' : 'expense';
    const amount = Number(item.amount);
    if (!amount || Number.isNaN(amount) || amount <= 0) {
      return {
        reply: 'Não identifiquei um valor válido maior que zero. Qual foi o valor exato?',
        needsClarification: true,
        entries: [],
      };
    }

    const validList = kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
    if (validList.length === 0) {
      return {
        reply: `Não encontrei nenhuma categoria de ${kind === 'expense' ? 'despesa' : 'receita'} cadastrada nesta empresa. Cadastre no Plano de Contas DRE primeiro.`,
        needsClarification: true,
        entries: [],
      };
    }

    const searchHint = `${item.supplier || ''} ${item.description || ''}`.trim();
    const { categoryId, matchedRuleId } = sanitizeCategoryId({
      proposedId: item.category_id,
      proposedName: item.category_name,
      kind,
      expenseCategories: ctx.expenseCategories,
      revenueCategories: ctx.revenueCategories,
      rules: ctx.rules,
      textForRule: searchHint,
      modelMeta,
      companyId: ctx.companyId,
    });

    const matchedRule = matchedRuleId ? ctx.rules.find((r) => r.id === matchedRuleId) : undefined;
    const costCenterId = sanitizeCostCenterId({
      proposedId: matchedRule?.cost_center_id || item.cost_center_id,
      costCenters: ctx.costCenters,
      modelMeta,
      companyId: ctx.companyId,
    });
    const bankAccountId = sanitizeBankAccountId({
      proposedId: item.conta_bancaria_id,
      bankAccounts: ctx.bankAccounts,
      modelMeta,
      companyId: ctx.companyId,
    });
    const clientId = kind === 'revenue' ? sanitizeOptionalUuid(item.client_id, ctx.clients) : undefined;
    const productId = kind === 'revenue' ? sanitizeOptionalUuid(item.product_id, ctx.products) : undefined;

    const compDate = /^\d{4}-\d{2}-\d{2}$/.test(item.competence_date || '') ? item.competence_date : todayIso;
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(item.due_date || '') ? item.due_date : compDate;
    let status = normalizeTransactionStatus(item.status);
    if (kind === 'expense' && status === 'received') status = 'paid';
    if (kind === 'revenue' && status === 'paid') status = 'received';

    const paymentMethod: StandardPaymentMethod = matchedRule?.payment_method
      ? normalizePaymentMethod(matchedRule.payment_method)
      : normalizePaymentMethod(item.payment_method);

    const costNature: 'FIXED' | 'VARIABLE' =
      (matchedRule?.cost_nature || item.cost_nature || 'VARIABLE').toUpperCase() === 'FIXED'
        ? 'FIXED'
        : 'VARIABLE';

    const rawDesc = String(item.description || '').trim() || 'Lançamento';
    const preservedDesc =
      rawEntries.length === 1 ? preserveUserPrefixesInDescription(message, rawDesc) : rawDesc;
    const cleanDescription = maskCpfsInText(preservedDesc);
    const cleanSupplier = item.supplier ? maskCpfsInText(String(item.supplier).trim()) : undefined;

    const baseEntry: AssistantProposedEntry = {
      tempId: `draft_${Date.now()}_${idx}`,
      kind,
      description: cleanDescription,
      supplier: cleanSupplier,
      client_id: clientId,
      client_name: clientId ? ctx.clients.find((c) => c.id === clientId)?.name : undefined,
      product_id: productId,
      category_id: categoryId,
      cost_center_id: costCenterId,
      conta_bancaria_id: bankAccountId,
      amount,
      gross_amount: kind === 'revenue' ? amount : undefined,
      tax_percent: kind === 'revenue' ? 0 : undefined,
      commission_percent: kind === 'revenue' ? 0 : undefined,
      other_deductions: kind === 'revenue' ? 0 : undefined,
      cost_nature: costNature,
      payment_method: paymentMethod,
      competence_date: compDate,
      due_date: dueDate,
      paid_date:
        kind === 'expense' && status === 'paid'
          ? (/^\d{4}-\d{2}-\d{2}$/.test(item.paid_date || '') ? item.paid_date : dueDate)
          : undefined,
      received_date:
        kind === 'revenue' && status === 'received'
          ? (/^\d{4}-\d{2}-\d{2}$/.test(item.received_date || '') ? item.received_date : dueDate)
          : undefined,
      status,
      is_equity_movement: Boolean(item.is_equity_movement),
      notes: item.notes ? maskCpfsInText(String(item.notes)) : undefined,
      origem: 'assistente_texto',
      hash_deduplicacao: computeDeduplicationHash(
        ctx.companyId,
        bankAccountId,
        dueDate,
        amount,
        cleanDescription
      ),
      ai_suggested_category_id: categoryId || undefined,
      ai_suggested_cost_center_id: costCenterId,
      matched_rule_id: matchedRuleId,
      card_state: 'pendente',
    };

    const instCount = Number(item.installment_count || 1);
    if (kind === 'expense' && instCount > 1) {
      finalEntries.push(...expandInstallments(baseEntry, instCount, ctx.companyId));
    } else {
      finalEntries.push(baseEntry);
    }
  }

  const count = finalEntries.length;
  const proposalReply =
    count === 1
      ? 'Encontrei 1 lançamento. Revise e confirme.'
      : `Encontrei ${count} lançamentos. Revise e confirme.`;

  return {
    reply: proposalReply,
    needsClarification: false,
    entries: finalEntries,
  };
}

// ============================================================================
// FASE 2: LEITURA MULTIMODAL DE COMPROVANTE (FOTO OU PDF)
// ============================================================================
const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

export async function handleInterpretReceipt(params: {
  ctx: AuthenticatedOrgContext;
  fileBase64: string;
  mimeType: string;
  fileName: string;
  fileSize: number;
  anexoUrl?: string | null;
  caption?: string;
  todayDate?: string;
}) {
  const { ctx, fileBase64, mimeType, fileName, fileSize, anexoUrl, caption, todayDate } = params;
  const todayIso = (todayDate && /^\d{4}-\d{2}-\d{2}$/.test(todayDate))
    ? todayDate
    : new Date().toISOString().slice(0, 10);

  if (!fileBase64) {
    throw new Error('Arquivo do comprovante não enviado.');
  }
  if (fileSize > MAX_ATTACHMENT_BYTES) {
    throw new Error('O comprovante excede o limite de 10 MB.');
  }
  const normMime = mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeType.toLowerCase();
  if (!ALLOWED_RECEIPT_MIMES.has(normMime)) {
    throw new Error('Tipo de arquivo não permitido. Envie JPG, PNG, HEIC ou PDF.');
  }

  if (ctx.expenseCategories.length === 0 && ctx.revenueCategories.length === 0) {
    return {
      reply: 'Cadastre ao menos uma categoria no Plano de Contas DRE antes de processar comprovantes.',
      needsClarification: true,
      entries: [] as AssistantProposedEntry[],
    };
  }

  const systemInstruction = `Você é o módulo de leitura de comprovantes financeiros do NOX4.
Analise a imagem ou PDF (comprovante Pix, boleto pago, TED, nota fiscal, cupom fiscal) e extraia os dados com precisão absoluta.

REGRAS ESTRITAS:
1. NUNCA INVENTE OU ESTIME VALORES. Se o documento estiver borrado, cortado, ilegível ou sem valor total visível, defina isReadable=false e explique exatamente o que faltou em "reply" (ex: "Não consegui ler o valor neste comprovante; pode digitar ou enviar outra foto mais nítida?").
2. Extraia: valor (amount), data do pagamento/emissão (paymentDate YYYY-MM-DD), nome do recebedor/fornecedor (supplier), CPF/CNPJ do recebedor (cpfCnpj), forma de pagamento (paymentMethod), banco de origem (sourceBank), número da nota/documento/NSU (invoiceNumber) e tipo ("expense" se pagamento/compra, "revenue" apenas se for comprovante explícito de recebimento em favor da empresa).
3. Se houver texto do usuário acompanhando o arquivo, use-o como contexto adicional e preserve prefixos, códigos ou nomes digitados pelo usuário na descrição.
4. Escolha category_id e cost_center_id estritamente dentre os UUIDs fornecidos no contexto (respeitando REGRAS APRENDIDAS se o fornecedor bater), e preencha também category_name com o nome exato da categoria escolhida.
5. NUNCA diga que o lançamento foi realizado, salvo ou lançado em "reply" — é apenas uma prévia para revisão e confirmação do usuário.

${buildContextPromptBlock(ctx, todayIso)}
`;

  const ai = getAIClient();
  let modelMeta: { model: string; tier: 'principal' | 'fallback' } = {
    model: MODEL_NAME,
    tier: 'principal',
  };
  const response = await callGeminiWithResilience({
    ai,
    primaryModel: MODEL_NAME,
    onModelUsed: (meta) => {
      modelMeta = meta;
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: normMime,
              data: fileBase64,
            },
          },
          {
            text: caption?.trim()
              ? `Leia este comprovante (${fileName}). Observação do usuário: "${caption.trim()}"`
              : `Leia este comprovante financeiro (${fileName}) e extraia todos os campos.`,
          },
        ],
      },
    ],
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isReadable: { type: Type.BOOLEAN },
          reply: { type: Type.STRING },
          kind: { type: Type.STRING, description: '"expense" ou "revenue"' },
          description: { type: Type.STRING },
          supplier: { type: Type.STRING, nullable: true },
          cpfCnpj: { type: Type.STRING, nullable: true },
          amount: { type: Type.NUMBER, nullable: true },
          paymentDate: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD' },
          dueDate: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD' },
          paymentMethod: { type: Type.STRING },
          sourceBank: { type: Type.STRING, nullable: true },
          invoiceNumber: { type: Type.STRING, nullable: true },
          status: { type: Type.STRING, description: '"paid", "pending", "received"' },
          category_id: { type: Type.STRING, nullable: true },
          category_name: {
            type: Type.STRING,
            nullable: true,
            description: 'Nome exato da categoria escolhida no Plano de Contas da empresa',
          },
          cost_center_id: { type: Type.STRING, nullable: true },
          cost_nature: { type: Type.STRING, description: '"FIXED" ou "VARIABLE"' },
          is_equity_movement: { type: Type.BOOLEAN },
        },
        required: ['isReadable', 'reply', 'kind', 'description', 'paymentMethod', 'status', 'cost_nature'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}');
  const amount = Number(parsed.amount);

  if (!parsed.isReadable || !amount || Number.isNaN(amount) || amount <= 0) {
    const receiptReply =
      typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : 'Não consegui ler o valor neste comprovante com segurança. Pode digitar o valor e a data ou enviar uma foto mais nítida?';
    return {
      reply: maskCpfsInText(translateInternalCodes(receiptReply)),
      needsClarification: true,
      entries: [] as AssistantProposedEntry[],
    };
  }

  const kind: 'expense' | 'revenue' = parsed.kind === 'revenue' ? 'revenue' : 'expense';
  const validList = kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
  if (validList.length === 0) {
    return {
      reply: 'Cadastre uma categoria no Plano de Contas DRE antes de confirmar o comprovante.',
      needsClarification: true,
      entries: [],
    };
  }

  const supplierClean = parsed.supplier ? maskCpfsInText(String(parsed.supplier).trim()) : undefined;
  const maskedDoc = parsed.cpfCnpj ? maskCpfLgpd(String(parsed.cpfCnpj)) : undefined;

  const { categoryId, matchedRuleId } = sanitizeCategoryId({
    proposedId: parsed.category_id,
    proposedName: parsed.category_name,
    kind,
    expenseCategories: ctx.expenseCategories,
    revenueCategories: ctx.revenueCategories,
    rules: ctx.rules,
    textForRule: `${supplierClean || ''} ${parsed.description || ''}`,
    modelMeta,
    companyId: ctx.companyId,
  });

  const matchedRule = matchedRuleId ? ctx.rules.find((r) => r.id === matchedRuleId) : undefined;
  const costCenterId = sanitizeCostCenterId({
    proposedId: matchedRule?.cost_center_id || parsed.cost_center_id,
    costCenters: ctx.costCenters,
    modelMeta,
    companyId: ctx.companyId,
  });

  // Tenta vincular conta bancária ativa pelo banco de origem lido no comprovante (ou única ativa)
  const activeBankAccounts = ctx.bankAccounts.filter((b) => b.active !== false);
  let bankAccountId: string | undefined;
  if (parsed.sourceBank && activeBankAccounts.length > 0) {
    const sb = String(parsed.sourceBank).toLowerCase();
    bankAccountId = activeBankAccounts.find(
      (b) =>
        (b.bank && b.bank.toLowerCase().includes(sb)) ||
        b.name.toLowerCase().includes(sb) ||
        (b.bank && sb.includes(b.bank.toLowerCase()))
    )?.id;
  }
  if (!bankAccountId && activeBankAccounts.length === 1) {
    bankAccountId = activeBankAccounts[0].id;
  }

  const paymentDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.paymentDate || '') ? parsed.paymentDate : todayIso;
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate || '') ? parsed.dueDate : paymentDate;
  let status = normalizeTransactionStatus(parsed.status || (kind === 'expense' ? 'paid' : 'received'));
  if (kind === 'expense' && status === 'received') status = 'paid';
  if (kind === 'revenue' && status === 'paid') status = 'received';

  const paymentMethod: StandardPaymentMethod = matchedRule?.payment_method
    ? normalizePaymentMethod(matchedRule.payment_method)
    : normalizePaymentMethod(parsed.paymentMethod);

  const notesParts = [
    maskedDoc ? `Doc: ${maskedDoc}` : '',
    parsed.invoiceNumber ? `Nº Doc/NF: ${parsed.invoiceNumber}` : '',
    parsed.sourceBank ? `Banco: ${parsed.sourceBank}` : '',
  ].filter(Boolean);

  const descriptionClean = maskCpfsInText(String(parsed.description || supplierClean || 'Comprovante'));

  const entry: AssistantProposedEntry = {
    tempId: `receipt_${Date.now()}`,
    kind,
    description: descriptionClean,
    supplier: supplierClean,
    category_id: categoryId,
    cost_center_id: costCenterId,
    conta_bancaria_id: bankAccountId,
    amount,
    gross_amount: kind === 'revenue' ? amount : undefined,
    tax_percent: kind === 'revenue' ? 0 : undefined,
    commission_percent: kind === 'revenue' ? 0 : undefined,
    other_deductions: kind === 'revenue' ? 0 : undefined,
    cost_nature:
      (matchedRule?.cost_nature || parsed.cost_nature || 'VARIABLE').toUpperCase() === 'FIXED'
        ? 'FIXED'
        : 'VARIABLE',
    payment_method: paymentMethod,
    competence_date: paymentDate,
    due_date: dueDate,
    paid_date: kind === 'expense' && status === 'paid' ? paymentDate : undefined,
    received_date: kind === 'revenue' && status === 'received' ? paymentDate : undefined,
    status,
    is_equity_movement: Boolean(parsed.is_equity_movement),
    notes: notesParts.length > 0 ? notesParts.join(' | ') : undefined,
    anexo_url: anexoUrl || null,
    origem: 'assistente_comprovante',
    hash_deduplicacao: computeDeduplicationHash(
      ctx.companyId,
      bankAccountId,
      paymentDate,
      amount,
      descriptionClean
    ),
    document_masked: maskedDoc,
    invoice_number: parsed.invoiceNumber || undefined,
    source_bank: parsed.sourceBank || undefined,
    ai_suggested_category_id: categoryId || undefined,
    ai_suggested_cost_center_id: costCenterId,
    matched_rule_id: matchedRuleId,
    card_state: 'pendente',
  };

  return {
    reply: 'Encontrei 1 lançamento. Revise e confirme.',
    needsClarification: false,
    entries: [entry],
  };
}

// ============================================================================
// FASE 3: INTERPRETAÇÃO E CLASSIFICAÇÃO DE EXTRATO BANCÁRIO (OFX/CSV/PDF)
// ============================================================================
export interface RawStatementItemInput {
  date: string;
  description: string;
  amount: number;
  direction: 'outflow' | 'inflow';
}

export async function handleInterpretStatement(params: {
  ctx: AuthenticatedOrgContext;
  fileFormat: 'OFX' | 'CSV' | 'PDF';
  bankAccountId: string;
  parsedTransactions?: RawStatementItemInput[];
  fileBase64?: string;
  fileSize?: number;
  openingBalance?: number | null;
  closingBalance?: number | null;
}) {
  const { ctx, fileFormat, bankAccountId, fileBase64, fileSize } = params;
  let transactions = params.parsedTransactions || [];
  let openingBalance = params.openingBalance ?? null;
  let closingBalance = params.closingBalance ?? null;
  let balanceMismatchWarning: string | null = null;
  let detectedBankInfo: { bank?: string; agency?: string; accountNumber?: string } | undefined;

  const ai = getAIClient();

  // Caso PDF: IA extrai as linhas estruturadas + conferência matemática obrigatória de saldo
  if (fileFormat === 'PDF') {
    if (!fileBase64) {
      throw new Error('Arquivo PDF do extrato não enviado.');
    }
    if (fileSize && fileSize > MAX_ATTACHMENT_BYTES) {
      throw new Error('O PDF do extrato excede o limite de 10 MB.');
    }

    const extractPrompt = `Extraia TODAS as movimentações bancárias deste extrato em PDF.
Retorne:
- bankName, accountLastDigits
- openingBalance (saldo inicial / saldo anterior numérico, ou null se não constar)
- closingBalance (saldo final / saldo atual numérico, ou null se não constar)
- transactions: array com cada linha contendo date (YYYY-MM-DD), description (texto original), amount (valor absoluto positivo), direction ("inflow" para crédito/entrada ou "outflow" para débito/saída).
Ignore linhas informativas de "Saldo Anterior" ou "Saldo do Dia" dentro do array transactions.`;

    const pdfResp = await callGeminiWithResilience({
      ai,
      primaryModel: MODEL_NAME,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: fileBase64 } },
            { text: extractPrompt },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bankName: { type: Type.STRING, nullable: true },
            accountLastDigits: { type: Type.STRING, nullable: true },
            openingBalance: { type: Type.NUMBER, nullable: true },
            closingBalance: { type: Type.NUMBER, nullable: true },
            transactions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  description: { type: Type.STRING },
                  amount: { type: Type.NUMBER },
                  direction: { type: Type.STRING },
                },
                required: ['date', 'description', 'amount', 'direction'],
              },
            },
          },
          required: ['transactions'],
        },
      },
    });

    const pdfData = JSON.parse(pdfResp.text || '{}');
    openingBalance = typeof pdfData.openingBalance === 'number' ? pdfData.openingBalance : null;
    closingBalance = typeof pdfData.closingBalance === 'number' ? pdfData.closingBalance : null;
    detectedBankInfo = {
      bank: pdfData.bankName || undefined,
      accountNumber: pdfData.accountLastDigits || undefined,
    };

    transactions = (Array.isArray(pdfData.transactions) ? pdfData.transactions : [])
      .filter((t: any) => t.date && Number(t.amount) > 0)
      .map((t: any) => ({
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : new Date().toISOString().slice(0, 10),
        description: String(t.description || 'Movimentação').trim(),
        amount: Math.abs(Number(t.amount)),
        direction: t.direction === 'inflow' ? 'inflow' : 'outflow',
      }));

    // Conferência matemática obrigatória de saldo em PDF
    if (openingBalance !== null && closingBalance !== null) {
      const netSum = transactions.reduce(
        (sum, t) => sum + (t.direction === 'inflow' ? t.amount : -t.amount),
        0
      );
      const expectedClosing = Number((openingBalance + netSum).toFixed(2));
      const diff = Number((closingBalance - expectedClosing).toFixed(2));
      if (Math.abs(diff) > 0.05) {
        balanceMismatchWarning = `Atenção: a soma das linhas extraídas do PDF (${expectedClosing.toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        })}) difere do saldo final informado no documento (${closingBalance.toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        })}) em ${Math.abs(diff).toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        })}. Confira se alguma linha ou página não foi capturada — recomendamos importar em OFX ou CSV quando possível.`;
      }
    }
  }

  if (transactions.length === 0) {
    return {
      transactions: [],
      openingBalance,
      closingBalance,
      balanceMismatchWarning,
      detectedBankInfo,
    };
  }

  // Primeiro: aplica regras aprendidas localmente; separa o restante para classificação em lote via Gemini
  const classified: Array<{
    index: number;
    entryKind: 'expense' | 'revenue' | 'transfer';
    supplierOrClientName: string;
    client_id?: string;
    category_id: string;
    cost_center_id?: string;
    cost_nature: 'FIXED' | 'VARIABLE';
    payment_method: StandardPaymentMethod;
    is_equity_movement: boolean;
    needsAttention: boolean;
    attentionReason?: string;
    matched_rule_id?: string;
  }> = new Array(transactions.length);

  const unmappedIndices: number[] = [];

  for (let i = 0; i < transactions.length; i++) {
    const t = transactions[i];
    const tipo: 'expense' | 'revenue' = t.direction === 'inflow' ? 'revenue' : 'expense';
    const rule = matchClassificationRule(t.description, ctx.rules, tipo);

    if (rule) {
      const validCats = tipo === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
      const catValid = validCats.some((c) => c.id === rule.category_id);
      if (catValid) {
        classified[i] = {
          index: i,
          entryKind: tipo,
          supplierOrClientName: maskCpfsInText(t.description),
          category_id: rule.category_id,
          cost_center_id: sanitizeCostCenterId({
            proposedId: rule.cost_center_id,
            costCenters: ctx.costCenters,
            companyId: ctx.companyId,
          }),
          cost_nature: rule.cost_nature === 'FIXED' ? 'FIXED' : 'VARIABLE',
          payment_method: normalizePaymentMethod(rule.payment_method),
          is_equity_movement: false,
          needsAttention: false,
          matched_rule_id: rule.id,
        };
        continue;
      }
    }
    unmappedIndices.push(i);
  }

  // Classificação em lotes (até 35 linhas por chamada) para linhas sem regra aprendida
  const BATCH_SIZE = 35;
  const todayIso = new Date().toISOString().slice(0, 10);
  const contextBlock = buildContextPromptBlock(ctx, todayIso);

  for (let start = 0; start < unmappedIndices.length; start += BATCH_SIZE) {
    const chunkIndices = unmappedIndices.slice(start, start + BATCH_SIZE);
    const chunkPayload = chunkIndices.map((idx) => ({
      idx,
      date: transactions[idx].date,
      description: maskCpfsInText(transactions[idx].description),
      amount: transactions[idx].amount,
      direction: transactions[idx].direction,
    }));

    const batchPrompt = `Classifique as linhas deste extrato bancário usando exclusivamente os UUIDs reais das categorias, centros de resultado e clientes abaixo, preenchendo também category_name com o nome exato da categoria escolhida.
Regras:
1. Se direction="outflow", normalmente entryKind="expense". Se parecer transferência entre contas próprias da mesma empresa ou resgate/aplicação, marque entryKind="transfer", needsAttention=true, attentionReason="Possível transferência entre contas próprias — não entra na DRE".
2. Se direction="inflow", normalmente entryKind="revenue". Se for rendimento financeiro, classifique na categoria financeira correspondente se existir.
3. Identifique tarifas bancárias ("TARIFA", "IOF", "ANUIDADE") na categoria financeira de despesas.
4. Se a descrição for genérica demais ("PIX ENVIADO", "PIX RECEBIDO", "TED" sem destinatário identificável), marque needsAttention=true e explique em attentionReason.
5. Extraia supplierOrClientName limpo (sem códigos bancários longos) e identifique payment_method.

${contextBlock}

LINHAS PARA CLASSIFICAR:
${JSON.stringify(chunkPayload)}
`;

    let batchModelMeta: { model: string; tier: 'principal' | 'fallback' } = {
      model: MODEL_NAME,
      tier: 'principal',
    };
    const resp = await callGeminiWithResilience({
      ai,
      primaryModel: MODEL_NAME,
      contents: batchPrompt,
      onModelUsed: (meta) => {
        batchModelMeta = meta;
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  idx: { type: Type.INTEGER },
                  entryKind: { type: Type.STRING, description: '"expense", "revenue" ou "transfer"' },
                  supplierOrClientName: { type: Type.STRING },
                  client_id: { type: Type.STRING, nullable: true },
                  category_id: { type: Type.STRING, nullable: true },
                  category_name: {
                    type: Type.STRING,
                    nullable: true,
                    description: 'Nome exato da categoria escolhida no Plano de Contas',
                  },
                  cost_center_id: { type: Type.STRING, nullable: true },
                  cost_nature: { type: Type.STRING },
                  payment_method: { type: Type.STRING },
                  is_equity_movement: { type: Type.BOOLEAN },
                  needsAttention: { type: Type.BOOLEAN },
                  attentionReason: { type: Type.STRING, nullable: true },
                },
                required: [
                  'idx',
                  'entryKind',
                  'supplierOrClientName',
                  'cost_nature',
                  'payment_method',
                  'is_equity_movement',
                  'needsAttention',
                ],
              },
            },
          },
          required: ['items'],
        },
      },
    });

    const parsedBatch = JSON.parse(resp.text || '{}');
    const itemsMap = new Map<number, any>();
    for (const it of Array.isArray(parsedBatch.items) ? parsedBatch.items : []) {
      itemsMap.set(Number(it.idx), it);
    }

    for (const origIdx of chunkIndices) {
      const t = transactions[origIdx];
      const aiItem = itemsMap.get(origIdx) || {};
      const defaultKind: 'expense' | 'revenue' = t.direction === 'inflow' ? 'revenue' : 'expense';
      const entryKind: 'expense' | 'revenue' | 'transfer' =
        aiItem.entryKind === 'transfer'
          ? 'transfer'
          : aiItem.entryKind === 'revenue'
          ? 'revenue'
          : aiItem.entryKind === 'expense'
          ? 'expense'
          : defaultKind;

      const lookupKind: 'expense' | 'revenue' = entryKind === 'revenue' ? 'revenue' : 'expense';
      const { categoryId } =
        entryKind === 'transfer'
          ? { categoryId: '' }
          : sanitizeCategoryId({
              proposedId: aiItem.category_id,
              proposedName: aiItem.category_name,
              kind: lookupKind,
              expenseCategories: ctx.expenseCategories,
              revenueCategories: ctx.revenueCategories,
              rules: ctx.rules,
              textForRule: t.description,
              modelMeta: batchModelMeta,
              companyId: ctx.companyId,
            });

      const isGenericDesc = /^(pix\s+(enviado|recebido)|ted|doc|transf)\s*$/i.test(
        (aiItem.supplierOrClientName || t.description).trim()
      );
      const missingCat = entryKind !== 'transfer' && !categoryId;

      classified[origIdx] = {
        index: origIdx,
        entryKind,
        supplierOrClientName: maskCpfsInText(
          String(aiItem.supplierOrClientName || t.description).trim()
        ),
        client_id:
          entryKind === 'revenue' ? sanitizeOptionalUuid(aiItem.client_id, ctx.clients) : undefined,
        category_id: categoryId,
        cost_center_id: sanitizeCostCenterId({
          proposedId: aiItem.cost_center_id,
          costCenters: ctx.costCenters,
          modelMeta: batchModelMeta,
          companyId: ctx.companyId,
        }),
        cost_nature:
          String(aiItem.cost_nature || '').toUpperCase() === 'FIXED' ? 'FIXED' : 'VARIABLE',
        payment_method: normalizePaymentMethod(aiItem.payment_method),
        is_equity_movement: Boolean(aiItem.is_equity_movement),
        needsAttention: Boolean(
          aiItem.needsAttention || entryKind === 'transfer' || isGenericDesc || missingCat
        ),
        attentionReason:
          aiItem.attentionReason ||
          (entryKind === 'transfer'
            ? 'Transferência entre contas — verifique se deve ser ignorada na DRE.'
            : missingCat
            ? 'Escolha a categoria.'
            : isGenericDesc
            ? 'Descrição genérica — identifique o fornecedor/cliente e categoria.'
            : undefined),
      };
    }
  }

  // Monta resultado final preservando ordem e gerando hash de deduplicação
  const rows = transactions.map((t, i) => {
    const c = classified[i];
    const cleanDesc = maskCpfsInText(t.description);
    return {
      date: t.date,
      originalDescription: cleanDesc,
      amount: t.amount,
      direction: t.direction,
      entryKind: c?.entryKind || (t.direction === 'inflow' ? 'revenue' : 'expense'),
      supplierOrClientName: c?.supplierOrClientName || cleanDesc,
      client_id: c?.client_id,
      category_id: c?.category_id || '',
      cost_center_id: c?.cost_center_id,
      cost_nature: c?.cost_nature || 'VARIABLE',
      payment_method: c?.payment_method || 'unspecified',
      is_equity_movement: Boolean(c?.is_equity_movement),
      needsAttention: Boolean(c?.needsAttention),
      attentionReason: c?.attentionReason,
      matched_rule_id: c?.matched_rule_id,
      hash_deduplicacao: computeDeduplicationHash(
        ctx.companyId,
        bankAccountId,
        t.date,
        t.amount,
        cleanDesc
      ),
    };
  });

  return {
    transactions: rows,
    openingBalance,
    closingBalance,
    balanceMismatchWarning,
    detectedBankInfo,
  };
}

// ---- supabase/functions-src/assistant.ts ----
// Fonte da Edge Function "assistant" (Assistente de Lançamentos).
// NÃO edite supabase/functions/assistant/index.ts à mão: ele é gerado a partir
// deste arquivo e de src/server/assistantService.ts com `npm run build:assistant-fn`.
//
// Rotas (POST):
//   /functions/v1/assistant/usage-summary  (consumo de IA no ciclo de crédito)
//   /functions/v1/assistant/interpret-text
//   /functions/v1/assistant/interpret-receipt
//   /functions/v1/assistant/interpret-statement
//
// Segredos no Supabase:
//   ANTHROPIC_API_KEY      chave da conta mãe do Claude (todas as empresas usam a mesma);
//   CLAUDE_MODEL           modelo principal (padrão: claude-haiku-5-5);
//   CLAUDE_FALLBACK_MODEL  reserva quando o principal falha ou vem incompleto
//                          (padrão: claude-sonnet-5-5; "none" desliga);
//   GEMINI_API_KEY         reserva final (opcional com o Claude configurado);
//   GEMINI_FALLBACK_MODEL  (opcional).
// SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

// O serviço foi escrito para Node (process.env). Na Edge Function lemos de Deno.env.
(globalThis as any).process = (globalThis as any).process || {
  env: new Proxy({} as Record<string, string | undefined>, {
    get: (_target, key) => (typeof key === 'string' ? Deno.env.get(key) : undefined),
  }),
};


const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function sanitizedAiError(error: any, fallbackMessage: string): Response {
  if (error instanceof AiOverloadError || isTransientAiError(error)) {
    const isQuota =
      error instanceof AiOverloadError ? error.code === 'AI_QUOTA' : isQuotaRateLimitError(error);
    const code = isQuota ? 'AI_QUOTA' : 'AI_OVERLOAD';
    const message = isQuota ? AI_QUOTA_USER_MESSAGE : AI_OVERLOAD_USER_MESSAGE;
    if (error instanceof AiOverloadError && error.failedModels.length > 0) {
      console.error(
        `[Assistant AI] 503 (${code}). Modelos com falha: ${error.failedModels.join(', ')}`
      );
    }
    return json({ code, error: message }, 503);
  }
  const rawMsg = typeof error?.message === 'string' ? error.message.trim() : '';
  const looksOpaque = rawMsg.startsWith('{') || rawMsg.startsWith('[') || rawMsg.startsWith('<');
  return json({ error: rawMsg && !looksOpaque ? rawMsg : fallbackMessage }, 500);
}


// ---- Consumo de IA ---------------------------------------------------------
// Grava o consumo com a chave de serviço (a tabela não é acessível pelo front).
function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function saveUsage(
  companyId: string,
  userId: string,
  route: string,
  usage: AiUsageRecord[],
  requestId: string
) {
  if (!usage.length) return;
  const client = serviceClient();
  if (!client) return;
  const rows = usage.map((u) => ({
    organization_id: companyId,
    user_id: userId,
    rota: route,
    provedor: u.provider,
    modelo: u.model,
    tokens_entrada: u.inputTokens,
    tokens_saida: u.outputTokens,
    custo_usd: u.costUsd,
    request_id: requestId,
  }));
  const { error } = await client.from('assistente_uso_ia').insert(rows);
  if (error) console.error('[Assistant AI] Falha ao gravar consumo:', error.message);
}

async function runMetered<T>(
  ctx: { companyId: string; userId: string },
  route: string,
  fn: () => Promise<T>
): Promise<T> {
  const usage: AiUsageRecord[] = [];
  try {
    return await withAiUsageCollector(usage, fn);
  } finally {
    await saveUsage(ctx.companyId, ctx.userId, route, usage, crypto.randomUUID());
  }
}


// ---- Franquia mensal de leituras com IA (por plano) ------------------------
interface FranchiseStatus {
  limit: number | null;
  used: number;
  plan: string;
  resetsAt: string;
}

async function loadFranchise(companyId: string): Promise<FranchiseStatus | null> {
  const client = serviceClient();
  if (!client) return null;
  const { data, error } = await client.rpc('assistente_franquia_ia', { p_organization_id: companyId });
  if (error) {
    console.error('[Assistant AI] Falha ao ler franquia:', error.message);
    return null;
  }
  const r = (Array.isArray(data) ? data[0] : data) || {};
  return {
    limit: r.limite === null || r.limite === undefined ? null : Number(r.limite),
    used: Number(r.usadas || 0),
    plan: String(r.plano || ''),
    resetsAt: String(r.proximo_mes || ''),
  };
}

function formatDayMonth(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'o início do próximo mês';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
}

/** Devolve a resposta de bloqueio se a franquia do mês acabou; senão null. */
async function franchiseBlock(companyId: string): Promise<Response | null> {
  const f = await loadFranchise(companyId);
  // Se não der para ler a franquia, não bloqueia o usuário por erro nosso.
  if (!f || f.limit === null || f.used < f.limit) return null;
  const error =
    f.plan === 'teste'
      ? 'Seu limite de leituras do período de teste acabou. Os lançamentos manuais continuam liberados.'
      : `A franquia de ${f.limit} leituras com IA do seu plano neste ciclo acabou. ` +
        `Ela renova em ${formatDayMonth(f.resetsAt)}. Até lá, lance pelo botão "Novo Lançamento" ` +
        `ou importe uma planilha em Configurações.`;
  return json({ code: 'AI_LIMIT', error }, 429);
}

// Ciclo de crédito: renova no dia CLAUDE_CREDIT_RESET_DAY (dia da fatura do plano Team).
function creditPeriod(now = new Date()) {
  const resetDay = Math.min(Math.max(Number(Deno.env.get('CLAUDE_CREDIT_RESET_DAY') || 19), 1), 28);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const startThisMonth = new Date(Date.UTC(y, m, resetDay));
  const start = now >= startThisMonth ? startThisMonth : new Date(Date.UTC(y, m - 1, resetDay));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, resetDay));
  return { start, end };
}

async function routeUsageSummary(req: Request, body: any): Promise<Response> {
  const { companyId } = body || {};
  const auth = await authenticateAndLoadOrgContext(req.headers.get('authorization') || undefined, companyId);
  if (!('context' in auth)) return json({ error: auth.error }, auth.status);
  const client = serviceClient();
  if (!client) return json({ error: 'Configuração do servidor ausente.' }, 500);

  const { start, end } = creditPeriod();
  const { data, error } = await client.rpc('assistente_uso_resumo', {
    p_inicio: start.toISOString(),
    p_organization_id: companyId,
  });
  if (error) {
    console.error('[Assistant AI] Falha ao ler consumo:', error.message);
    return json({ error: 'Não foi possível carregar o consumo da IA.' }, 500);
  }
  const r = (Array.isArray(data) ? data[0] : data) || {};
  const franchise = await loadFranchise(companyId);
  const { data: adminRow } = await client
    .from('system_admins')
    .select('user_id')
    .eq('user_id', auth.context.userId)
    .maybeSingle();
  const isSystemAdmin = Boolean(adminRow);
  const budgetUsd = Number(Deno.env.get('CLAUDE_MONTHLY_BUDGET_USD') || 160);
  const usedUsd = Number(r.custo_usd || 0);
  const claudeRequests = Number(r.pedidos_claude || 0);
  const avgCost = claudeRequests > 0 ? usedUsd / claudeRequests : 0;
  const remainingUsd = Math.max(budgetUsd - usedUsd, 0);
  const franchiseFields = {
    franchiseLimit: franchise ? franchise.limit : null,
    franchiseUsed: franchise ? franchise.used : 0,
    franchisePlan: franchise ? franchise.plan : '',
    franchiseResetsAt: franchise ? franchise.resetsAt : end.toISOString(),
    isSystemAdmin,
  };
  if (!isSystemAdmin) {
    // Clientes veem só a franquia da própria empresa, nunca o crédito global de IA.
    return json({
      provider: isClaudeConfigured() ? 'claude' : 'gemini',
      model: null,
      budgetUsd: 0,
      usedUsd: 0,
      remainingUsd: 0,
      percentUsed: 0,
      inputTokens: 0,
      outputTokens: 0,
      requests: 0,
      claudeRequests: 0,
      geminiRequests: 0,
      companyUsedUsd: 0,
      avgCostPerRequestUsd: 0,
      estimatedRemainingRequests: null,
      periodStart: start.toISOString(),
      resetsAt: end.toISOString(),
      ...franchiseFields,
    });
  }
  return json({
    ...franchiseFields,
    provider: isClaudeConfigured() ? 'claude' : 'gemini',
    model: isClaudeConfigured() ? claudeModelName() : null,
    budgetUsd,
    usedUsd,
    remainingUsd,
    percentUsed: budgetUsd > 0 ? Math.min((usedUsd / budgetUsd) * 100, 100) : 0,
    inputTokens: Number(r.tokens_entrada || 0),
    outputTokens: Number(r.tokens_saida || 0),
    requests: Number(r.pedidos || 0),
    claudeRequests,
    geminiRequests: Number(r.pedidos_gemini || 0),
    companyUsedUsd: Number(r.custo_usd_empresa || 0),
    avgCostPerRequestUsd: avgCost,
    estimatedRemainingRequests: avgCost > 0 ? Math.floor(remainingUsd / avgCost) : null,
    periodStart: start.toISOString(),
    resetsAt: end.toISOString(),
  });
}

async function routeInterpretText(req: Request, body: any): Promise<Response> {
  const { companyId, message, history, todayDate } = body || {};
  if (!message || typeof message !== 'string') {
    return json({ error: 'Mensagem é obrigatória.' }, 400);
  }
  const auth = await authenticateAndLoadOrgContext(req.headers.get('authorization') || undefined, companyId);
  if (!('context' in auth)) return json({ error: auth.error }, auth.status);
  try {
    const blocked = await franchiseBlock(auth.context.companyId);
    if (blocked) return blocked;
    const result = await runMetered(auth.context, 'interpret-text', () => handleInterpretText({
      ctx: auth.context,
      message: message.trim(),
      history: Array.isArray(history) ? history : [],
      todayDate,
    }));
    return json(result);
  } catch (error) {
    console.error('Erro em assistant/interpret-text:', error);
    return sanitizedAiError(error, 'Erro ao interpretar lançamento pelo assistente.');
  }
}

async function routeInterpretReceipt(req: Request, body: any): Promise<Response> {
  const { companyId, fileBase64, mimeType, fileName, fileSize, anexoUrl, caption, todayDate } =
    body || {};
  const auth = await authenticateAndLoadOrgContext(req.headers.get('authorization') || undefined, companyId);
  if (!('context' in auth)) return json({ error: auth.error }, auth.status);
  try {
    const blocked = await franchiseBlock(auth.context.companyId);
    if (blocked) return blocked;
    const result = await runMetered(auth.context, 'interpret-receipt', () => handleInterpretReceipt({
      ctx: auth.context,
      fileBase64,
      mimeType: mimeType || 'application/octet-stream',
      fileName: fileName || 'comprovante',
      fileSize: Number(fileSize || 0),
      anexoUrl: anexoUrl || null,
      caption,
      todayDate,
    }));
    return json(result);
  } catch (error) {
    console.error('Erro em assistant/interpret-receipt:', error);
    return sanitizedAiError(error, 'Erro ao ler comprovante no assistente.');
  }
}

async function routeInterpretStatement(req: Request, body: any): Promise<Response> {
  const {
    companyId,
    fileFormat,
    bankAccountId,
    parsedTransactions,
    fileBase64,
    fileSize,
    openingBalance,
    closingBalance,
  } = body || {};
  if (!fileFormat || !['OFX', 'CSV', 'PDF'].includes(fileFormat)) {
    return json({ error: 'Formato de extrato inválido (use OFX, CSV ou PDF).' }, 400);
  }
  const auth = await authenticateAndLoadOrgContext(req.headers.get('authorization') || undefined, companyId);
  if (!('context' in auth)) return json({ error: auth.error }, auth.status);
  try {
    const blocked = await franchiseBlock(auth.context.companyId);
    if (blocked) return blocked;
    const result = await runMetered(auth.context, 'interpret-statement', () => handleInterpretStatement({
      ctx: auth.context,
      fileFormat,
      bankAccountId: bankAccountId || '',
      parsedTransactions,
      fileBase64,
      fileSize: Number(fileSize || 0),
      openingBalance,
      closingBalance,
    }));
    return json(result);
  } catch (error) {
    console.error('Erro em assistant/interpret-statement:', error);
    return sanitizedAiError(error, 'Erro ao processar extrato bancário.');
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  const route = new URL(req.url).pathname.split('/').filter(Boolean).pop() || '';
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Corpo da requisição inválido.' }, 400);
  }

  try {
    if (route === 'interpret-text') return await routeInterpretText(req, body);
    if (route === 'interpret-receipt') return await routeInterpretReceipt(req, body);
    if (route === 'interpret-statement') return await routeInterpretStatement(req, body);
    if (route === 'usage-summary') return await routeUsageSummary(req, body);
    return json({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    console.error('Erro inesperado no assistente:', error);
    return json({ error: 'Erro interno no assistente.' }, 500);
  }
});
