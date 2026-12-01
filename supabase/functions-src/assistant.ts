// Fonte da Edge Function "assistant" (Assistente de Lançamentos).
// NÃO edite supabase/functions/assistant/index.ts à mão: ele é gerado a partir
// deste arquivo e de src/server/assistantService.ts com `npm run build:assistant-fn`.
//
// Rotas (POST):
//   /functions/v1/assistant/interpret-text
//   /functions/v1/assistant/interpret-receipt
//   /functions/v1/assistant/interpret-statement
//
// Segredos necessários no Supabase: GEMINI_API_KEY (obrigatório) e
// GEMINI_FALLBACK_MODEL (opcional). SUPABASE_URL e SUPABASE_ANON_KEY já existem
// por padrão em toda Edge Function.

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
  authenticateAndLoadOrgContext,
  handleInterpretReceipt,
  handleInterpretStatement,
  handleInterpretText,
  isQuotaRateLimitError,
  isTransientAiError,
} from '../../src/server/assistantService';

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

async function routeInterpretText(req: Request, body: any): Promise<Response> {
  const { companyId, message, history, todayDate } = body || {};
  if (!message || typeof message !== 'string') {
    return json({ error: 'Mensagem é obrigatória.' }, 400);
  }
  const auth = await authenticateAndLoadOrgContext(req.headers.get('authorization') || undefined, companyId);
  if (!('context' in auth)) return json({ error: auth.error }, auth.status);
  try {
    const result = await handleInterpretText({
      ctx: auth.context,
      message: message.trim(),
      history: Array.isArray(history) ? history : [],
      todayDate,
    });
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
    const result = await handleInterpretReceipt({
      ctx: auth.context,
      fileBase64,
      mimeType: mimeType || 'application/octet-stream',
      fileName: fileName || 'comprovante',
      fileSize: Number(fileSize || 0),
      anexoUrl: anexoUrl || null,
      caption,
      todayDate,
    });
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
    const result = await handleInterpretStatement({
      ctx: auth.context,
      fileFormat,
      bankAccountId: bankAccountId || '',
      parsedTransactions,
      fileBase64,
      fileSize: Number(fileSize || 0),
      openingBalance,
      closingBalance,
    });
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
    return json({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    console.error('Erro inesperado no assistente:', error);
    return json({ error: 'Erro interno no assistente.' }, 500);
  }
});
