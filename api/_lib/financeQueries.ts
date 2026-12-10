// Consultas financeiras somente leitura do WhatsApp (etapa 2A).
//
// Cada consulta é uma função fixa ("ferramenta") que calcula a resposta com as
// MESMAS funções do app (src/lib/financialEngine.ts), sobre os dados da empresa
// vinculada. A IA só escolhe qual ferramenta usar; ela nunca vê os valores, nunca
// escreve SQL e nunca escreve números na resposta. O texto final é montado aqui.

import {
  calculateCashFlow,
  calculateDRE,
  calculateIndicators,
  getExpensePaymentDate,
  getRevenueReceiptDate,
  isPaidStatus,
  isPendingStatus,
  isOverdueStatus,
  isReceivedStatus,
} from '../../src/lib/financialEngine.js';
import { maskCpfsInText } from '../../src/lib/assistantUtils.js';
import type { CompanyFinancialSnapshot } from './whatsappRepo.js';

export const QUERY_TOOLS = [
  'ultima_saida',
  'ultima_entrada',
  'gastos_mes',
  'a_pagar',
  'a_receber',
  'saldo',
  'lucro_mes',
] as const;

export type QueryTool = (typeof QUERY_TOOLS)[number];
export type QueryPeriod = 'mes_atual' | 'mes_anterior';

export const QUERY_LABELS: Record<QueryTool, string> = {
  ultima_saida: 'última saída',
  ultima_entrada: 'última entrada',
  gastos_mes: 'gastos do mês',
  a_pagar: 'contas a pagar',
  a_receber: 'contas a receber',
  saldo: 'saldo registrado',
  lucro_mes: 'lucro do mês',
};

// ---------------------------------------------------------------------------
// Datas (fuso de São Paulo, como o app)
// ---------------------------------------------------------------------------

export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function monthFor(period: QueryPeriod, todayIso: string): string {
  const [y, m] = todayIso.split('-').map(Number);
  if (period === 'mes_atual') return `${y}-${String(m).padStart(2, '0')}`;
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function monthLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  return `${MONTHS[m - 1]} de ${y}`;
}

export function formatBRL(value: number): string {
  const v = Number.isFinite(value) ? value : 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}

export function formatDateBR(iso?: string | null): string {
  if (!iso) return 'sem data';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d && m && y ? `${d}/${m}/${y}` : 'sem data';
}

const clean = (text?: string | null) => maskCpfsInText(String(text || '').replace(/\s+/g, ' ').trim()).slice(0, 80);

// ---------------------------------------------------------------------------
// Ferramentas
// ---------------------------------------------------------------------------

export interface QueryResult {
  tool: QueryTool;
  text: string;
}

function lastOutflow(data: CompanyFinancialSnapshot): string {
  const paid = data.expenses
    .filter((e) => isPaidStatus(e.status) && getExpensePaymentDate(e))
    .sort((a, b) => {
      const d = String(getExpensePaymentDate(b)).localeCompare(String(getExpensePaymentDate(a)));
      return d !== 0 ? d : String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  const e = paid[0];
  if (!e) return 'Não encontrei nenhuma saída paga registrada no NOX4.';
  const who = clean(e.supplier) || clean(e.description) || 'sem descrição';
  const what = e.supplier && e.description ? ` (${clean(e.description)})` : '';
  const kind = e.is_equity_movement ? ' — movimento de sócio' : '';
  return `Sua última saída paga: ${formatBRL(e.amount || 0)} para ${who}${what}, em ${formatDateBR(getExpensePaymentDate(e))}${kind}.`;
}

function lastInflow(data: CompanyFinancialSnapshot): string {
  const received = data.revenues
    .filter((r) => isReceivedStatus(r.status) && getRevenueReceiptDate(r))
    .sort((a, b) => {
      const d = String(getRevenueReceiptDate(b)).localeCompare(String(getRevenueReceiptDate(a)));
      return d !== 0 ? d : String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  const r = received[0];
  if (!r) return 'Não encontrei nenhuma entrada recebida registrada no NOX4.';
  const amount = r.net_amount ?? r.gross_amount ?? 0;
  return `Sua última entrada recebida: ${formatBRL(Number(amount))} — ${clean(r.description) || 'sem descrição'}, em ${formatDateBR(getRevenueReceiptDate(r))}.`;
}

function spentInMonth(data: CompanyFinancialSnapshot, month: string): string {
  // Mesma conta do Fluxo de Caixa (saídas operacionais pagas no mês, regime de caixa).
  const periods = calculateCashFlow(data.revenues, data.expenses, [], data.bankAccounts, 'monthly', month);
  const p = periods.find((x) => x.period_key === month);
  const total = p ? p.operational_outflows : 0;
  const count = p ? p.outflows_details.length : 0;
  if (!count) return `Não há pagamentos registrados como pagos em ${monthLabel(month)}.`;
  return (
    `Em ${monthLabel(month)} você pagou ${formatBRL(total)} em ${count} lançamento${count > 1 ? 's' : ''} ` +
    `(regime de caixa, como no Fluxo de Caixa; não inclui retiradas de sócios).`
  );
}

function indicatorsFor(data: CompanyFinancialSnapshot, todayIso: string) {
  const month = todayIso.slice(0, 7);
  const dre = calculateDRE(data.revenues, data.expenses, data.revenueCategories, data.expenseCategories, month);
  // Mesmos argumentos do App.tsx (títulos a receber/pagar próprios não existem no banco hoje).
  return calculateIndicators(dre, null, [], data.revenues, data.expenses, [], [], data.bankAccounts, data.expenseCategories, todayIso);
}

function toPay(data: CompanyFinancialSnapshot, todayIso: string): string {
  const ind = indicatorsFor(data, todayIso);
  const open = data.expenses.filter(
    (e) => !e.is_equity_movement && (isPendingStatus(e.status) || isOverdueStatus(e.status))
  );
  const overdue = open.filter((e) => isOverdueStatus(e.status) || (e.due_date && e.due_date < todayIso));
  if (!open.length) return 'Você não tem contas a pagar em aberto no NOX4.';
  const overdueTxt = overdue.length
    ? ` ${overdue.length} já vencida${overdue.length > 1 ? 's' : ''}, somando ${formatBRL(overdue.reduce((s, e) => s + (e.amount || 0), 0))}.`
    : '';
  return `Contas a pagar em aberto: ${formatBRL(ind.accounts_payable_total)} em ${open.length} lançamento${open.length > 1 ? 's' : ''}.${overdueTxt}`;
}

function toReceive(data: CompanyFinancialSnapshot, todayIso: string): string {
  const ind = indicatorsFor(data, todayIso);
  const open = data.revenues.filter((r) => isPendingStatus(r.status) || isOverdueStatus(r.status));
  const overdue = open.filter((r) => isOverdueStatus(r.status) || (r.due_date && r.due_date < todayIso));
  if (!open.length) return 'Você não tem valores a receber em aberto no NOX4.';
  const overdueTxt = overdue.length
    ? ` ${overdue.length} já vencido${overdue.length > 1 ? 's' : ''}, somando ${formatBRL(overdue.reduce((s, r) => s + Number(r.net_amount ?? r.gross_amount ?? 0), 0))}.`
    : '';
  return `A receber em aberto: ${formatBRL(ind.accounts_receivable_total)} em ${open.length} lançamento${open.length > 1 ? 's' : ''}.${overdueTxt}`;
}

function balance(data: CompanyFinancialSnapshot, todayIso: string): string {
  const ind = indicatorsFor(data, todayIso);
  const accounts = data.bankAccounts.filter((b) => b.active !== false).length;
  const base = `Saldo registrado hoje (${formatDateBR(todayIso)}): ${formatBRL(ind.cash_balance)}.`;
  const note = accounts
    ? ' É o saldo inicial das contas mais o que foi recebido e pago no NOX4, o mesmo número do Dashboard.'
    : ' Nenhuma conta bancária com saldo inicial está cadastrada, então o número considera só recebimentos e pagamentos.';
  return base + note;
}

function profit(data: CompanyFinancialSnapshot, month: string): string {
  const dre = calculateDRE(data.revenues, data.expenses, data.revenueCategories, data.expenseCategories, month);
  if (!dre.gross_revenue && !dre.total_operating_expenses && !dre.cost_of_services && !dre.net_profit) {
    return `Não há receitas nem despesas com competência em ${monthLabel(month)}.`;
  }
  const word = dre.net_profit < 0 ? 'Prejuízo' : 'Lucro';
  return (
    `${word} líquido de ${monthLabel(month)}: ${formatBRL(Math.abs(dre.net_profit))} ` +
    `(receita líquida ${formatBRL(dre.net_revenue)}; regime de competência, como na DRE).`
  );
}

export function runQuery(
  tool: QueryTool,
  data: CompanyFinancialSnapshot,
  opts: { todayIso: string; period?: QueryPeriod }
): QueryResult {
  const month = monthFor(opts.period || 'mes_atual', opts.todayIso);
  switch (tool) {
    case 'ultima_saida':
      return { tool, text: lastOutflow(data) };
    case 'ultima_entrada':
      return { tool, text: lastInflow(data) };
    case 'gastos_mes':
      return { tool, text: spentInMonth(data, month) };
    case 'a_pagar':
      return { tool, text: toPay(data, opts.todayIso) };
    case 'a_receber':
      return { tool, text: toReceive(data, opts.todayIso) };
    case 'saldo':
      return { tool, text: balance(data, opts.todayIso) };
    case 'lucro_mes':
      return { tool, text: profit(data, month) };
  }
}
