// Alerta diário de contas a pagar pelo WhatsApp (fase 1 do roteiro).
//
// Todo dia às 8h (Brasília) o cron chama runBillAlerts: para cada número vinculado,
// com alertas ligados, de empresa com WhatsApp liberado e usuário Proprietário ou
// Financeiro, lista as despesas em aberto atrasadas, que vencem hoje ou nos
// próximos 3 dias. Só envia se houver conta. A resposta "1 3" ou "todas" marca
// essas contas como pagas (handleMarkPaid).
//
// Regras: nada de valores nos logs; a lista numerada fica salva por 36 h para
// interpretar a resposta; a baixa só mexe em despesas da empresa do vínculo que
// ainda estão em aberto.

import { formatBRL, todayInSaoPaulo } from './financeQueries.js';
import { maskCpfsInText } from '../../src/lib/assistantUtils.js';
import type { AlertItem, DueExpenseRow, LinkRecord, WhatsappRepo } from './whatsappRepo.js';

export const ALERT_WINDOW_DAYS = 3;
export const MAX_ALERT_ITEMS = 15;

export const ALERTS_OFF_REPLY =
  'Pronto, não vou mais enviar o alerta diário de contas para este número. Para voltar, envie: ativar alertas';
export const ALERTS_ON_REPLY =
  'Alerta diário de contas ativado. Todo dia às 8h, se houver conta atrasada ou vencendo em até 3 dias, eu aviso aqui.';
export const NO_ALERT_REPLY =
  'Não encontrei um alerta de contas recente para esse número. Para marcar uma conta como paga, use o app ou aguarde o próximo alerta.';
export const VIEWER_MARK_REPLY =
  'Seu perfil é de consulta. Só Proprietário ou Financeiro pode marcar contas como pagas.';

const isOpenStatus = (s?: string | null) => {
  const v = String(s ?? '').trim().toLowerCase();
  return !['paid', 'pago', 'cancelled', 'cancelado', 'received', 'recebido'].includes(v);
};

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const ddmm = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
};

const label = (e: DueExpenseRow) => {
  const who = maskCpfsInText(String(e.supplier || e.description || 'Conta sem descrição').replace(/\s+/g, ' ').trim());
  return who.length > 40 ? who.slice(0, 39) + '…' : who;
};

export interface BuiltAlert {
  text: string;
  itens: AlertItem[];
}

/** Monta a mensagem numerada. Devolve null quando não há conta para avisar. */
export function buildAlertMessage(rows: DueExpenseRow[], todayIso: string, orgName: string | null): BuiltAlert | null {
  const until = addDaysIso(todayIso, ALERT_WINDOW_DAYS);
  const open = rows
    .filter((r) => r.due_date && isOpenStatus(r.status) && r.due_date.slice(0, 10) <= until)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || b.amount - a.amount);
  if (!open.length) return null;

  const shown = open.slice(0, MAX_ALERT_ITEMS);
  const groups: Array<{ title: string; rows: DueExpenseRow[]; suffix: (e: DueExpenseRow) => string }> = [
    { title: 'Atrasadas', rows: shown.filter((r) => r.due_date.slice(0, 10) < todayIso), suffix: (e) => ` (venceu ${ddmm(e.due_date)})` },
    { title: 'Vencem hoje', rows: shown.filter((r) => r.due_date.slice(0, 10) === todayIso), suffix: () => '' },
    { title: `Próximos ${ALERT_WINDOW_DAYS} dias`, rows: shown.filter((r) => r.due_date.slice(0, 10) > todayIso), suffix: (e) => ` (vence ${ddmm(e.due_date)})` },
  ];

  const itens: AlertItem[] = [];
  const lines: string[] = [`Bom dia! Contas a pagar${orgName ? ` de ${orgName}` : ''}:`];
  for (const g of groups) {
    if (!g.rows.length) continue;
    const total = g.rows.reduce((s, r) => s + r.amount, 0);
    lines.push('', `*${g.title}* (${formatBRL(total)})`);
    for (const r of g.rows) {
      const n = itens.length + 1;
      itens.push({ n, expense_id: r.id, valor: r.amount, vencimento: r.due_date.slice(0, 10) });
      lines.push(`${n}. ${label(r)} — ${formatBRL(r.amount)}${g.suffix(r)}`);
    }
  }
  if (open.length > shown.length) {
    lines.push('', `E mais ${open.length - shown.length} conta(s). Veja todas no app.`);
  }
  lines.push(
    '',
    'Já pagou alguma? Responda com os números (ex.: 1 3) ou "todas". Eu marco como paga com a data de hoje.',
    'Para não receber este aviso: parar alertas'
  );
  return { text: lines.join('\n'), itens };
}

// ---------------------------------------------------------------------------
// Cron
// ---------------------------------------------------------------------------

export interface AlertRunDeps {
  repo: WhatsappRepo;
  send: (number: string, text: string) => Promise<void>;
  now?: () => Date;
  log?: (entry: Record<string, unknown>) => void;
  /** Pausa entre envios (ms) para não disparar tudo de uma vez. */
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface AlertRunSummary {
  targets: number;
  sent: number;
  skippedNothingDue: number;
  skippedNotAllowed: number;
  skippedAlreadySent: number;
  failed: number;
}

export async function runBillAlerts(deps: AlertRunDeps): Promise<AlertRunSummary> {
  const now = deps.now ? deps.now() : new Date();
  const today = todayInSaoPaulo(now);
  const until = addDaysIso(today, ALERT_WINDOW_DAYS);
  const log = deps.log || (() => {});
  const sleep = deps.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const summary: AlertRunSummary = { targets: 0, sent: 0, skippedNothingDue: 0, skippedNotAllowed: 0, skippedAlreadySent: 0, failed: 0 };

  const targets = await deps.repo.listAlertTargets();
  summary.targets = targets.length;
  const dueCache = new Map<string, DueExpenseRow[]>();

  for (const t of targets) {
    try {
      const role = await deps.repo.getMemberRole(t.organizationId, t.userId);
      if (role !== 'owner' && role !== 'finance') {
        summary.skippedNotAllowed++;
        continue;
      }
      if (await deps.repo.isAccessBlocked(t.organizationId, t.userId)) {
        summary.skippedNotAllowed++;
        continue;
      }
      let rows = dueCache.get(t.organizationId);
      if (!rows) {
        rows = await deps.repo.listOpenExpensesDueBy(t.organizationId, until);
        dueCache.set(t.organizationId, rows);
      }
      const orgName = await deps.repo.getOrganizationName(t.organizationId);
      const built = buildAlertMessage(rows, today, orgName);
      if (!built) {
        summary.skippedNothingDue++;
        continue;
      }
      // A linha única (vínculo, dia) garante um alerta por dia mesmo se o cron repetir.
      const fresh = await deps.repo.saveAlert({ vinculoId: t.id, organizationId: t.organizationId, userId: t.userId, dia: today, itens: built.itens });
      if (!fresh) {
        summary.skippedAlreadySent++;
        continue;
      }
      if (summary.sent > 0 && (deps.delayMs ?? 1000) > 0) await sleep(deps.delayMs ?? 1000);
      try {
        await deps.send(t.numero, built.text);
        summary.sent++;
        log({ level: 'info', action: 'bill_alert_sent', vinculo: t.id, itens: built.itens.length });
      } catch (error: any) {
        // Libera o dia para uma nova tentativa manual do cron.
        await deps.repo.deleteAlert(t.id, today);
        summary.failed++;
        log({ level: 'error', action: 'bill_alert_send_failed', vinculo: t.id, error: String(error?.name || 'erro') });
      }
    } catch (error: any) {
      summary.failed++;
      log({ level: 'error', action: 'bill_alert_failed', vinculo: t.id, error: String(error?.code || error?.name || 'erro') });
    }
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Resposta ao alerta: "1 3", "todas", "paguei 2"
// ---------------------------------------------------------------------------

export type MarkPaidSelection = { all: true } | { all: false; numbers: number[] };

export async function hasRecentAlert(repo: WhatsappRepo, link: LinkRecord): Promise<boolean> {
  const alert = await repo.getLatestAlert(link.id);
  return Boolean(alert && alert.organizationId === link.organizationId && alert.itens.length);
}

export async function handleMarkPaid(
  selection: MarkPaidSelection,
  link: LinkRecord,
  role: string,
  repo: WhatsappRepo,
  now: Date
): Promise<{ reply: string; outcome: string }> {
  if (role !== 'owner' && role !== 'finance') return { reply: VIEWER_MARK_REPLY, outcome: 'mark_paid_viewer' };
  const alert = await repo.getLatestAlert(link.id);
  if (!alert || alert.organizationId !== link.organizationId || !alert.itens.length) {
    return { reply: NO_ALERT_REPLY, outcome: 'mark_paid_no_alert' };
  }
  const max = alert.itens.length;
  const numbers: number[] = selection.all
    ? alert.itens.map((i) => i.n)
    : [...new Set((selection as { numbers: number[] }).numbers)];
  const invalid = numbers.filter((n) => !Number.isInteger(n) || n < 1 || n > max);
  if (invalid.length) {
    return {
      reply: `Número fora da lista: ${invalid.join(', ')}. O último alerta tem contas de 1 a ${max}. Responda de novo, por exemplo: 1 3`,
      outcome: 'mark_paid_invalid',
    };
  }
  const chosen = alert.itens.filter((i) => numbers.includes(i.n));
  const today = todayInSaoPaulo(now);
  const changed = await repo.markExpensesPaid(link.organizationId, chosen.map((i) => i.expense_id), today);
  const changedIds = new Set(changed.map((c) => c.id));
  const done = chosen.filter((i) => changedIds.has(i.expense_id));
  const skipped = chosen.filter((i) => !changedIds.has(i.expense_id));

  const lines: string[] = [];
  if (done.length) {
    const total = changed.reduce((s, r) => s + r.amount, 0);
    lines.push(
      `Marquei como paga(s) em ${today.split('-').reverse().join('/')}: ${done.map((i) => i.n).join(', ')} (total ${formatBRL(total)}).`
    );
  }
  if (skipped.length) {
    lines.push(`Sem alteração: ${skipped.map((i) => i.n).join(', ')} (já estava paga, foi cancelada ou excluída no app).`);
  }
  lines.push('Se o valor ou a data do pagamento foram diferentes, ajuste no app.');
  return { reply: lines.join('\n'), outcome: done.length ? 'mark_paid_ok' : 'mark_paid_none' };
}
