// Acesso ao Supabase para o WhatsApp (servidor, chave de serviço).
//
// Isolamento entre empresas: a chave de serviço ignora RLS, então TODA leitura de
// dados financeiros passa por loadFinancialData(organizationId), que filtra por
// company_id. O organizationId vem sempre do vínculo do número no banco, nunca da
// mensagem nem da IA.

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { BankAccount, Expense, ExpenseCategory, Revenue, RevenueCategory } from '../../src/types/index.js';
import { mapBankAccountRow, mapExpenseRow } from '../../src/lib/financialRowMappers.js';
import { loadOrgAssistantContext, type AuthenticatedOrgContext } from '../../src/server/assistantService.js';
import type { AssistantProposedEntry } from '../../src/types/index.js';

export const ATTACHMENT_BUCKET = 'assistente-anexos';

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

export interface FranchiseStatus {
  limit: number | null;
  used: number;
  plan: string;
  resetsAt: string;
}

export interface PendingEntry {
  id: string;
  vinculoId: string;
  organizationId: string;
  userId: string;
  origem: 'comprovante' | 'texto';
  entradas: AssistantProposedEntry[];
  anexoPath: string | null;
  expiresAt: string;
  /** Categorias oferecidas (em ordem) quando falta categoria na prévia. */
  opcoesCategoria?: { kind: 'expense' | 'revenue'; ids: string[] } | null;
}

export interface AlertTarget {
  id: string;
  userId: string;
  organizationId: string;
  numero: string;
}

export interface DueExpenseRow {
  id: string;
  supplier: string | null;
  description: string | null;
  amount: number;
  due_date: string;
  status: string;
}

export interface AlertItem {
  n: number;
  expense_id: string;
  valor: number;
  vencimento: string;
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
  isOrgWhatsappEnabled(organizationId: string): Promise<boolean>;
  isAccessBlocked(organizationId: string, userId: string): Promise<boolean>;
  loadContext(linkId: string, limit: number, sinceIso: string): Promise<ContextTurn[]>;
  appendContext(linkId: string, turns: ContextTurn[], purgeBeforeIso: string): Promise<void>;
  loadFinancialData(organizationId: string): Promise<CompanyFinancialSnapshot>;
  saveAiUsage(rows: AiUsageRow[]): Promise<void>;
  // ---- Etapa 2B: lançamentos com confirmação ----
  loadAssistantContext(organizationId: string, userId: string, role: 'owner' | 'finance'): Promise<AuthenticatedOrgContext>;
  getFranchise(organizationId: string): Promise<FranchiseStatus | null>;
  /** Cancela pendências abertas do vínculo e devolve os caminhos de anexo delas. */
  cancelOpenPending(vinculoId: string): Promise<string[]>;
  createPending(p: Omit<PendingEntry, 'id' | 'expiresAt'>): Promise<PendingEntry>;
  getOpenPending(vinculoId: string): Promise<(PendingEntry & { expired: boolean }) | null>;
  /** Trava a pendência para gravar (só uma confirmação vence). */
  claimPending(id: string): Promise<boolean>;
  updatePending(id: string, entradas: AssistantProposedEntry[], opcoesCategoria: PendingEntry['opcoesCategoria']): Promise<void>;
  finishPending(id: string, status: 'confirmado' | 'cancelado' | 'expirado' | 'falhou', lancamentos?: unknown): Promise<void>;
  findExistingByHash(organizationId: string, kind: 'expense' | 'revenue', hash: string): Promise<{ id: string } | null>;
  insertExpense(row: Record<string, unknown>): Promise<string>;
  insertRevenue(row: Record<string, unknown>): Promise<string>;
  deleteTransaction(kind: 'expense' | 'revenue', id: string, organizationId: string): Promise<void>;
  uploadAttachment(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  deleteAttachment(path: string): Promise<void>;
  // ---- Alertas de contas a pagar ----
  listAlertTargets(): Promise<AlertTarget[]>;
  listOpenExpensesDueBy(organizationId: string, untilIso: string): Promise<DueExpenseRow[]>;
  /** Registra o alerta do dia; false se já existe um para o vínculo nesse dia. */
  saveAlert(a: { vinculoId: string; organizationId: string; userId: string; dia: string; itens: AlertItem[] }): Promise<boolean>;
  deleteAlert(vinculoId: string, dia: string): Promise<void>;
  getLatestAlert(vinculoId: string): Promise<{ dia: string; itens: AlertItem[]; organizationId: string; userId: string } | null>;
  /** Marca como pagas as despesas ainda em aberto; devolve as que mudaram. */
  markExpensesPaid(organizationId: string, ids: string[], paidDate: string): Promise<DueExpenseRow[]>;
  setAlertsEnabled(vinculoId: string, enabled: boolean): Promise<void>;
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

  async isOrgWhatsappEnabled(organizationId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('organizations')
      .select('whatsapp_habilitado')
      .eq('id', organizationId)
      .maybeSingle();
    if (error) throw dbError('empresa_whatsapp', error);
    return Boolean(data?.whatsapp_habilitado);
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

  // ---- Etapa 2B ----
  async loadAssistantContext(organizationId: string, userId: string, role: 'owner' | 'finance') {
    return loadOrgAssistantContext(this.db, organizationId, userId, role);
  }

  async getFranchise(organizationId: string): Promise<FranchiseStatus | null> {
    const { data, error } = await this.db.rpc('assistente_franquia_ia', { p_organization_id: organizationId });
    if (error) return null;
    const r = (Array.isArray(data) ? data[0] : data) || {};
    return {
      limit: r.limite === null || r.limite === undefined ? null : Number(r.limite),
      used: Number(r.usadas || 0),
      plan: String(r.plano || ''),
      resetsAt: String(r.proximo_mes || ''),
    };
  }

  async cancelOpenPending(vinculoId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .update({ status: 'cancelado', resolved_at: new Date().toISOString() })
      .eq('vinculo_id', vinculoId)
      .eq('status', 'pendente')
      .select('anexo_path');
    if (error) throw dbError('cancelar_pendentes', error);
    return ((data as any[]) || []).map((r) => r.anexo_path).filter(Boolean);
  }

  async createPending(p: Omit<PendingEntry, 'id' | 'expiresAt'>): Promise<PendingEntry> {
    const { data, error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .insert({
        vinculo_id: p.vinculoId,
        organization_id: p.organizationId,
        user_id: p.userId,
        origem: p.origem,
        entradas: p.entradas,
        anexo_path: p.anexoPath,
        opcoes_categoria: p.opcoesCategoria ?? null,
      })
      .select('*')
      .single();
    if (error) throw dbError('criar_pendente', error);
    return pendingFromRow(data);
  }

  async getOpenPending(vinculoId: string) {
    const { data, error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .select('*')
      .eq('vinculo_id', vinculoId)
      .eq('status', 'pendente')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw dbError('ler_pendente', error);
    if (!data) return null;
    const p = pendingFromRow(data);
    return { ...p, expired: Date.parse(p.expiresAt) <= Date.now() };
  }

  async claimPending(id: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .update({ status: 'processando' })
      .eq('id', id)
      .eq('status', 'pendente')
      .gt('expires_at', new Date().toISOString())
      .select('id');
    if (error) throw dbError('travar_pendente', error);
    return Array.isArray(data) && data.length === 1;
  }

  async updatePending(id: string, entradas: AssistantProposedEntry[], opcoesCategoria: PendingEntry['opcoesCategoria']) {
    const { error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .update({ entradas, opcoes_categoria: opcoesCategoria ?? null })
      .eq('id', id)
      .eq('status', 'pendente');
    if (error) throw dbError('atualizar_pendente', error);
  }

  async finishPending(id: string, status: 'confirmado' | 'cancelado' | 'expirado' | 'falhou', lancamentos?: unknown) {
    const { error } = await this.db
      .from('whatsapp_lancamentos_pendentes')
      .update({ status, resolved_at: new Date().toISOString(), ...(lancamentos !== undefined ? { lancamentos } : {}) })
      .eq('id', id);
    if (error) throw dbError('finalizar_pendente', error);
  }

  async findExistingByHash(organizationId: string, kind: 'expense' | 'revenue', hash: string) {
    if (!hash) return null;
    const { data, error } = await this.db
      .from(kind === 'expense' ? 'expenses' : 'revenues')
      .select('id')
      .eq('company_id', organizationId)
      .eq('hash_deduplicacao', hash)
      .neq('status', 'cancelled')
      .limit(1)
      .maybeSingle();
    if (error) throw dbError('duplicidade', error);
    return data ? { id: String(data.id) } : null;
  }

  async insertExpense(row: Record<string, unknown>): Promise<string> {
    const { data, error } = await this.db.from('expenses').insert(row).select('id').single();
    if (error) throw dbError('inserir_despesa', error);
    return String(data.id);
  }

  async insertRevenue(row: Record<string, unknown>): Promise<string> {
    const { data, error } = await this.db.from('revenues').insert(row).select('id').single();
    if (error) throw dbError('inserir_receita', error);
    return String(data.id);
  }

  async deleteTransaction(kind: 'expense' | 'revenue', id: string, organizationId: string) {
    await this.db
      .from(kind === 'expense' ? 'expenses' : 'revenues')
      .delete()
      .eq('id', id)
      .eq('company_id', organizationId);
  }

  async uploadAttachment(path: string, bytes: Uint8Array, contentType: string) {
    const { error } = await this.db.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, bytes, { contentType, upsert: false, cacheControl: '3600' });
    if (error) throw new RepoError('salvar_anexo');
  }

  async listAlertTargets(): Promise<AlertTarget[]> {
    const { data, error } = await this.db
      .from('whatsapp_vinculos')
      .select('id, user_id, organization_id, numero, organizations!inner(whatsapp_habilitado)')
      .is('revoked_at', null)
      .eq('alertas_contas', true)
      .eq('organizations.whatsapp_habilitado', true);
    if (error) throw dbError('alvos_alerta', error);
    return ((data as any[]) || []).map((r) => ({ id: r.id, userId: r.user_id, organizationId: r.organization_id, numero: r.numero }));
  }

  async listOpenExpensesDueBy(organizationId: string, untilIso: string): Promise<DueExpenseRow[]> {
    const { data, error } = await this.db
      .from('expenses')
      .select('id, company_id, supplier, description, amount, due_date, status, is_equity_movement')
      .eq('company_id', organizationId)
      .lte('due_date', untilIso)
      .order('due_date')
      .limit(200);
    if (error) throw dbError('contas_vencendo', error);
    return ((data as any[]) || [])
      .filter((r) => r.company_id === organizationId && !r.is_equity_movement)
      .map((r) => ({
        id: r.id,
        supplier: r.supplier ?? null,
        description: r.description ?? null,
        amount: Number(r.amount) || 0,
        due_date: r.due_date,
        status: r.status,
      }));
  }

  async saveAlert(a: { vinculoId: string; organizationId: string; userId: string; dia: string; itens: AlertItem[] }): Promise<boolean> {
    const { error } = await this.db.from('whatsapp_alertas_contas').insert({
      vinculo_id: a.vinculoId,
      organization_id: a.organizationId,
      user_id: a.userId,
      dia: a.dia,
      itens: a.itens,
    });
    if (!error) return true;
    if (error.code === '23505') return false;
    throw dbError('salvar_alerta', error);
  }

  async deleteAlert(vinculoId: string, dia: string): Promise<void> {
    await this.db.from('whatsapp_alertas_contas').delete().eq('vinculo_id', vinculoId).eq('dia', dia);
  }

  async getLatestAlert(vinculoId: string) {
    const { data, error } = await this.db
      .from('whatsapp_alertas_contas')
      .select('dia, itens, organization_id, user_id')
      .eq('vinculo_id', vinculoId)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw dbError('ler_alerta', error);
    if (!data) return null;
    return { dia: data.dia, itens: Array.isArray(data.itens) ? data.itens : [], organizationId: data.organization_id, userId: data.user_id };
  }

  async markExpensesPaid(organizationId: string, ids: string[], paidDate: string): Promise<DueExpenseRow[]> {
    if (!ids.length) return [];
    const { data, error } = await this.db
      .from('expenses')
      .update({ status: 'paid', paid_date: paidDate, payment_date: paidDate, updated_at: new Date().toISOString() })
      .eq('company_id', organizationId)
      .in('id', ids)
      .or('status.is.null,status.not.in.(paid,pago,cancelled,cancelado,received,recebido)')
      .select('id, supplier, description, amount, due_date, status');
    if (error) throw dbError('baixar_contas', error);
    return ((data as any[]) || []).map((r) => ({
      id: r.id,
      supplier: r.supplier ?? null,
      description: r.description ?? null,
      amount: Number(r.amount) || 0,
      due_date: r.due_date,
      status: r.status,
    }));
  }

  async setAlertsEnabled(vinculoId: string, enabled: boolean): Promise<void> {
    const { error } = await this.db.from('whatsapp_vinculos').update({ alertas_contas: enabled }).eq('id', vinculoId);
    if (error) throw dbError('preferencia_alerta', error);
  }

  async deleteAttachment(path: string) {
    await this.db.storage.from(ATTACHMENT_BUCKET).remove([path]);
  }
}

// ---------------------------------------------------------------------------
// Etapa 2B
// ---------------------------------------------------------------------------
const pendingFromRow = (r: any): PendingEntry => ({
  id: r.id,
  vinculoId: r.vinculo_id,
  organizationId: r.organization_id,
  userId: r.user_id,
  origem: r.origem,
  entradas: Array.isArray(r.entradas) ? r.entradas : [],
  anexoPath: r.anexo_path || null,
  expiresAt: r.expires_at,
  opcoesCategoria: r.opcoes_categoria && Array.isArray(r.opcoes_categoria.ids) ? r.opcoes_categoria : null,
});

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
