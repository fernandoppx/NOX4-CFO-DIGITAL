// Lógica do webhook do WhatsApp (Evolution API 2.3.x) — etapa 1 (protótipo).
//
// Faz só isto: recebe MESSAGES_UPSERT, confere o segredo, ignora o que não é
// conversa individual de um número autorizado e responde "Olá" com a saudação.
// Não lê nem grava dados financeiros e não chama IA.
//
// Logs: nunca registram número, nome, conteúdo da mensagem nem credenciais.
// O id da mensagem aparece só como um resumo (hash) curto.

import { createHash, timingSafeEqual } from 'node:crypto';
import { EvolutionConfig, EvolutionConfigError, getEvolutionConfig, sendTextMessage } from './evolution.js';
import { IdempotencyStore, createIdempotencyStore } from './idempotency.js';

export const GREETING_REPLY = 'Olá! Eu sou o assistente financeiro do NOX4 CFO. Como posso ajudar?';

/** Header principal do segredo (configurado em "headers" do webhook na Evolution). */
export const SECRET_HEADER = 'x-nox4-webhook-secret';

export type IgnoreReason =
  | 'evento_nao_suportado'
  | 'instancia_diferente'
  | 'sem_mensagem'
  | 'enviada_pela_instancia'
  | 'grupo'
  | 'status_ou_transmissao'
  | 'numero_indisponivel'
  | 'numero_nao_autorizado'
  | 'duplicada'
  | 'sem_comando';

export interface WebhookDeps {
  env?: Record<string, string | undefined>;
  store?: IdempotencyStore;
  fetchImpl?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

const defaultLog = (entry: Record<string, unknown>) => {
  // Uma linha JSON por evento, sem dados pessoais.
  console.log(JSON.stringify({ scope: 'whatsapp-webhook', ...entry }));
};

export function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 10);
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Confere o segredo do webhook. Aceita, nesta ordem:
 *  1. header x-nox4-webhook-secret: <segredo>   (recomendado)
 *  2. header Authorization: Bearer <segredo>
 *  3. ?token=<segredo> na URL — só se WHATSAPP_WEBHOOK_ALLOW_QUERY_SECRET=true
 *     (alternativa para quem não conseguir configurar headers no webhook).
 */
export function isAuthorized(request: Request, env: Record<string, string | undefined>): boolean {
  const secret = (env.WHATSAPP_WEBHOOK_SECRET || '').trim();
  if (secret.length < 24) return false; // sem segredo forte configurado, recusa tudo
  const candidates: string[] = [];
  const header = request.headers.get(SECRET_HEADER);
  if (header) candidates.push(header.trim());
  const auth = request.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) candidates.push(auth.slice(7).trim());
  if ((env.WHATSAPP_WEBHOOK_ALLOW_QUERY_SECRET || '').toLowerCase() === 'true') {
    const token = new URL(request.url).searchParams.get('token');
    if (token) candidates.push(token.trim());
  }
  return candidates.some((c) => safeEqual(c, secret));
}

/** "messages.upsert", "MESSAGES_UPSERT" e "messages-upsert" viram MESSAGES_UPSERT. */
export function normalizeEvent(event: unknown): string {
  return String(event || '').trim().toUpperCase().replace(/[.\-]/g, '_');
}

const digits = (value: string) => value.replace(/\D/g, '');

/**
 * Variações do número para comparar com a lista autorizada. No Brasil, o WhatsApp
 * às vezes identifica o celular sem o 9 extra (55 + DDD + 8 dígitos).
 */
export function numberVariants(raw: string): string[] {
  const n = digits(raw);
  if (!n) return [];
  const variants = new Set([n]);
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') variants.add(n.slice(0, 4) + n.slice(5));
  if (n.startsWith('55') && n.length === 12) variants.add(n.slice(0, 4) + '9' + n.slice(4));
  return [...variants];
}

export function parseAllowedNumbers(value: string | undefined): Set<string> {
  const set = new Set<string>();
  for (const item of String(value || '').split(/[,;\s]+/)) {
    for (const v of numberVariants(item)) set.add(v);
  }
  return set;
}

/** Texto da mensagem (conversa simples, texto estendido ou mensagem temporária). */
export function extractText(message: any): string {
  if (!message || typeof message !== 'object') return '';
  const inner = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
  const text =
    inner.conversation ??
    inner.extendedTextMessage?.text ??
    inner.buttonsResponseMessage?.selectedDisplayText ??
    inner.listResponseMessage?.title ??
    '';
  return typeof text === 'string' ? text : '';
}

/** "Olá", "ola", "Olá!", " OLÁ. " → true. */
export function isGreeting(text: string): boolean {
  const normalized = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return normalized === 'ola';
}

/**
 * Número de quem enviou, a partir da chave da mensagem.
 * remoteJid "5512999999999@s.whatsapp.net" → número; endereços "@lid" usam
 * senderPn / remoteJidAlt (Evolution 2.3.x), quando vierem.
 */
export function senderNumber(key: any): string | null {
  const jid = String(key?.remoteJid || '');
  if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@c.us')) return digits(jid.split('@')[0]) || null;
  if (jid.endsWith('@lid')) {
    const alt = String(key?.senderPn || key?.remoteJidAlt || '');
    if (alt.includes('@s.whatsapp.net') || /^\d+$/.test(alt)) return digits(alt.split('@')[0]) || null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Processamento
// ---------------------------------------------------------------------------

type Outcome =
  | { status: 'ignored'; reason: IgnoreReason }
  | { status: 'replied' }
  | { status: 'error'; httpStatus: number; reason: string };

async function processMessage(
  item: any,
  config: EvolutionConfig,
  allowed: Set<string>,
  store: IdempotencyStore,
  fetchImpl: typeof fetch | undefined,
  log: (e: Record<string, unknown>) => void
): Promise<Outcome> {
  const key = item?.key;
  const messageId = typeof key?.id === 'string' ? key.id : '';
  if (!key || !messageId) return { status: 'ignored', reason: 'sem_mensagem' };
  const ref = shortHash(`${config.instance}:${messageId}`);

  if (key.fromMe === true) return { status: 'ignored', reason: 'enviada_pela_instancia' };

  const jid = String(key.remoteJid || '');
  if (jid.endsWith('@g.us')) return { status: 'ignored', reason: 'grupo' };
  if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
    return { status: 'ignored', reason: 'status_ou_transmissao' };
  }

  const number = senderNumber(key);
  if (!number) return { status: 'ignored', reason: 'numero_indisponivel' };
  if (!numberVariants(number).some((v) => allowed.has(v))) {
    return { status: 'ignored', reason: 'numero_nao_autorizado' };
  }

  // Só responde ao comando desta etapa. Outras mensagens não geram resposta.
  if (!isGreeting(extractText(item.message))) return { status: 'ignored', reason: 'sem_comando' };

  const idemKey = `${config.instance}:${messageId}`;
  if (!(await store.claim(idemKey))) return { status: 'ignored', reason: 'duplicada' };

  try {
    await sendTextMessage(config, number, GREETING_REPLY, { fetchImpl });
    log({ level: 'info', action: 'reply_sent', ref, command: 'saudacao' });
    return { status: 'replied' };
  } catch (error: any) {
    // Libera a chave para a Evolution poder reenviar o evento e tentarmos de novo.
    await store.release(idemKey);
    log({ level: 'error', action: 'reply_failed', ref, httpStatus: error?.status ?? null, error: String(error?.message || 'erro') });
    return { status: 'error', httpStatus: 502, reason: 'falha_ao_responder' };
  }
}

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Handler do POST /api/webhooks/whatsapp (Web Request → Response). */
export async function handleWhatsappWebhook(request: Request, deps: WebhookDeps = {}): Promise<Response> {
  const env = deps.env || process.env;
  const log = deps.log || defaultLog;

  if (!isAuthorized(request, env)) {
    log({ level: 'warn', action: 'rejected', reason: 'segredo_invalido' });
    return json({ error: 'unauthorized' }, 401);
  }

  let config: EvolutionConfig;
  try {
    config = getEvolutionConfig(env);
  } catch (error) {
    log({ level: 'error', action: 'config_error', error: error instanceof EvolutionConfigError ? error.message : 'config' });
    return json({ error: 'server_misconfigured' }, 500);
  }

  let payload: any;
  try {
    payload = await request.json();
  } catch {
    log({ level: 'warn', action: 'rejected', reason: 'json_invalido' });
    return json({ error: 'invalid_json' }, 400);
  }

  const event = normalizeEvent(payload?.event);
  if (event !== 'MESSAGES_UPSERT') {
    return json({ received: true, ignored: 'evento_nao_suportado' });
  }
  if (payload?.instance && String(payload.instance) !== config.instance) {
    log({ level: 'warn', action: 'ignored', reason: 'instancia_diferente' });
    return json({ received: true, ignored: 'instancia_diferente' });
  }

  const allowed = parseAllowedNumbers(env.WHATSAPP_ALLOWED_NUMBERS);
  const store = deps.store || createIdempotencyStore(env);
  const items: any[] = Array.isArray(payload?.data) ? payload.data : payload?.data ? [payload.data] : [];
  if (!items.length) return json({ received: true, ignored: 'sem_mensagem' });

  const outcomes: Outcome[] = [];
  for (const item of items) {
    try {
      outcomes.push(await processMessage(item, config, allowed, store, deps.fetchImpl, log));
    } catch (error: any) {
      log({ level: 'error', action: 'process_failed', error: String(error?.message || 'erro') });
      outcomes.push({ status: 'error', httpStatus: 500, reason: 'erro_interno' });
    }
  }

  for (const o of outcomes) {
    if (o.status === 'ignored' && o.reason !== 'sem_comando') log({ level: 'info', action: 'ignored', reason: o.reason });
  }

  const failed = outcomes.find((o) => o.status === 'error') as Extract<Outcome, { status: 'error' }> | undefined;
  if (failed) return json({ received: true, error: failed.reason }, failed.httpStatus);

  return json({
    received: true,
    replied: outcomes.filter((o) => o.status === 'replied').length,
    ignored: outcomes.filter((o) => o.status === 'ignored').map((o) => (o as any).reason),
    idempotency: store.kind,
  });
}
