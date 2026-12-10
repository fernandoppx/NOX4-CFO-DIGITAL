// Assistente financeiro do WhatsApp — etapa 2A: vinculação e consultas somente leitura.
//
// Recebe o texto de um número já autorizado (lista do piloto) e devolve o texto da
// resposta. Não grava lançamentos. Toda leitura de dados é da empresa do vínculo.

import { createHash, randomUUID } from 'node:crypto';
import { runQuery, todayInSaoPaulo, QUERY_LABELS } from './financeQueries.js';
import { classifyWithAi, matchRules, parseLinkCommand, type AiIntentDeps, type Intent } from './whatsappIntent.js';
import { canonicalNumber, numberHash } from './phone.js';
import type { WhatsappRepo } from './whatsappRepo.js';
import { ALERTS_OFF_REPLY, ALERTS_ON_REPLY, handleMarkPaid, hasRecentAlert } from './billAlerts.js';
import {
  cancelPending,
  chooseCategory,
  confirmPending,
  proposeFromMedia,
  proposeFromText,
  type EntryDeps,
  type MediaInput,
} from './whatsappEntries.js';

export type { MediaInput };

export const GREETING_REPLY = 'Olá! Eu sou o assistente financeiro do NOX4 CFO. Como posso ajudar?';

export const HELP_REPLY = [
  'Posso responder, com os dados registrados no NOX4:',
  '• Qual foi minha última saída?',
  '• Qual foi minha última entrada?',
  '• Quanto gastei este mês?',
  '• Quanto tenho para pagar?',
  '• Quanto tenho para receber?',
  '• Qual meu saldo registrado?',
  '• Qual foi meu lucro este mês?',
  '• Qual foi meu maior gasto este mês?',
  '• Quais contas paguei este mês? (lista)',
  '• Quais entradas tive este mês? (lista)',
  'Para gastos, lucro e listas, dá para citar o mês: "saídas de novembro", "lucro do mês passado".',
  '',
  'Para lançar (Proprietário ou Financeiro): envie a foto ou o PDF do comprovante, ou escreva, por exemplo, "paguei 120 de luz ontem no pix". Eu mostro a prévia e só gravo depois do seu SIM.',
  'Alerta de contas: todo dia às 8h eu aviso as contas atrasadas ou vencendo em até 3 dias. Responda com os números das que já pagou (ex.: 1 3) ou "todas". Para desligar: parar alertas',
  'Para desconectar este número, envie: desvincular',
].join('\n');

export const NOT_LINKED_REPLY = [
  'Este número ainda não está vinculado a uma conta do NOX4.',
  'No app, abra Configurações → WhatsApp, gere um código e envie aqui:',
  'vincular 123456',
].join('\n');

export const MEDIA_SOON_REPLY =
  'Para ler comprovantes, vincule este número primeiro: no app, Configurações → WhatsApp → Gerar código.';

export const UNKNOWN_REPLY = 'Ainda não sei responder isso pelo WhatsApp. ' + HELP_REPLY;
export const AI_DOWN_REPLY =
  'Não consegui entender a pergunta agora. Tente com outras palavras ou envie "ajuda" para ver o que eu respondo.';
export const ORG_DISABLED_REPLY =
  'O WhatsApp do NOX4 não está liberado para a empresa vinculada a este número. Fale com o suporte do NOX4.';
export const BLOCKED_REPLY =
  'O acesso da sua empresa ao NOX4 está suspenso. Regularize pelo app para voltar a consultar por aqui.';
export const NO_ACCESS_REPLY =
  'Seu usuário não tem mais acesso à empresa vinculada a este número. O vínculo foi removido. Gere um novo código no app, se precisar.';
export const LINK_FAIL_REPLY = 'Código inválido ou expirado. Gere um novo no app (Configurações → WhatsApp) e envie "vincular" seguido do código.';
export const LINK_LOCKED_REPLY = 'Muitas tentativas com código errado. Aguarde uma hora e gere um novo código no app.';
export const ERROR_REPLY = 'Tive um problema para consultar seus dados agora. Tente de novo em alguns minutos.';

const MAX_FAILED_LINK_ATTEMPTS = 5;
const CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;

export interface AssistantDeps {
  repo: WhatsappRepo;
  now?: () => Date;
  ai?: AiIntentDeps;
  log?: (entry: Record<string, unknown>) => void;
  /** Substitui a leitura de comprovante/texto (testes). */
  entries?: Pick<EntryDeps, 'interpretReceipt' | 'interpretText'>;
}

export interface AssistantResult {
  reply: string;
  /** Resumo seguro para log (sem número, texto nem valores). */
  outcome: string;
}

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

async function handleLink(code: string, rawNumber: string, deps: AssistantDeps): Promise<AssistantResult> {
  const repo = deps.repo;
  const now = deps.now ? deps.now() : new Date();
  const nHash = numberHash(rawNumber);
  const since = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  if ((await repo.countRecentFailedAttempts(nHash, since)) >= MAX_FAILED_LINK_ATTEMPTS) {
    return { reply: LINK_LOCKED_REPLY, outcome: 'link_locked' };
  }
  const link = await repo.consumeLinkCode(hashCode(code), canonicalNumber(rawNumber));
  if (!link) {
    await repo.recordFailedAttempt(nHash);
    return { reply: LINK_FAIL_REPLY, outcome: 'link_failed' };
  }
  const org = (await repo.getOrganizationName(link.organizationId)) || 'sua empresa';
  return {
    reply: `Pronto! Este número foi vinculado a ${org} no NOX4.\n\n${HELP_REPLY}`,
    outcome: 'linked',
  };
}

/**
 * Processa a mensagem de um número autorizado e devolve a resposta.
 * `media` vem preenchido quando a mensagem é imagem/PDF/áudio (o texto é a legenda).
 */
export async function handleTextMessage(
  text: string,
  rawNumber: string,
  deps: AssistantDeps,
  media?: MediaInput
): Promise<AssistantResult> {
  const repo = deps.repo;
  const now = deps.now ? deps.now() : new Date();
  const entryDeps: EntryDeps = { repo, now: deps.now, ...(deps.entries || {}) };

  const code = media ? null : parseLinkCommand(text);
  if (code) return handleLink(code, rawNumber, deps);

  const link = await repo.findActiveLink(canonicalNumber(rawNumber));
  if (!link) {
    if (media) return { reply: MEDIA_SOON_REPLY, outcome: 'media_unlinked' };
    // Etapa 1 continua: "Olá" responde mesmo sem vínculo.
    const rules = matchRules(text);
    if (rules?.kind === 'greeting') return { reply: `${GREETING_REPLY}\n\n${NOT_LINKED_REPLY}`, outcome: 'greeting_unlinked' };
    return { reply: NOT_LINKED_REPLY, outcome: 'not_linked' };
  }

  // Permissão revalidada a cada mensagem: o usuário precisa continuar na empresa.
  const role = await repo.getMemberRole(link.organizationId, link.userId);
  if (!role) {
    await repo.revokeLink(link.id);
    return { reply: NO_ACCESS_REPLY, outcome: 'membership_lost' };
  }
  if (!(await repo.isOrgWhatsappEnabled(link.organizationId))) {
    return { reply: ORG_DISABLED_REPLY, outcome: 'org_disabled' };
  }
  if (await repo.isAccessBlocked(link.organizationId, link.userId)) {
    return { reply: BLOCKED_REPLY, outcome: 'access_blocked' };
  }
  await repo.touchLink(link.id);

  // Comprovante: não passa pela classificação de intenção.
  if (media) {
    const r = await proposeFromMedia(media, link, role, entryDeps);
    await repo.appendContext(
      link.id,
      [
        { papel: 'user', conteudo: `[enviou ${media.kind === 'document' ? 'um documento' : media.kind === 'image' ? 'uma imagem' : 'uma mídia'}]` },
        { papel: 'assistant', conteudo: '[respondido: prévia de lançamento]' },
      ],
      new Date(now.getTime() - CONTEXT_TTL_MS).toISOString()
    );
    return r;
  }

  let intent: Intent | null = matchRules(text, todayInSaoPaulo(now));
  let usedAi = false;
  if (!intent) {
    const history = await repo.loadContext(link.id, 6, new Date(now.getTime() - CONTEXT_TTL_MS).toISOString());
    const ai = await classifyWithAi(text, history, { ...(deps.ai || {}), todayIso: todayInSaoPaulo(now) });
    usedAi = true;
    intent = ai.intent;
    if (ai.usage.length) {
      const requestId = randomUUID();
      await repo.saveAiUsage(
        ai.usage.map((u) => ({
          organization_id: link.organizationId,
          user_id: link.userId,
          rota: 'whatsapp-consulta',
          provedor: u.provider,
          modelo: u.model,
          tokens_entrada: u.inputTokens,
          tokens_saida: u.outputTokens,
          custo_usd: u.costUsd,
          request_id: requestId,
        }))
      );
    }
  }

  let result: AssistantResult;
  switch (intent.kind) {
    case 'greeting':
      result = { reply: `${GREETING_REPLY}\n\n${HELP_REPLY}`, outcome: 'greeting' };
      break;
    case 'help':
      result = { reply: HELP_REPLY, outcome: 'help' };
      break;
    case 'unlink':
      await repo.revokeLink(link.id);
      return { reply: 'Número desvinculado do NOX4. Para vincular de novo, gere um código no app.', outcome: 'unlinked' };
    case 'entry_request':
      result = await proposeFromText(text, link, role, entryDeps);
      break;
    case 'confirm':
      result = await confirmPending(link, role, entryDeps);
      break;
    case 'cancel':
      result = await cancelPending(link, entryDeps);
      break;
    case 'choose_category': {
      // Um número sozinho: escolha de categoria se há prévia esperando categoria;
      // senão, resposta ao alerta de contas do dia.
      const pending = await repo.getOpenPending(link.id);
      if (!pending?.opcoesCategoria && (await hasRecentAlert(repo, link))) {
        result = await handleMarkPaid({ all: false, numbers: [intent.n] }, link, role, repo, now);
      } else {
        result = await chooseCategory(intent.n, link, role, entryDeps);
      }
      break;
    }
    case 'mark_paid': {
      if (intent.viaVerb && !intent.all) {
        // "paguei 50" pode ser um lançamento: só vale como baixa se casar com o alerta.
        const alert = await repo.getLatestAlert(link.id);
        const max = alert && alert.organizationId === link.organizationId ? alert.itens.length : 0;
        if (!max || intent.numbers.some((n) => n < 1 || n > max)) {
          result = await proposeFromText(text, link, role, entryDeps);
          break;
        }
      }
      result = await handleMarkPaid(intent.all ? { all: true } : { all: false, numbers: intent.numbers }, link, role, repo, now);
      break;
    }
    case 'alerts_off':
      await repo.setAlertsEnabled(link.id, false);
      result = { reply: ALERTS_OFF_REPLY, outcome: 'alerts_off' };
      break;
    case 'alerts_on':
      await repo.setAlertsEnabled(link.id, true);
      result = { reply: ALERTS_ON_REPLY, outcome: 'alerts_on' };
      break;
    case 'query': {
      const data = await repo.loadFinancialData(link.organizationId);
      const q = runQuery(intent.tool, data, { todayIso: todayInSaoPaulo(now), period: intent.period, month: intent.month });
      result = { reply: q.text, outcome: `query:${intent.tool}:${intent.month ? 'mes_citado' : intent.period}:${intent.source}` };
      break;
    }
    case 'unknown':
    default:
      result = intent.kind === 'unknown' && intent.source === 'ai_unavailable'
        ? { reply: AI_DOWN_REPLY, outcome: 'ai_unavailable' }
        : { reply: UNKNOWN_REPLY, outcome: 'unknown' };
  }

  // Contexto: o texto do usuário e só o NOME da consulta respondida (sem valores).
  const assistantMemo =
    intent.kind === 'query'
      ? `[respondido: ${QUERY_LABELS[intent.tool]}${intent.month ? ` (${intent.month})` : intent.period === 'mes_anterior' ? ' do mês anterior' : ''}]`
      : intent.kind === 'entry_request' || intent.kind === 'choose_category'
        ? '[respondido: prévia de lançamento]'
        : `[respondido: ${intent.kind}]`;
  await repo.appendContext(
    link.id,
    [
      { papel: 'user', conteudo: String(text).slice(0, 500) },
      { papel: 'assistant', conteudo: assistantMemo },
    ],
    new Date(now.getTime() - CONTEXT_TTL_MS).toISOString()
  );
  if (usedAi) result.outcome += ':ai';
  return result;
}
