// Lançamentos pelo WhatsApp com confirmação — etapa 2B.
//
// Fluxo:
//   comprovante (imagem/PDF) ou texto  →  leitura com o MESMO módulo do app
//   (handleInterpretReceipt / handleInterpretText)  →  prévia guardada em
//   whatsapp_lancamentos_pendentes  →  usuário responde "sim"  →  grava em
//   expenses/revenues com as mesmas regras do Assistente do app.
//
// Garantias:
//   - nada é gravado sem "sim" do próprio número vinculado;
//   - só Proprietário/Financeiro lançam (Visualizador só consulta), conferido na
//     prévia e de novo na confirmação;
//   - duplicidade pelo hash_deduplicacao do app, antes da prévia e antes de gravar;
//   - "sim" repetido ou evento reenviado não grava duas vezes (trava da pendência);
//   - comprovante vai para o bucket privado assistente-anexos (mesmo do app) e é
//     apagado se a prévia for cancelada, expirar ou não puder ser lida.

import { randomUUID } from 'node:crypto';
import {
  handleInterpretReceipt,
  handleInterpretText,
  withAiUsageCollector,
  type AiUsageRecord,
  type AuthenticatedOrgContext,
} from '../../src/server/assistantService.js';
import {
  computeDeduplicationHash,
  getPaymentMethodLabel,
  maskCpfsInText,
  sanitizeStorageFileName,
  MAX_ATTACHMENT_BYTES,
} from '../../src/lib/assistantUtils.js';
import { expensePayload, toSystemPaymentMethod } from '../../src/lib/financialRowMappers.js';
import { normalizeTransactionStatus } from '../../src/lib/financialEngine.js';
import type { AssistantProposedEntry } from '../../src/types/index.js';
import { formatBRL, formatDateBR, todayInSaoPaulo } from './financeQueries.js';
import type { LinkRecord, PendingEntry, WhatsappRepo } from './whatsappRepo.js';

export const VIEWER_ENTRY_REPLY =
  'Seu perfil nesta empresa é Visualizador: pelo WhatsApp você pode consultar, mas só Proprietário ou Financeiro registram lançamentos.';
export const NO_PENDING_REPLY = 'Não há nenhum lançamento aguardando confirmação.';
export const EXPIRED_REPLY = 'A prévia expirou (vale 30 minutos) e nada foi lançado. Envie o comprovante ou a mensagem de novo.';
export const CANCELLED_REPLY = 'Cancelado. Nada foi lançado.';
export const ALREADY_HANDLED_REPLY = 'Esse lançamento já foi processado.';
export const MEDIA_TYPE_REPLY = 'Por aqui eu leio comprovantes em foto (JPG/PNG) ou PDF de até 10 MB. Áudio e outros arquivos ainda não.';
export const MEDIA_DOWNLOAD_FAIL_REPLY = 'Não consegui baixar o arquivo do WhatsApp. Tente enviar de novo.';
export const SAVE_FAIL_REPLY = 'Não consegui gravar o lançamento agora e nada ficou salvo. Tente de novo em alguns minutos ou lance pelo app.';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif', 'application/pdf']);
const MAX_ENTRIES = 12;

export type LinkedRole = 'owner' | 'finance' | 'viewer' | string;

export interface EntryDeps {
  repo: WhatsappRepo;
  now?: () => Date;
  /** Substitui a leitura por IA (testes). */
  interpretReceipt?: typeof handleInterpretReceipt;
  interpretText?: typeof handleInterpretText;
}

export interface MediaInput {
  kind: string;
  caption: string;
  download: () => Promise<{ base64: string; mimeType: string; fileName: string | null }>;
}

export interface EntryResult {
  reply: string;
  outcome: string;
}

// ---------------------------------------------------------------------------
// Franquia (mesma regra e mensagem da Edge Function "assistant")
// ---------------------------------------------------------------------------
async function franchiseBlockMessage(repo: WhatsappRepo, organizationId: string): Promise<string | null> {
  const f = await repo.getFranchise(organizationId);
  if (!f || f.limit === null || f.used < f.limit) return null;
  if (f.plan === 'teste') return 'Seu limite de leituras do período de teste acabou. Os lançamentos manuais continuam liberados no app.';
  const d = new Date(f.resetsAt);
  const when = Number.isNaN(d.getTime())
    ? 'o início do próximo ciclo'
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
  return `A franquia de ${f.limit} leituras com IA do seu plano neste ciclo acabou. Ela renova em ${when}. Até lá, lance pelo app.`;
}

async function saveUsage(repo: WhatsappRepo, link: LinkRecord, rota: string, usage: AiUsageRecord[]) {
  if (!usage.length) return;
  const requestId = randomUUID();
  await repo.saveAiUsage(
    usage.map((u) => ({
      organization_id: link.organizationId,
      user_id: link.userId,
      rota,
      provedor: u.provider,
      modelo: u.model,
      tokens_entrada: u.inputTokens,
      tokens_saida: u.outputTokens,
      custo_usd: u.costUsd,
      request_id: requestId,
    }))
  );
}

// ---------------------------------------------------------------------------
// Prévia
// ---------------------------------------------------------------------------
function categoryName(ctx: AuthenticatedOrgContext, e: AssistantProposedEntry): string {
  const list: Array<{ id: string; name: string }> = e.kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
  return list.find((c) => c.id === e.category_id)?.name || 'sem categoria (escolha no app)';
}

function entryHash(organizationId: string, e: AssistantProposedEntry): string {
  if (e.hash_deduplicacao) return e.hash_deduplicacao;
  const dateRef = e.paid_date || e.received_date || e.due_date || e.competence_date;
  return computeDeduplicationHash(organizationId, e.conta_bancaria_id || null, dateRef, e.amount, e.description);
}

export function formatEntry(ctx: AuthenticatedOrgContext, e: AssistantProposedEntry, index?: number): string {
  const isExp = e.kind === 'expense';
  const status = normalizeTransactionStatus(e.status);
  const statusTxt = isExp
    ? status === 'paid' ? `paga em ${formatDateBR(e.paid_date || e.due_date)}` : `a pagar, vence ${formatDateBR(e.due_date)}`
    : status === 'received' ? `recebida em ${formatDateBR(e.received_date || e.due_date)}` : `a receber, vence ${formatDateBR(e.due_date)}`;
  const bank = ctx.bankAccounts.find((b) => b.id === e.conta_bancaria_id);
  const lines = [
    `${index !== undefined ? `${index + 1}. ` : ''}*${isExp ? 'Despesa' : 'Receita'}* — ${formatBRL(e.amount)}${e.installment_label ? ` (${e.installment_label})` : ''}`,
    e.supplier ? `Fornecedor: ${maskCpfsInText(e.supplier)}` : '',
    `Descrição: ${maskCpfsInText(e.description)}`,
    `Data: ${formatDateBR(e.competence_date)} — ${statusTxt}`,
    `Categoria: ${categoryName(ctx, e)}`,
    `Forma de pagamento: ${getPaymentMethodLabel(e.payment_method)}`,
    bank ? `Conta: ${bank.name}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

const isValidCategory = (ctx: AuthenticatedOrgContext, e: AssistantProposedEntry) => {
  const list: Array<{ id: string }> = e.kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
  return Boolean(e.category_id) && list.some((c) => c.id === e.category_id);
};

/** Categorias ativas do tipo, em ordem alfabética (é a ordem numerada mostrada ao usuário). */
function categoryOptions(ctx: AuthenticatedOrgContext, kind: 'expense' | 'revenue'): Array<{ id: string; name: string }> {
  const list: Array<{ id: string; name: string; active?: boolean }> = kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories;
  return list
    .filter((c) => c.active !== false)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, 30);
}

/** Próximo tipo (despesa/receita) com item sem categoria, e as opções para ele. */
function nextCategoryQuestion(ctx: AuthenticatedOrgContext, entries: AssistantProposedEntry[]) {
  const missing = entries.find((e) => !isValidCategory(ctx, e));
  if (!missing) return null;
  const options = categoryOptions(ctx, missing.kind);
  if (!options.length) return null;
  const count = entries.filter((e) => e.kind === missing.kind && !isValidCategory(ctx, e)).length;
  const what = missing.kind === 'expense' ? (count > 1 ? 'das despesas' : 'da despesa') : count > 1 ? 'das receitas' : 'da receita';
  const text =
    `Falta a categoria ${what}. Responda só com o número:\n` + options.map((o, i) => `${i + 1}. ${o.name}`).join('\n');
  return { opcoes: { kind: missing.kind, ids: options.map((o) => o.id) }, text };
}

function previewText(ctx: AuthenticatedOrgContext, entries: AssistantProposedEntry[], footer: string): string {
  const body = entries.length === 1 ? formatEntry(ctx, entries[0]) : entries.map((e, i) => formatEntry(ctx, e, i)).join('\n\n');
  return [entries.length === 1 ? 'Confira o lançamento:' : `Confira os ${entries.length} lançamentos:`, body, footer]
    .filter(Boolean)
    .join('\n\n');
}

const confirmPrompt = (n: number) =>
  `Responda *SIM* para lançar${n > 1 ? ' todos' : ''} ou *NÃO* para cancelar. A prévia vale por 30 minutos.`;

async function buildPending(
  deps: EntryDeps,
  link: LinkRecord,
  ctx: AuthenticatedOrgContext,
  origem: 'comprovante' | 'texto',
  entries: AssistantProposedEntry[],
  anexoPath: string | null
): Promise<EntryResult> {
  const repo = deps.repo;
  const valid: AssistantProposedEntry[] = [];
  const duplicates: AssistantProposedEntry[] = [];
  for (const e of entries.slice(0, MAX_ENTRIES)) {
    if (!(Number(e.amount) > 0)) continue;
    const hash = entryHash(link.organizationId, e);
    const existing = await repo.findExistingByHash(link.organizationId, e.kind, hash);
    if (existing) duplicates.push(e);
    else valid.push({ ...e, hash_deduplicacao: hash });
  }

  const dupTxt = duplicates.length
    ? `Já existe no NOX4 um lançamento igual a ${duplicates.length === 1 ? 'este' : `${duplicates.length} destes`} (mesma data, valor e descrição), então não vou lançar de novo:\n` +
      duplicates.map((d) => `• ${formatBRL(d.amount)} — ${maskCpfsInText(d.description)} (${formatDateBR(d.competence_date)})`).join('\n')
    : '';

  if (!valid.length) {
    if (anexoPath) await repo.deleteAttachment(anexoPath);
    return { reply: dupTxt || 'Não encontrei um valor para lançar. Confira e envie de novo.', outcome: duplicates.length ? 'entry_duplicate' : 'entry_empty' };
  }

  const question = nextCategoryQuestion(ctx, valid);
  const previousAttachments = await repo.cancelOpenPending(link.id);
  for (const p of previousAttachments) await repo.deleteAttachment(p);
  await repo.createPending({
    vinculoId: link.id,
    organizationId: link.organizationId,
    userId: link.userId,
    origem,
    entradas: valid,
    anexoPath,
    opcoesCategoria: question ? question.opcoes : null,
  });

  const footer = [dupTxt, question ? question.text : confirmPrompt(valid.length)].filter(Boolean).join('\n\n');
  return {
    reply: previewText(ctx, valid, footer),
    outcome: `entry_preview:${origem}:${valid.length}${question ? ':categoria' : ''}`,
  };
}

function base64Bytes(b64: string): number {
  const len = b64.replace(/=+$/, '').length;
  return Math.floor((len * 3) / 4);
}

function extFor(mime: string): string {
  return mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime.startsWith('image/hei') ? 'heic' : 'jpg';
}

/** Comprovante (imagem ou PDF) → prévia. */
export async function proposeFromMedia(
  media: MediaInput,
  link: LinkRecord,
  role: LinkedRole,
  deps: EntryDeps
): Promise<EntryResult> {
  const repo = deps.repo;
  if (role !== 'owner' && role !== 'finance') return { reply: VIEWER_ENTRY_REPLY, outcome: 'entry_viewer' };
  if (media.kind !== 'image' && media.kind !== 'document') return { reply: MEDIA_TYPE_REPLY, outcome: `media_unsupported:${media.kind}` };

  const blocked = await franchiseBlockMessage(repo, link.organizationId);
  if (blocked) return { reply: blocked, outcome: 'entry_franchise' };

  let file;
  try {
    file = await media.download();
  } catch (error: any) {
    return { reply: MEDIA_DOWNLOAD_FAIL_REPLY, outcome: `media_download_failed:${Number(error?.status) || 'erro'}` };
  }
  const mime = file.mimeType === 'image/jpg' ? 'image/jpeg' : file.mimeType;
  if (!ALLOWED_MIMES.has(mime)) return { reply: MEDIA_TYPE_REPLY, outcome: 'media_unsupported_mime' };
  const size = base64Bytes(file.base64);
  if (size > MAX_ATTACHMENT_BYTES) return { reply: MEDIA_TYPE_REPLY, outcome: 'media_too_large' };

  const ctx = await repo.loadAssistantContext(link.organizationId, link.userId, role);
  const fileName = sanitizeStorageFileName(file.fileName || `whatsapp_comprovante.${extFor(mime)}`);
  const anexoPath = `${link.organizationId}/${randomUUID()}_${fileName}`;
  await repo.uploadAttachment(anexoPath, Buffer.from(file.base64, 'base64'), mime);

  const usage: AiUsageRecord[] = [];
  let result: Awaited<ReturnType<typeof handleInterpretReceipt>>;
  try {
    result = await withAiUsageCollector(usage, () =>
      (deps.interpretReceipt || handleInterpretReceipt)({
        ctx,
        fileBase64: file.base64,
        mimeType: mime,
        fileName,
        fileSize: size,
        anexoUrl: anexoPath,
        caption: media.caption || undefined,
        todayDate: todayInSaoPaulo(deps.now ? deps.now() : new Date()),
      })
    );
  } catch (error) {
    await repo.deleteAttachment(anexoPath);
    await saveUsage(repo, link, 'whatsapp-comprovante', usage);
    throw error;
  }
  // Leitura de comprovante conta na franquia, igual ao app.
  await saveUsage(repo, link, 'whatsapp-comprovante', usage);

  if (result.needsClarification || !result.entries.length) {
    await repo.deleteAttachment(anexoPath);
    return { reply: maskCpfsInText(result.reply), outcome: 'entry_unreadable' };
  }
  const entries = result.entries.map((e) => ({ ...e, notes: [e.notes, 'Via WhatsApp'].filter(Boolean).join(' | ') }));
  return buildPending(deps, link, ctx, 'comprovante', entries, anexoPath);
}

/** Texto ("paguei 120 de luz ontem no pix") → prévia. */
export async function proposeFromText(
  text: string,
  link: LinkRecord,
  role: LinkedRole,
  deps: EntryDeps
): Promise<EntryResult> {
  const repo = deps.repo;
  if (role !== 'owner' && role !== 'finance') return { reply: VIEWER_ENTRY_REPLY, outcome: 'entry_viewer' };
  const blocked = await franchiseBlockMessage(repo, link.organizationId);
  if (blocked) return { reply: blocked, outcome: 'entry_franchise' };

  const ctx = await repo.loadAssistantContext(link.organizationId, link.userId, role);
  const usage: AiUsageRecord[] = [];
  let result: Awaited<ReturnType<typeof handleInterpretText>>;
  try {
    result = await withAiUsageCollector(usage, () =>
      (deps.interpretText || handleInterpretText)({
        ctx,
        message: String(text).slice(0, 1000),
        history: [],
        todayDate: todayInSaoPaulo(deps.now ? deps.now() : new Date()),
      })
    );
  } finally {
    // Lançamento por texto conta como leitura, igual à rota interpret-text do app.
    await saveUsage(repo, link, 'whatsapp-lancamento', usage);
  }
  if (result.needsClarification || !result.entries.length) {
    return { reply: maskCpfsInText(result.reply || 'Não entendi o lançamento. Diga o valor, o que foi e a data.'), outcome: 'entry_clarify' };
  }
  const entries = result.entries.map((e) => ({ ...e, notes: [e.notes, 'Via WhatsApp'].filter(Boolean).join(' | ') }));
  return buildPending(deps, link, ctx, 'texto', entries, null);
}

// ---------------------------------------------------------------------------
// Confirmação
// ---------------------------------------------------------------------------

/** Linha de revenues: mesmas contas do AssistantWorkspace + App.tsx (handlePersistRevenueFromAssistant). */
export function revenueRow(e: AssistantProposedEntry, organizationId: string, userId: string): Record<string, unknown> {
  const gross = e.gross_amount ?? e.amount;
  const taxAmt = (gross * (e.tax_percent || 0)) / 100;
  const commAmt = (gross * (e.commission_percent || 0)) / 100;
  const otherDed = e.other_deductions || 0;
  const status = normalizeTransactionStatus(e.status);
  return {
    company_id: organizationId,
    description: maskCpfsInText(e.description),
    client_id: e.client_id || null,
    product_id: e.product_id || null,
    cost_center_id: e.cost_center_id || null,
    conta_bancaria_id: e.conta_bancaria_id || null,
    category_id: String(e.category_id || '').trim(),
    gross_amount: gross,
    tax_amount: taxAmt,
    commission_amount: commAmt,
    other_deductions: otherDed,
    net_amount: gross - taxAmt - commAmt - otherDed,
    competence_date: e.competence_date,
    due_date: e.due_date,
    received_date: status === 'received' ? e.received_date || e.due_date : null,
    payment_date: null,
    status,
    payment_method: toSystemPaymentMethod(e.payment_method) || null,
    notes: e.notes,
    origem: e.origem,
    anexo_url: e.anexo_url || null,
    criado_por: userId,
    hash_deduplicacao: e.hash_deduplicacao,
  };
}

/** Linha de expenses: mesmas regras do AssistantWorkspace + insertExpense (expensePayload). */
export function expenseRow(e: AssistantProposedEntry, organizationId: string, userId: string): Record<string, unknown> {
  return expensePayload(
    {
      company_id: organizationId,
      description: maskCpfsInText(e.description),
      supplier: e.supplier ? maskCpfsInText(e.supplier) : undefined,
      category_id: e.category_id,
      cost_center_id: e.cost_center_id || undefined,
      conta_bancaria_id: e.conta_bancaria_id || null,
      amount: e.amount,
      cost_nature: e.cost_nature || 'VARIABLE',
      competence_date: e.competence_date,
      due_date: e.due_date,
      paid_date: e.status === 'paid' ? e.paid_date || e.due_date : undefined,
      status: e.status as any,
      payment_method: toSystemPaymentMethod(e.payment_method),
      is_equity_movement: Boolean(e.is_equity_movement),
      notes: e.notes,
      origem: e.origem,
      anexo_url: e.anexo_url || null,
      criado_por: userId,
      hash_deduplicacao: e.hash_deduplicacao,
    },
    organizationId
  );
}

const isUuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** "sim": grava a prévia aberta do vínculo. */
export async function confirmPending(link: LinkRecord, role: LinkedRole, deps: EntryDeps): Promise<EntryResult> {
  const repo = deps.repo;
  const pending = await repo.getOpenPending(link.id);
  if (!pending) return { reply: NO_PENDING_REPLY, outcome: 'confirm_none' };
  if (pending.expired) {
    await repo.finishPending(pending.id, 'expirado');
    if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
    return { reply: EXPIRED_REPLY, outcome: 'confirm_expired' };
  }
  // A prévia só vale para o mesmo usuário e empresa, e o papel é conferido de novo.
  if (pending.organizationId !== link.organizationId || pending.userId !== link.userId) {
    await repo.finishPending(pending.id, 'cancelado');
    return { reply: CANCELLED_REPLY, outcome: 'confirm_mismatch' };
  }
  if (role !== 'owner' && role !== 'finance') {
    await repo.finishPending(pending.id, 'cancelado');
    if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
    return { reply: VIEWER_ENTRY_REPLY, outcome: 'confirm_viewer' };
  }
  if (pending.opcoesCategoria) {
    return { reply: 'Antes de lançar, escolha a categoria: responda só com o número da lista.', outcome: 'confirm_needs_category' };
  }
  if (!(await repo.claimPending(pending.id))) return { reply: ALREADY_HANDLED_REPLY, outcome: 'confirm_race' };

  const saved: Array<{ kind: 'expense' | 'revenue'; id: string }> = [];
  const skipped: AssistantProposedEntry[] = [];
  try {
    for (const e of pending.entradas) {
      if (!isUuid(e.category_id) || !(Number(e.amount) > 0)) {
        skipped.push(e);
        continue;
      }
      const hash = entryHash(link.organizationId, e);
      if (await repo.findExistingByHash(link.organizationId, e.kind, hash)) {
        skipped.push(e);
        continue;
      }
      const entry = { ...e, hash_deduplicacao: hash };
      const id =
        e.kind === 'expense'
          ? await repo.insertExpense(expenseRow(entry, link.organizationId, link.userId))
          : await repo.insertRevenue(revenueRow(entry, link.organizationId, link.userId));
      saved.push({ kind: e.kind, id });
    }
  } catch (error) {
    // Tudo ou nada: desfaz o que entrou nesta confirmação.
    for (const s of saved) await repo.deleteTransaction(s.kind, s.id, link.organizationId).catch(() => undefined);
    await repo.finishPending(pending.id, 'falhou');
    if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
    throw error;
  }

  await repo.finishPending(pending.id, 'confirmado', saved);
  if (!saved.length) {
    if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
    return { reply: 'Nada foi lançado: os itens já existiam no NOX4 ou estavam sem categoria. Confira pelo app.', outcome: 'confirm_nothing' };
  }
  const total = pending.entradas.length;
  const skippedTxt = skipped.length ? `\n${skipped.length} item(ns) não foram lançados (já existiam ou sem categoria).` : '';
  return {
    reply: `Pronto: ${saved.length === total ? (total > 1 ? `${total} lançamentos gravados` : 'lançamento gravado') : `${saved.length} de ${total} lançamentos gravados`} no NOX4.${skippedTxt}\nPara editar ou desfazer, use o app.`,
    outcome: `confirm_saved:${saved.length}`,
  };
}

/** "não": descarta a prévia aberta. */
export async function cancelPending(link: LinkRecord, deps: EntryDeps): Promise<EntryResult> {
  const repo = deps.repo;
  const pending = await repo.getOpenPending(link.id);
  if (!pending) return { reply: NO_PENDING_REPLY, outcome: 'cancel_none' };
  await repo.finishPending(pending.id, pending.expired ? 'expirado' : 'cancelado');
  if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
  return { reply: CANCELLED_REPLY, outcome: 'cancel_ok' };
}

/** Resposta com número: escolhe a categoria que faltava na prévia aberta. */
export async function chooseCategory(n: number, link: LinkRecord, role: LinkedRole, deps: EntryDeps): Promise<EntryResult> {
  const repo = deps.repo;
  const pending = await repo.getOpenPending(link.id);
  if (!pending || !pending.opcoesCategoria) {
    return { reply: 'Não há categoria para escolher agora. Envie "ajuda" para ver o que eu faço.', outcome: 'category_none' };
  }
  if (pending.expired) {
    await repo.finishPending(pending.id, 'expirado');
    if (pending.anexoPath) await repo.deleteAttachment(pending.anexoPath);
    return { reply: EXPIRED_REPLY, outcome: 'category_expired' };
  }
  if (role !== 'owner' && role !== 'finance') return { reply: VIEWER_ENTRY_REPLY, outcome: 'category_viewer' };

  const { kind, ids } = pending.opcoesCategoria;
  if (!Number.isInteger(n) || n < 1 || n > ids.length) {
    return { reply: `Número inválido. Responda com um número de 1 a ${ids.length}.`, outcome: 'category_invalid' };
  }
  const ctx = await repo.loadAssistantContext(link.organizationId, link.userId, role);
  const chosenId = ids[n - 1];
  // A categoria precisa continuar existindo e ser do tipo certo nesta empresa.
  const chosen = categoryOptions(ctx, kind).find((c) => c.id === chosenId)
    || (kind === 'expense' ? ctx.expenseCategories : ctx.revenueCategories).find((c: any) => c.id === chosenId && c.active !== false);
  if (!chosen) {
    return { reply: 'Essa categoria não está mais disponível. Responda NÃO e envie de novo.', outcome: 'category_gone' };
  }
  const entradas = pending.entradas.map((e) =>
    e.kind === kind && !isValidCategory(ctx, e) ? { ...e, category_id: chosenId, category_name: chosen.name } : e
  ) as AssistantProposedEntry[];
  const question = nextCategoryQuestion(ctx, entradas);
  await repo.updatePending(pending.id, entradas, question ? question.opcoes : null);
  return {
    reply: previewText(ctx, entradas, question ? question.text : confirmPrompt(entradas.length)),
    outcome: question ? 'category_next' : 'category_set',
  };
}
