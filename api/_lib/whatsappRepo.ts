// Acesso ao Supabase para o WhatsApp (servidor, chave de serviço).
//
// Isolamento entre empresas: a chave de serviço ignora RLS, então TODA leitura de
// dados financeiros passa por loadFinancialData(organizationId), que filtra por
// company_id. O organizationId vem sempre do vínculo do número no banco, nunca da
// mensagem nem da IA.

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { BankAccount, Expense, ExpenseCategory, Revenue, RevenueCategory } from '../../src/types/index.js';
import { mapBankAccountRow, mapExpenseRow } from '../../src/lib/financialRowMappers.js';

export interface LinkRecord {
  id: string;
  userId: string;
  organizationId: string;
}

export interface ContextTurn {
  papel: 'user' | 'assistant';
  conteudo: string;
}

export interface CompanyFinancialSnapshot {
  revenues: Revenue[];
  expenses: Expense[];
  revenueCategories: RevenueCategory[];
  expenseCategories: ExpenseCategory[];
  bankAccounts: BankAccount[];
}

export interface AiUsageRow {
  organization_id: string;
  user_id: string;
  rota: string;
  provedor: string;
  modelo: string;
  tokens_entrada: number;
  tokens_saida: number;
  custo_usd: number;
  request_id: string;
}

export interface WhatsappRepo {
  consumeLinkCode(codeHash: string, numero: string): Promise<LinkRecord | null>;
  countRecentFailedAttempts(numeroHash: string, sinceIso: string): Promise<number>;
  recordFailedAttempt(numeroHash: string): Promise<void>;
  findActiveLink(numero: string): Promise<LinkRecord | null>;
  revokeLink(linkId: string): Promise<void>;
  touchLink(linkId: string): Promise<void>;
  getMemberRole(organizationId: string, userId: string): Promise<string | null>;
  getOrganizationName(organizationId: string): Promise<string | null>;
  isAccessBlocked(organizationId: string, userId: string): Promise<boolean>;
  loadContext(linkId: string, limit: number, sinceIso: string): Promise<ContextTurn[]>;
  appendContext(linkId: string, turns: ContextTurn[], purgeBeforeIso: string): Promise<void>;
  loadFinancialData(organizationId: string): Promise<CompanyFinancialSnapshot>;
  saveAiUsage(rows: AiUsageRow[]): Promise<void>;
}

export class RepoError extends Error {
  constructor(operation: string, detail?: string) {
    // Só a operação e o código do erro do banco; nunca valores.
    super(`Falha no banco (${operation})${detail ? `: ${detail}` : ''}`);
    this.name = 'RepoError';
  }
}

const PAGE = 1000;

function dbError(operation: string, error: any): RepoError {
  return new RepoError(operation, error?.code ? String(error.code) : undefined);
}

export class SupabaseWhatsappRepo implements WhatsappRepo {
  constructor(private readonly db: SupabaseClient) {}

  async consumeLinkCode(codeHash: string, numero: string): Promise<LinkRecord | null> {
    const { data, error } = await this.db.rpc('whatsapp_consumir_codigo', { p_code_hash: codeHash, p_numero: numero });
    if (error) throw dbError('consumir_codigo', error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.vinculo_id) return null;
    return { id: row.vinculo_id, userId: row.user_id, organizationId: row.organization_id };
  }

  async countRecentFailedAttempts(numeroHash: string, sinceIso: string): Promise<number> {
    const { count, error } = await this.db
      .from('whatsapp_tentativas_vinculo')
      .select('id', { count: 'exact', head: true })
      .eq('numero_hash', numeroHash)
      .gte('created_at', sinceIso);
    if (error) throw dbError('contar_tentativas', error);
    return count || 0;
  }

  async recordFailedAttempt(numeroHash: string): Promise<void> {
    const { error } = await this.db.from('whatsapp_tentativas_vinculo').insert({ numero_hash: numeroHash });
    if (error) throw dbError('registrar_tentativa', error);
  }

  async findActiveLink(numero: string): Promise<LinkRecord | null> {
    const { data, error } = await this.db
      .from('whatsapp_vinculos')
      .select('id, user_id, organization_id')
      .eq('numero', numero)
      .is('revoked_at', null)
      .maybeSingle();
    if (error) throw dbError('buscar_vinculo', error);
    if (!data) return null;
    return { id: data.id, userId: data.user_id, organizationId: data.organization_id };
  }

  async revokeLink(linkId: string): Promise<void> {
    const { error } = await this.db
      .from('whatsapp_vinculos')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', linkId)
      .is('revoked_at', null);
    if (error) throw dbError('desvincular', error);
    await this.db.from('whatsapp_contexto').delete().eq('vinculo_id', linkId);
  }

  async touchLink(linkId: string): Promise<void> {
    await this.db.from('whatsapp_vinculos').update({ last_message_at: new Date().toISOString() }).eq('id', linkId);
  }

  async getMemberRole(organizationId: string, userId: string): Promise<string | null> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('role')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw dbError('papel_usuario', error);
    return data ? String(data.role || '').toLowerCase() : null;
  }

  async getOrganizationName(organizationId: string): Promise<string | null> {
    const { data } = await this.db.from('organizations').select('name').eq('id', organizationId).maybeSingle();
    return data?.name ? String(data.name) : null;
  }

  async isAccessBlocked(organizationId: string, userId: string): Promise<boolean> {
    const { data, error } = await this.db.rpc('whatsapp_situacao_acesso', {
      p_organization_id: organizationId,
      p_user_id: userId,
    });
    // Mesma postura do app (AccessGate): se não der para ler a situação, não bloqueia.
    if (error || !data) return false;
    return Boolean((data as any).bloqueado);
  }

  async loadContext(linkId: string, limit: number, sinceIso: string): Promise<ContextTurn[]> {
    const { data, error } = await this.db
      .from('whatsapp_contexto')
      .select('papel, conteudo, created_at')
      .eq('vinculo_id', linkId)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return [];
    return ((data as any[]) || []).reverse().map((r) => ({ papel: r.papel, conteudo: r.conteudo }));
  }

  async appendContext(linkId: string, turns: ContextTurn[], purgeBeforeIso: string): Promise<void> {
    if (turns.length) {
      await this.db.from('whatsapp_contexto').insert(turns.map((t) => ({ vinculo_id: linkId, ...t })));
    }
    await this.db.from('whatsapp_contexto').delete().lt('created_at', purgeBeforeIso);
  }

  private async selectAll(table: string, organizationId: string): Promise<any[]> {
    const rows: any[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.db
        .from(table)
        .select('*')
        .eq('company_id', organizationId)
        .order('id')
        .range(from, from + PAGE - 1);
      if (error) throw dbError(`ler_${table}`, error);
      const batch = (data as any[]) || [];
      // Defesa extra contra acesso cruzado: descarta qualquer linha de outra empresa.
      rows.push(...batch.filter((r) => r.company_id === organizationId));
      if (batch.length < PAGE) break;
    }
    return rows;
  }

  async loadFinancialData(organizationId: string): Promise<CompanyFinancialSnapshot> {
    const [revenues, expenses, revenueCategories, expenseCategories, bankAccounts] = await Promise.all([
      this.selectAll('revenues', organizationId),
      this.selectAll('expenses', organizationId),
      this.selectAll('revenue_categories', organizationId),
      this.selectAll('expense_categories', organizationId),
      this.selectAll('bank_accounts', organizationId),
    ]);
    return {
      // Receitas: o app usa as linhas do banco como vêm (App.tsx, loadCompanyRevenues).
      revenues: revenues as Revenue[],
      expenses: expenses.map(mapExpenseRow),
      revenueCategories: revenueCategories.map((r) => ({
        id: r.id,
        company_id: r.company_id,
        name: r.name,
        type: r.type,
        active: r.active !== false,
      })) as RevenueCategory[],
      expenseCategories: expenseCategories.map((r) => ({
        id: r.id,
        company_id: r.company_id,
        name: r.name,
        group: r.group,
        type: r.type,
        active: r.active !== false,
      })) as ExpenseCategory[],
      bankAccounts: bankAccounts.map(mapBankAccountRow),
    };
  }

  async saveAiUsage(rows: AiUsageRow[]): Promise<void> {
    if (!rows.length) return;
    const { error } = await this.db.from('assistente_uso_ia').insert(rows);
    if (error) console.log(JSON.stringify({ scope: 'whatsapp-webhook', level: 'warn', action: 'usage_save_failed' }));
  }
}

let cached: SupabaseWhatsappRepo | null = null;

/** Repositório com a chave de serviço, ou null se o Supabase não estiver configurado. */
export function createWhatsappRepo(env: Record<string, string | undefined> = process.env): WhatsappRepo | null {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  if (!cached) {
    cached = new SupabaseWhatsappRepo(
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    );
  }
  return cached;
}
