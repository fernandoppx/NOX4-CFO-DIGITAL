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

import {
  AI_OVERLOAD_USER_MESSAGE,
  AI_QUOTA_USER_MESSAGE,
  AiOverloadError,
  AiUsageRecord,
  authenticateAndLoadOrgContext,
  claudeModelName,
  isClaudeConfigured,
  withAiUsageCollector,
  handleInterpretReceipt,
  handleInterpretStatement,
  handleInterpretText,
  isQuotaRateLimitError,
  isTransientAiError,
} from '../../src/server/assistantService';
import { createClient } from '@supabase/supabase-js';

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
