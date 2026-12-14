import { GoogleGenAI, Type } from '@google/genai';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  AssistantProposedEntry,
  BankAccount,
  ClassificationRule,
  Client,
  CostCenter,
  ExpenseCategory,
  Product,
  RevenueCategory,
  StandardPaymentMethod,
} from '../types/index.js';
import {
  computeDeduplicationHash,
  expandInstallments,
  maskCpfLgpd,
  maskCpfsInText,
  matchClassificationRule,
  normalizePaymentMethod,
  MAX_ATTACHMENT_BYTES,
} from '../lib/assistantUtils.js';
import { normalizeTransactionStatus } from '../lib/financialEngine.js';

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

  return {
    ok: true,
    context: await loadOrgAssistantContext(
      userSupabase,
      companyId,
      userId,
      normalizedRole as 'owner' | 'finance'
    ),
  };
}

/**
 * Carrega o contexto da empresa usado pela IA (plano de contas, centros, clientes,
 * produtos, contas, regras aprendidas e fornecedores recentes).
 * Toda consulta filtra company_id; com o client do usuário vale também a RLS.
 * Usado pela Edge Function (sessão do app) e pelo WhatsApp (chave de serviço,
 * com a empresa vinda do vínculo do número).
 */
export async function loadOrgAssistantContext(
  userSupabase: SupabaseClient,
  companyId: string,
  userId: string,
  userRole: 'owner' | 'finance'
): Promise<AuthenticatedOrgContext> {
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
    userId,
    userRole,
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
