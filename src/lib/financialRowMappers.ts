/**
 * Conversão das linhas do banco (Supabase) para os tipos do app.
 * Sem dependências de navegador: usada pelo app (financialRepository) e pelas
 * funções de servidor (WhatsApp), para as duas lerem os dados do mesmo jeito.
 */
import type { BankAccount, Expense } from '../types/index.js';
import { normalizeTransactionStatus } from './financialEngine.js';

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
