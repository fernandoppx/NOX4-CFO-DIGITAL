import { supabase } from './supabase';
import {
  AssistantMessagePayload,
  AssistantMessageRecord,
  AssistantProposedEntry,
  BankAccount,
  ClassificationRule,
  Expense,
  Revenue,
  StatementReviewRow,
} from '../types';
import {
  computeDeduplicationHash,
  maskCpfsInText,
  sanitizeStorageFileName,
} from './assistantUtils';
import { ParsedStatementTransaction } from './statementParser';

const STORAGE_BUCKET = 'assistente-anexos';

async function getAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) {
    throw new AssistantApiError(
      'Sessão expirada. Faça login novamente para usar o assistente.',
      false,
      401
    );
  }
  return data.session.access_token;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadAssistantAttachment(
  companyId: string,
  file: File
): Promise<{ path: string; warning?: string }> {
  const safeName = sanitizeStorageFileName(file.name);
  const path = `${companyId}/${crypto.randomUUID()}_${safeName}`;

  const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType: file.type || undefined,
  });

  if (error) {
    console.warn('Upload para bucket assistente-anexos falhou:', error);
    throw new Error(
      `Não foi possível salvar o anexo com segurança (${error.message}). Verifique se a migração do Storage foi aplicada.`
    );
  }

  return { path };
}

export async function createAttachmentSignedUrl(
  storagePath: string,
  expiresInSeconds: number = 300
): Promise<string> {
  if (!storagePath) {
    throw new Error('Caminho de anexo inválido.');
  }
  if (/^https?:\/\//i.test(storagePath)) {
    return storagePath;
  }

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error('Não foi possível gerar o link seguro do anexo.');
  }

  return data.signedUrl;
}

// ============================================================================
// HISTÓRICO DE MENSAGENS (assistente_mensagens)
// ============================================================================
export async function loadAssistantMessages(
  companyId: string,
  userId?: string
): Promise<AssistantMessageRecord[]> {
  if (!companyId) return [];

  let query = supabase
    .from('assistente_mensagens')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: true })
    .limit(100);

  if (userId) {
    // Mantém compatibilidade: membros veem histórico da organização; usuário padrão vê seu histórico na empresa
  }

  const { data, error } = await query;
  if (error) {
    console.warn('Tabela assistente_mensagens indisponível ou erro ao carregar:', error.message);
    return [];
  }

  return (data as AssistantMessageRecord[]) || [];
}

export async function saveAssistantMessage(params: {
  companyId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  payload?: AssistantMessagePayload | null;
  attachmentUrl?: string | null;
}): Promise<AssistantMessageRecord | null> {
  try {
    const { data, error } = await supabase
      .from('assistente_mensagens')
      .insert({
        company_id: params.companyId,
        user_id: params.userId,
        role: params.role,
        content: maskCpfsInText(params.content),
        payload_json: params.payload || null,
        attachment_url: params.attachmentUrl || null,
      })
      .select()
      .single();

    if (error) {
      console.warn('Não foi possível persistir mensagem do assistente:', error.message);
      return null;
    }

    return data as AssistantMessageRecord;
  } catch (err: any) {
    console.warn('Exceção ao persistir mensagem do assistente:', err?.message || err);
    return null;
  }
}

export async function updateAssistantMessagePayload(
  messageId: string,
  companyId: string,
  payload: AssistantMessagePayload
): Promise<boolean> {
  if (!messageId || messageId.startsWith('local_') || !companyId) return false;
  const { data, error } = await supabase
    .from('assistente_mensagens')
    .update({ payload_json: payload })
    .eq('id', messageId)
    .eq('company_id', companyId)
    .select('id')
    .maybeSingle();

  if (error) {
    console.warn('Aviso ao atualizar estado do cartão no histórico:', error.message);
    return false;
  }
  return Boolean(data?.id);
}

export async function findExistingTransactionByHash(params: {
  companyId: string;
  kind: 'expense' | 'revenue';
  hash: string;
}): Promise<{ id: string; description: string; competence_date: string } | null> {
  const hash = (params.hash || '').trim();
  if (!params.companyId || !hash) return null;

  const table = params.kind === 'expense' ? 'expenses' : 'revenues';
  const { data, error } = await supabase
    .from(table)
    .select('id, description, competence_date, status')
    .eq('company_id', params.companyId)
    .eq('hash_deduplicacao', hash)
    .neq('status', 'cancelled')
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn('Erro ao verificar duplicidade por hash_deduplicacao no banco:', error.message);
    return null;
  }

  if (!data) return null;
  return {
    id: String((data as any).id),
    description: String((data as any).description || ''),
    competence_date: String((data as any).competence_date || ''),
  };
}

// ============================================================================
// REGRAS DE CLASSIFICAÇÃO (regras_classificacao)
// ============================================================================
export async function loadClassificationRules(companyId: string): Promise<ClassificationRule[]> {
  if (!companyId) return [];
  const { data, error } = await supabase
    .from('regras_classificacao')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('Tabela regras_classificacao indisponível:', error.message);
    return [];
  }

  return (data as ClassificationRule[]) || [];
}

export async function upsertClassificationRule(params: {
  companyId: string;
  userId: string;
  padrao: string;
  tipo: 'expense' | 'revenue';
  categoryId: string;
  costCenterId?: string | null;
  costNature?: string | null;
  paymentMethod?: string | null;
}): Promise<ClassificationRule | null> {
  const padraoClean = params.padrao.trim();
  if (!padraoClean || !params.categoryId) return null;

  const { data: existing } = await supabase
    .from('regras_classificacao')
    .select('id')
    .eq('company_id', params.companyId)
    .eq('tipo', params.tipo)
    .ilike('padrao', padraoClean)
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    const { data, error } = await supabase
      .from('regras_classificacao')
      .update({
        category_id: params.categoryId,
        cost_center_id: params.costCenterId || null,
        cost_nature: params.costNature || null,
        payment_method: params.paymentMethod || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .eq('company_id', params.companyId)
      .select()
      .single();

    if (error) throw error;
    return data as ClassificationRule;
  }

  const { data, error } = await supabase
    .from('regras_classificacao')
    .insert({
      company_id: params.companyId,
      padrao: padraoClean,
      tipo: params.tipo,
      category_id: params.categoryId,
      cost_center_id: params.costCenterId || null,
      cost_nature: params.costNature || null,
      payment_method: params.paymentMethod || null,
      criado_por: params.userId,
    })
    .select()
    .single();

  if (error) throw error;
  return data as ClassificationRule;
}

export async function updateClassificationRule(
  rule: ClassificationRule
): Promise<ClassificationRule> {
  const { data, error } = await supabase
    .from('regras_classificacao')
    .update({
      padrao: rule.padrao.trim(),
      tipo: rule.tipo,
      category_id: rule.category_id,
      cost_center_id: rule.cost_center_id || null,
      cost_nature: rule.cost_nature || null,
      payment_method: rule.payment_method || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', rule.id)
    .eq('company_id', rule.company_id)
    .select()
    .single();

  if (error) throw error;
  return data as ClassificationRule;
}

export async function deleteClassificationRule(
  ruleId: string,
  companyId: string
): Promise<void> {
  const { error } = await supabase
    .from('regras_classificacao')
    .delete()
    .eq('id', ruleId)
    .eq('company_id', companyId);

  if (error) throw error;
}

// ============================================================================
// CONTAS BANCÁRIAS (bank_accounts)
// ============================================================================
export async function createBankAccountInSupabase(params: {
  companyId: string;
  name: string;
  bank?: string;
  accountType?: 'checking' | 'investment' | 'cash';
  agency?: string;
  accountNumber?: string;
  openingBalance: number;
}): Promise<BankAccount> {
  const openBal = Number(params.openingBalance) || 0;
  const { data, error } = await supabase
    .from('bank_accounts')
    .insert({
      company_id: params.companyId,
      name: params.name.trim(),
      bank: (params.bank || '').trim(),
      account_type: params.accountType || 'checking',
      agency: params.agency?.trim() || null,
      account_number: (params.accountNumber || '').trim(),
      opening_balance: openBal,
      current_balance: openBal,
      active: true,
    })
    .select()
    .single();

  if (error) throw error;
  return { ...(data as BankAccount), active: (data as any).active !== false };
}

export async function updateBankAccountInSupabase(params: {
  id: string;
  companyId: string;
  name: string;
  bank?: string;
  accountType: 'checking' | 'investment' | 'cash';
  agency?: string;
  accountNumber?: string;
  openingBalance: number;
  previousOpeningBalance: number;
  currentBalance: number;
}): Promise<BankAccount> {
  const newOpening = Number(params.openingBalance) || 0;
  const delta = newOpening - (Number(params.previousOpeningBalance) || 0);
  const newCurrent = Number(((Number(params.currentBalance) || 0) + delta).toFixed(2));

  const { data, error } = await supabase
    .from('bank_accounts')
    .update({
      name: params.name.trim(),
      bank: (params.bank || '').trim(),
      account_type: params.accountType,
      agency: params.agency?.trim() || null,
      account_number: (params.accountNumber || '').trim(),
      opening_balance: newOpening,
      current_balance: newCurrent,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.id)
    .eq('company_id', params.companyId)
    .select()
    .single();

  if (error) throw error;
  return { ...(data as BankAccount), active: (data as any).active !== false };
}

export async function toggleBankAccountActiveInSupabase(params: {
  id: string;
  companyId: string;
  active: boolean;
}): Promise<BankAccount> {
  const { data, error } = await supabase
    .from('bank_accounts')
    .update({
      active: params.active,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.id)
    .eq('company_id', params.companyId)
    .select()
    .single();

  if (error) throw error;
  return { ...(data as BankAccount), active: (data as any).active !== false };
}

// ============================================================================
// CHAMADAS AO SERVIDOR DE IA (/api/assistant/* e /api/cfo-ai/*)
// ============================================================================
export const AI_OVERLOAD_CLIENT_MESSAGE =
  'A IA está sobrecarregada agora. Tente novamente em alguns segundos.';
export const AI_QUOTA_CLIENT_MESSAGE =
  'O limite de uso da IA foi atingido. Tente mais tarde ou fale com o administrador.';
export const AI_TIMEOUT_CLIENT_MESSAGE =
  'A IA demorou para responder (tempo esgotado). Tente novamente em alguns segundos.';
export const AI_NETWORK_CLIENT_MESSAGE =
  'Falha de conexão com o servidor. Verifique sua internet e tente novamente.';

export class AssistantApiError extends Error {
  public readonly retryable: boolean;
  public readonly status?: number;
  public readonly code?: string;
  constructor(message: string, retryable = false, status?: number, code?: string) {
    super(message);
    this.name = 'AssistantApiError';
    this.retryable = retryable;
    this.status = status;
    this.code = code;
  }
}

export function isNetworkErrorLike(err: any): boolean {
  if (!err) return false;
  const name = String(err?.name || '');
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    (name === 'TypeError' &&
      (msg.includes('fetch') || msg.includes('network') || msg.includes('load failed'))) ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
    msg.includes('err_internet') ||
    msg.includes('econnrefused')
  );
}

export function sanitizeAiClientError(
  status: number,
  rawErrorText: string | undefined | null,
  fallbackMsg: string,
  errorCode?: string | null
): AssistantApiError {
  const msg = String(rawErrorText || '').trim();
  const lower = msg.toLowerCase();
  const normalizedCode = String(errorCode || '').trim().toUpperCase();
  const looksOpaque =
    msg.startsWith('{') || msg.startsWith('[') || msg.startsWith('<');
  const safeReadable = msg && !looksOpaque ? msg : '';

  if (normalizedCode === 'AI_LIMIT') {
    // Franquia mensal de leituras com IA do plano atingida: não adianta tentar de novo.
    return new AssistantApiError(
      safeReadable || 'A franquia de leituras com IA deste mês acabou.',
      false,
      status || 429,
      'AI_LIMIT'
    );
  }

  if (normalizedCode === 'AI_QUOTA') {
    return new AssistantApiError(
      safeReadable || AI_QUOTA_CLIENT_MESSAGE,
      true,
      status || 503,
      'AI_QUOTA'
    );
  }

  if (normalizedCode === 'AI_OVERLOAD') {
    return new AssistantApiError(
      safeReadable || AI_OVERLOAD_CLIENT_MESSAGE,
      true,
      status || 503,
      'AI_OVERLOAD'
    );
  }

  if (status === 401) {
    return new AssistantApiError(
      safeReadable || 'Sua sessão expirou. Faça login novamente para continuar.',
      false,
      401,
      'AUTH_EXPIRED'
    );
  }

  if (status === 403) {
    return new AssistantApiError(
      safeReadable || 'Você não tem permissão para realizar esta operação nesta empresa.',
      false,
      403,
      'FORBIDDEN'
    );
  }

  const isTimeout =
    status === 408 ||
    status === 504 ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted');

  if (isTimeout) {
    return new AssistantApiError(
      AI_TIMEOUT_CLIENT_MESSAGE,
      true,
      status || 504,
      'AI_TIMEOUT'
    );
  }

  if (lower.includes('limite de uso da ia')) {
    return new AssistantApiError(
      AI_QUOTA_CLIENT_MESSAGE,
      true,
      status || 503,
      'AI_QUOTA'
    );
  }

  const isOverload =
    [429, 502, 503].includes(status) ||
    lower.includes('sobrecarregada') ||
    lower.includes('high demand') ||
    lower.includes('503') ||
    lower.includes('429') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('aioverloaderror');

  if (isOverload) {
    return new AssistantApiError(
      AI_OVERLOAD_CLIENT_MESSAGE,
      true,
      status || 503,
      'AI_OVERLOAD'
    );
  }

  if (status >= 500) {
    return new AssistantApiError(
      safeReadable || fallbackMsg || 'Erro interno no servidor ao processar a solicitação.',
      false,
      status,
      'SERVER_ERROR'
    );
  }

  return new AssistantApiError(safeReadable || fallbackMsg, false, status, 'SERVER_ERROR');
}

// Endereço da Edge Function do Supabase que roda a IA do assistente.
// (Em produção a Vercel serve só o front; o servidor Express não existe lá.)
function assistantEndpoint(
  route: 'interpret-text' | 'interpret-receipt' | 'interpret-statement' | 'usage-summary'
): string {
  const base = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  return `${base}/functions/v1/assistant/${route}`;
}

function assistantHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    apikey: String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''),
  };
}

async function fetchAiWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 180000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new AssistantApiError(AI_TIMEOUT_CLIENT_MESSAGE, true, 504, 'AI_TIMEOUT');
    }
    if (isNetworkErrorLike(err)) {
      throw new AssistantApiError(AI_NETWORK_CLIENT_MESSAGE, true, 0, 'AI_NETWORK');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function parseAiResponseJson(resp: Response, fallbackMsg: string): Promise<any> {
  const text = await resp.text().catch(() => '');
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!resp.ok) {
    throw sanitizeAiClientError(
      resp.status,
      parsed?.error || text,
      fallbackMsg,
      parsed?.code
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new AssistantApiError(
      fallbackMsg || 'Resposta inválida recebida do servidor.',
      false,
      resp.status,
      'SERVER_ERROR'
    );
  }
  return parsed;
}

export async function interpretTextWithAssistant(params: {
  companyId: string;
  message: string;
  history: Array<{ role: string; content: string }>;
}): Promise<{
  reply: string;
  needsClarification: boolean;
  entries: AssistantProposedEntry[];
}> {
  const token = await getAccessToken();
  const todayDate = new Date().toISOString().slice(0, 10);

  const resp = await fetchAiWithTimeout(assistantEndpoint('interpret-text'), {
    method: 'POST',
    headers: assistantHeaders(token),
    body: JSON.stringify({
      companyId: params.companyId,
      message: params.message,
      history: params.history,
      todayDate,
    }),
  });

  const data = await parseAiResponseJson(resp, 'Erro ao interpretar mensagem no servidor.');
  if (typeof data.reply !== 'string' && !Array.isArray(data.entries)) {
    throw new AssistantApiError('Resposta incompleta do assistente. Tente novamente.', true, 500);
  }
  return data;
}

export async function interpretReceiptWithAssistant(params: {
  companyId: string;
  file: File;
  anexoUrl?: string | null;
  caption?: string;
}): Promise<{
  reply: string;
  needsClarification: boolean;
  entries: AssistantProposedEntry[];
}> {
  const token = await getAccessToken();
  const fileBase64 = await fileToBase64(params.file);
  const todayDate = new Date().toISOString().slice(0, 10);

  const resp = await fetchAiWithTimeout(assistantEndpoint('interpret-receipt'), {
    method: 'POST',
    headers: assistantHeaders(token),
    body: JSON.stringify({
      companyId: params.companyId,
      fileBase64,
      mimeType: params.file.type || 'application/octet-stream',
      fileName: params.file.name,
      fileSize: params.file.size,
      anexoUrl: params.anexoUrl || null,
      caption: params.caption,
      todayDate,
    }),
  });

  const data = await parseAiResponseJson(resp, 'Erro ao analisar comprovante.');
  if (typeof data.reply !== 'string' && !Array.isArray(data.entries)) {
    throw new AssistantApiError('Resposta incompleta ao analisar comprovante. Tente novamente.', true, 500);
  }
  return data;
}

export async function interpretStatementWithAssistant(params: {
  companyId: string;
  fileFormat: 'OFX' | 'CSV' | 'PDF';
  bankAccountId: string;
  parsedTransactions?: ParsedStatementTransaction[];
  file?: File;
  openingBalance?: number | null;
  closingBalance?: number | null;
}): Promise<{
  transactions: Array<{
    date: string;
    originalDescription: string;
    amount: number;
    direction: 'outflow' | 'inflow';
    entryKind: 'expense' | 'revenue' | 'transfer';
    supplierOrClientName: string;
    client_id?: string;
    category_id: string;
    cost_center_id?: string;
    cost_nature: 'FIXED' | 'VARIABLE';
    payment_method: string;
    is_equity_movement: boolean;
    needsAttention: boolean;
    attentionReason?: string;
    matched_rule_id?: string;
    hash_deduplicacao: string;
  }>;
  openingBalance?: number | null;
  closingBalance?: number | null;
  balanceMismatchWarning?: string | null;
  detectedBankInfo?: { bank?: string; agency?: string; accountNumber?: string };
}> {
  const token = await getAccessToken();
  const fileBase64 = params.fileFormat === 'PDF' && params.file ? await fileToBase64(params.file) : undefined;

  const resp = await fetchAiWithTimeout(assistantEndpoint('interpret-statement'), {
    method: 'POST',
    headers: assistantHeaders(token),
    body: JSON.stringify({
      companyId: params.companyId,
      fileFormat: params.fileFormat,
      bankAccountId: params.bankAccountId,
      parsedTransactions: params.parsedTransactions,
      fileBase64,
      fileSize: params.file?.size,
      openingBalance: params.openingBalance,
      closingBalance: params.closingBalance,
    }),
  });

  const data = await parseAiResponseJson(resp, 'Erro ao interpretar extrato bancário.');
  if (!Array.isArray(data.transactions)) {
    throw new AssistantApiError('Resposta incompleta ao processar extrato. Tente novamente.', true, 500);
  }
  return data;
}

export async function askCfoAiChat(params: {
  companyId: string;
  message: string;
  history?: Array<{ role: string; content: string }>;
  financialContext: Record<string, any>;
}): Promise<{ reply: string }> {
  const token = await getAccessToken();
  const resp = await fetchAiWithTimeout('/api/cfo-ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  return parseAiResponseJson(resp, 'Erro ao processar análise do CFO IA.');
}

export async function askCfoAiInsights(params: {
  companyId: string;
  financialContext: Record<string, any>;
}): Promise<{ insight: string }> {
  const token = await getAccessToken();
  const resp = await fetchAiWithTimeout('/api/cfo-ai/insights', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  return parseAiResponseJson(resp, 'Erro ao gerar insights do CFO IA.');
}

// ============================================================================
// PERSISTÊNCIA TRANSACIONAL DE EXTRATO (FASE 3)
// ============================================================================
export async function commitStatementBatchToSupabase(params: {
  companyId: string;
  bankAccountId: string;
  anexoUrl?: string | null;
  rows: StatementReviewRow[];
  userId: string;
}): Promise<{
  insertedExpenses: Expense[];
  insertedRevenues: Revenue[];
  settledExpenseIds: string[];
  settledRevenueIds: string[];
}> {
  const activeRows = params.rows.filter((r) => r.selected && r.actionMode !== 'ignore' && r.entryKind !== 'transfer');

  const novasDespesas: any[] = [];
  const novasReceitas: any[] = [];
  const baixasDespesas: any[] = [];
  const baixasReceitas: any[] = [];

  for (const row of activeRows) {
    const hash =
      row.hash_deduplicacao ||
      computeDeduplicationHash(
        params.companyId,
        params.bankAccountId,
        row.date,
        row.amount,
        row.originalDescription
      );

    if (row.actionMode === 'settle' && row.matchedTransactionId) {
      if (row.matchedTransactionType === 'expense') {
        baixasDespesas.push({
          id: row.matchedTransactionId,
          paid_date: row.date,
          hash_deduplicacao: hash,
        });
      } else if (row.matchedTransactionType === 'revenue') {
        baixasReceitas.push({
          id: row.matchedTransactionId,
          received_date: row.date,
          hash_deduplicacao: hash,
        });
      }
      continue;
    }

    if (row.entryKind === 'expense') {
      if (!row.category_id) {
        throw new Error(`Selecione uma categoria para a despesa "${row.supplierOrClientName}".`);
      }
      novasDespesas.push({
        category_id: row.category_id,
        cost_center_id: row.cost_center_id || null,
        supplier: row.supplierOrClientName || null,
        description: row.originalDescription,
        amount: row.amount,
        cost_nature: row.cost_nature || 'VARIABLE',
        competence_date: row.date,
        due_date: row.date,
        paid_date: row.date,
        status: 'paid',
        payment_method: row.payment_method || 'unspecified',
        is_equity_movement: Boolean(row.is_equity_movement),
        notes: row.notes || 'Lançado via importação de extrato',
        conta_bancaria_id: params.bankAccountId || null,
        anexo_url: params.anexoUrl || null,
        hash_deduplicacao: hash,
      });
    } else if (row.entryKind === 'revenue') {
      if (!row.category_id) {
        throw new Error(`Selecione uma categoria para a receita "${row.supplierOrClientName}".`);
      }
      novasReceitas.push({
        client_id: row.client_id || null,
        product_id: row.product_id || null,
        cost_center_id: row.cost_center_id || null,
        category_id: row.category_id,
        description: row.supplierOrClientName || row.originalDescription,
        gross_amount: row.amount,
        tax_amount: 0,
        commission_amount: 0,
        other_deductions: 0,
        net_amount: row.amount,
        competence_date: row.date,
        due_date: row.date,
        received_date: row.date,
        status: 'received',
        payment_method: row.payment_method || 'unspecified',
        notes: row.notes || 'Lançado via importação de extrato',
        conta_bancaria_id: params.bankAccountId || null,
        anexo_url: params.anexoUrl || null,
        hash_deduplicacao: hash,
      });
    }
  }

  // Executa via RPC atômica no Postgres (tudo ou nada)
  const { data: rpcData, error: rpcError } = await supabase.rpc('processar_lote_extrato', {
    p_company_id: params.companyId,
    p_conta_bancaria_id: params.bankAccountId || null,
    p_anexo_url: params.anexoUrl || null,
    p_novas_despesas: novasDespesas,
    p_novas_receitas: novasReceitas,
    p_baixas_despesas: baixasDespesas,
    p_baixas_receitas: baixasReceitas,
  });

  if (rpcError) {
    throw new Error(
      `Falha transacional ao gravar extrato: ${rpcError.message}. Nenhuma linha foi gravada.`
    );
  }

  const insertedExpIds: string[] = Array.isArray(rpcData?.inserted_expense_ids)
    ? rpcData.inserted_expense_ids
    : [];
  const insertedRevIds: string[] = Array.isArray(rpcData?.inserted_revenue_ids)
    ? rpcData.inserted_revenue_ids
    : [];

  let insertedExpenses: Expense[] = [];
  let insertedRevenues: Revenue[] = [];

  if (insertedExpIds.length > 0) {
    const { data } = await supabase
      .from('expenses')
      .select('*')
      .eq('company_id', params.companyId)
      .in('id', insertedExpIds);
    insertedExpenses = (data as Expense[]) || [];
  }

  if (insertedRevIds.length > 0) {
    const { data } = await supabase
      .from('revenues')
      .select('*')
      .eq('company_id', params.companyId)
      .in('id', insertedRevIds);
    insertedRevenues = (data as Revenue[]) || [];
  }

  return {
    insertedExpenses,
    insertedRevenues,
    settledExpenseIds: baixasDespesas.map((b) => b.id),
    settledRevenueIds: baixasReceitas.map((b) => b.id),
  };
}

export interface AssistantUsageSummary {
  provider: 'claude' | 'gemini';
  model: string | null;
  budgetUsd: number;
  usedUsd: number;
  remainingUsd: number;
  percentUsed: number;
  inputTokens: number;
  outputTokens: number;
  requests: number;
  claudeRequests: number;
  geminiRequests: number;
  companyUsedUsd: number;
  avgCostPerRequestUsd: number;
  estimatedRemainingRequests: number | null;
  periodStart: string;
  resetsAt: string;
  /** Franquia mensal de leituras com IA da empresa (null = sem limite). */
  franchiseLimit: number | null;
  franchiseUsed: number;
  franchisePlan: string;
  franchiseResetsAt: string;
  /** Só o System Admin vê o crédito global de IA. */
  isSystemAdmin: boolean;
}

/** Consumo de IA no ciclo de crédito atual (estimado a partir dos tokens de cada chamada). */
export async function fetchAssistantUsageSummary(companyId: string): Promise<AssistantUsageSummary> {
  const token = await getAccessToken();
  const resp = await fetch(assistantEndpoint('usage-summary'), {
    method: 'POST',
    headers: assistantHeaders(token),
    body: JSON.stringify({ companyId }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data) {
    throw new Error(data?.error || 'Não foi possível carregar o consumo da IA.');
  }
  return data as AssistantUsageSummary;
}
