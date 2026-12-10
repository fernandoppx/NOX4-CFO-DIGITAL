/**
 * Conversão das linhas do banco (Supabase) para os tipos do app.
 * Sem dependências de navegador: usada pelo app (financialRepository) e pelas
 * funções de servidor (WhatsApp), para as duas lerem os dados do mesmo jeito.
 */
import type { BankAccount, Expense } from '../types/index.js';
import { normalizeTransactionStatus } from './financialEngine.js';

const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const emptyToNull = <T,>(v: T | '' | undefined | null): T | null =>
  v === '' || v === undefined || v === null ? null : v;

const safeExpenseStatus = (st: unknown) => {
  const n = normalizeTransactionStatus(String(st || 'pending'));
  return n === 'received' ? 'paid' : n;
};

const toNumber = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '0'));
  return isFinite(n) ? n : 0;
};

export function mapExpenseRow(row: any): Expense {
  return {
    id: row.id,
    company_id: row.company_id,
    cost_center_id: row.cost_center_id || undefined,
    category_id: row.category_id,
    supplier: row.supplier || '',
    description: row.description,
    competence_date: row.competence_date,
    due_date: row.due_date,
    paid_date: row.paid_date || undefined,
    payment_date: row.payment_date || undefined,
    amount: toNumber(row.amount),
    cost_nature: row.cost_nature || undefined,
    status: normalizeTransactionStatus(row.status),
    payment_method: row.payment_method || undefined,
    is_recurring: Boolean(row.is_recurring),
    is_equity_movement: Boolean(row.is_equity_movement),
    notes: row.notes || undefined,
    conta_bancaria_id: row.conta_bancaria_id ?? undefined,
    origem: row.origem ?? undefined,
    anexo_url: row.anexo_url ?? undefined,
    criado_por: row.criado_por ?? undefined,
    hash_deduplicacao: row.hash_deduplicacao ?? undefined,
    created_at: row.created_at,
  };
}

export function mapBankAccountRow(row: any): BankAccount {
  const opening = toNumber(row.opening_balance);
  return {
    id: row.id,
    company_id: row.company_id,
    name: row.name,
    bank: row.bank || '',
    account_type: row.account_type || 'checking',
    account_number: row.account_number || '',
    opening_balance: opening,
    initial_balance: opening,
    current_balance: opening,
    active: row.active !== false,
  };
}

// ---------------------------------------------------------------------------
// App -> banco
// ---------------------------------------------------------------------------

/** Linha de expenses para insert/update (mesma regra do cadastro manual e do Assistente). */
export function expensePayload(exp: Partial<Expense>, companyId: string) {
  const status = safeExpenseStatus(exp.status);
  const paid =
    status === 'paid' ? emptyToNull(exp.paid_date || exp.payment_date) || exp.competence_date || null : null;
  return {
    company_id: companyId,
    cost_center_id: isUuid(exp.cost_center_id) ? exp.cost_center_id : null,
    category_id: exp.category_id,
    supplier: emptyToNull(exp.supplier?.trim?.() ?? exp.supplier),
    description: exp.description,
    competence_date: exp.competence_date,
    due_date: exp.due_date || exp.competence_date,
    paid_date: paid,
    payment_date: paid,
    amount: Math.abs(toNumber(exp.amount)),
    cost_nature:
      exp.cost_nature && ['FIXED', 'VARIABLE'].includes(String(exp.cost_nature).toUpperCase())
        ? String(exp.cost_nature).toUpperCase()
        : null,
    status,
    payment_method: emptyToNull(exp.payment_method),
    is_recurring: Boolean(exp.is_recurring),
    is_equity_movement: Boolean(exp.is_equity_movement),
    notes: emptyToNull(exp.notes),
    // Colunas do Assistente de Lançamentos: só entram no payload quando informadas,
    // para não apagar valores já gravados em edições manuais.
    ...(exp.conta_bancaria_id !== undefined ? { conta_bancaria_id: exp.conta_bancaria_id || null } : {}),
    ...(exp.origem !== undefined ? { origem: exp.origem || 'manual' } : {}),
    ...(exp.anexo_url !== undefined ? { anexo_url: exp.anexo_url || null } : {}),
    ...(exp.criado_por !== undefined ? { criado_por: exp.criado_por || null } : {}),
    ...(exp.hash_deduplicacao !== undefined ? { hash_deduplicacao: exp.hash_deduplicacao || null } : {}),
  };
}

/**
 * Forma de pagamento do Assistente -> valor aceito nas tabelas
 * (mesmo mapa de App.tsx, toSystemPaymentMethod).
 */
export function toSystemPaymentMethod(pm?: string | null): string | undefined {
  if (!pm) return undefined;
  const map: Record<string, string | undefined> = {
    debit_card: 'debit',
    auto_debit: 'debit_auto',
    unspecified: undefined,
  };
  return pm in map ? map[pm] : pm;
}
