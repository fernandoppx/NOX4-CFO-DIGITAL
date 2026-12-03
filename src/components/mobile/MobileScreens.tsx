import React, { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react';
import {
  BankAccount,
  Budget,
  CashFlowPeriod,
  DREStatement,
  Expense,
  ExpenseCategory,
  Partner,
  Product,
} from '../../types';
import { formatCurrency, parseDecimalInput } from '../../lib/utils';

/* Telas nativas do app (celular). Seguem os tokens --m-* definidos em index.css,
   então funcionam no tema claro e no escuro. */

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function shortMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1].slice(0, 3)}/${y}`;
}

export function norm(t: string): string {
  return (t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

const pct = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

// ------------------------------------------------------------------ blocos comuns

export const MonthNav: React.FC<{ month: string; onChange: (m: string) => void }> = ({ month, onChange }) => (
  <div className="flex items-center gap-1 bg-[var(--m-head-2)] border border-[var(--m-head-border)] rounded-full self-start">
    <button type="button" aria-label="Mês anterior" onClick={() => onChange(shiftMonth(month, -1))} className="w-10 h-10 flex items-center justify-center"><ChevronLeft className="w-4 h-4" /></button>
    <span className="text-[13px] font-semibold capitalize whitespace-nowrap">{shortMonthLabel(month)}</span>
    <button type="button" aria-label="Próximo mês" onClick={() => onChange(shiftMonth(month, 1))} className="w-10 h-10 flex items-center justify-center"><ChevronRight className="w-4 h-4" /></button>
  </div>
);

export const ScreenHeader: React.FC<{ title: string; onBack: () => void; backLabel?: string; action?: React.ReactNode; children?: React.ReactNode }> = ({
  title,
  onBack,
  backLabel = 'Voltar',
  action,
  children,
}) => (
  <header className="bg-[var(--m-head)] text-white px-5 pb-5 m-safe-top flex flex-col gap-4">
    <div className="flex items-center gap-1 min-w-0">
      <button type="button" onClick={onBack} aria-label={backLabel} className="w-11 h-11 -ml-2 flex items-center justify-center rounded-full shrink-0">
        <ChevronLeft className="w-6 h-6" />
      </button>
      <h1 className="m-0 flex-1 min-w-0 font-heading text-[20px] font-extrabold leading-tight break-words">{title}</h1>
      {action}
    </div>
    {children}
  </header>
);

export const HeadButton: React.FC<{ onClick: () => void; children: React.ReactNode; label?: string }> = ({ onClick, children, label }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    className="min-h-10 px-3 rounded-full bg-[var(--m-head-2)] border border-[var(--m-head-border)] text-[13px] font-bold flex items-center gap-1 shrink-0"
  >
    {children}
  </button>
);

export const Chips = <T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) => (
  <div className="flex gap-2 overflow-x-auto" role="group" aria-label={label}>
    {options.map(([id, text]) => (
      <button
        key={id}
        type="button"
        aria-pressed={value === id}
        onClick={() => onChange(id)}
        className={`shrink-0 min-h-10 px-4 rounded-full text-sm font-semibold border ${
          value === id ? 'bg-[var(--m-text)] text-[var(--m-bg)] border-[var(--m-text)]' : 'bg-[var(--m-card)] text-[var(--m-text)] border-[var(--m-border)]'
        }`}
      >
        {text}
      </button>
    ))}
  </div>
);

export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string }> = ({ value, onChange, placeholder }) => (
  <label className="relative block">
    <span className="sr-only">{placeholder}</span>
    <Search className="w-[18px] h-[18px] text-slate-500 absolute left-3.5 top-[15px]" />
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete="off"
      className="w-full h-12 rounded-[14px] pl-10 pr-3 bg-white text-slate-900 text-[16px] border-0 outline-none"
    />
  </label>
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="mx-6 mt-8 text-center text-sm text-[var(--m-muted)]">{children}</p>
);

/** Folha que sobe de baixo, para formulários curtos. */
export const Sheet: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div className="fixed inset-0 z-50 flex items-end" role="dialog" aria-modal="true" aria-label={title}>
    <button type="button" aria-label="Fechar" className="absolute inset-0 bg-slate-950/50" onClick={onClose} />
    <div className="relative w-full max-h-[92dvh] overflow-y-auto m-card rounded-t-[24px] px-4 pt-3 pb-8 text-[var(--m-text)]">
      <div className="flex items-center justify-between pb-2">
        <h2 className="m-0 font-heading text-base font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Fechar" className="w-11 h-11 flex items-center justify-center"><X className="w-5 h-5" /></button>
      </div>
      {children}
    </div>
  </div>
);

export const Field: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  placeholder?: string;
  required?: boolean;
  multiline?: boolean;
}> = ({ label, value, onChange, type = 'text', inputMode, placeholder, required, multiline }) => (
  <label className="flex flex-col gap-1.5">
    <span className="text-[13px] font-semibold text-[var(--m-muted)]">{label}{required ? ' *' : ''}</span>
    {multiline ? (
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={3}
        className="w-full rounded-[14px] px-3.5 py-3 bg-[var(--m-bg)] border border-[var(--m-border)] text-[16px] text-[var(--m-text)] outline-none focus:border-blue-500"
      />
    ) : (
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className="w-full h-12 rounded-[14px] px-3.5 bg-[var(--m-bg)] border border-[var(--m-border)] text-[16px] text-[var(--m-text)] outline-none focus:border-blue-500"
      />
    )}
  </label>
);

export const Toggle: React.FC<{ label: string; sub?: string; checked: boolean; onChange: (v: boolean) => void }> = ({ label, sub, checked, onChange }) => (
  <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex items-center justify-between gap-3 min-h-14 px-1 text-left">
    <span className="flex flex-col">
      <span className="text-[15px] font-semibold">{label}</span>
      {sub && <span className="text-xs text-[var(--m-muted)]">{sub}</span>}
    </span>
    <span className={`w-12 h-7 rounded-full p-0.5 transition-colors shrink-0 ${checked ? 'bg-blue-600' : 'bg-slate-300'}`}>
      <span className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </span>
  </button>
);

export const PrimaryButton: React.FC<{ children: React.ReactNode; disabled?: boolean; type?: 'button' | 'submit'; onClick?: () => void }> = ({ children, disabled, type = 'submit', onClick }) => (
  <button type={type} disabled={disabled} onClick={onClick} className="w-full min-h-[52px] rounded-2xl bg-blue-600 text-white font-bold text-[15px] disabled:opacity-50">
    {children}
  </button>
);

const Delta: React.FC<{ now: number; before: number; goodWhenUp?: boolean }> = ({ now, before, goodWhenUp = true }) => {
  if (!before) return null;
  const v = Math.round(((now - before) / Math.abs(before)) * 100);
  if (!Number.isFinite(v) || v === 0) return <span className="text-[11px] text-[var(--m-muted)]">= mês anterior</span>;
  const good = goodWhenUp ? v > 0 : v < 0;
  return (
    <span className="text-[11px] font-bold" style={{ color: good ? 'var(--m-pos)' : 'var(--m-neg)' }}>
      {v > 0 ? '↑' : '↓'}{Math.abs(v)}% vs mês anterior
    </span>
  );
};

// ------------------------------------------------------------------------ DRE

export const DreScreen: React.FC<{
  dre: DREStatement;
  prev?: DREStatement;
  money: (v: number) => string;
  month: string;
  onMonth: (m: string) => void;
  onBack: () => void;
}> = ({ dre, prev, money, month, onMonth, onBack }) => {
  const deducoes = Number(dre.deductions_total ?? dre.deductions ?? 0);
  const prevDed = Number(prev?.deductions_total ?? prev?.deductions ?? 0);
  type Linha = { label: string; v: number; p?: number; kind: 'base' | 'menos' | 'total' | 'final'; up?: boolean; margem?: number; hint?: string };
  const linhas: Linha[] = [
    { label: 'Receita bruta', v: dre.gross_revenue, p: prev?.gross_revenue, kind: 'base' },
    { label: 'Impostos e deduções', v: deducoes, p: prevDed, kind: 'menos', up: false },
    { label: 'Receita líquida', v: dre.net_revenue, p: prev?.net_revenue, kind: 'total' },
    { label: 'Custos dos serviços/produtos', v: dre.cost_of_services, p: prev?.cost_of_services, kind: 'menos', up: false },
    { label: 'Lucro bruto', v: dre.gross_profit, p: prev?.gross_profit, kind: 'total', margem: dre.gross_margin },
    { label: 'Despesas comerciais', v: dre.commercial_expenses, p: prev?.commercial_expenses, kind: 'menos', up: false },
    { label: 'Despesas administrativas', v: dre.administrative_expenses, p: prev?.administrative_expenses, kind: 'menos', up: false },
    { label: 'Despesas operacionais', v: dre.operational_expenses, p: prev?.operational_expenses, kind: 'menos', up: false },
    { label: 'Resultado operacional', v: dre.operating_profit, p: prev?.operating_profit, kind: 'total', margem: dre.operating_margin, hint: 'EBITDA' },
    ...(dre.depreciation ? [{ label: 'Depreciação', v: dre.depreciation, p: prev?.depreciation, kind: 'menos' as const, up: false }] : []),
    { label: 'Resultado financeiro', v: dre.financial_result, p: prev?.financial_result, kind: 'base', hint: 'Rendimentos menos juros e tarifas' },
    ...(dre.taxes_on_profit ? [{ label: 'Impostos sobre o lucro', v: dre.taxes_on_profit, p: prev?.taxes_on_profit, kind: 'menos' as const, up: false }] : []),
  ];
  return (
    <div className="pb-28">
      <ScreenHeader title="DRE do mês" onBack={onBack}>
        <MonthNav month={month} onChange={onMonth} />
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-[var(--m-head-muted)]">Lucro líquido</span>
          <span className={`font-heading text-[30px] leading-tight font-extrabold ${dre.net_profit >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>{money(dre.net_profit)}</span>
          <span className="text-[13px] text-[var(--m-head-muted)]">Margem líquida de {pct(dre.net_margin)} sobre a receita líquida</span>
        </div>
      </ScreenHeader>
      <section className="mx-4 mt-4" aria-label="Demonstrativo de resultado">
        <div className="m-card rounded-[20px] overflow-hidden">
          {linhas.map((l) => (
            <div
              key={l.label}
              className={`flex items-start justify-between gap-3 px-4 py-3 border-t first:border-t-0 border-[var(--m-line)] ${l.kind === 'total' ? 'bg-[var(--m-chip)]' : ''}`}
            >
              <span className="flex flex-col min-w-0">
                <span className={`text-sm ${l.kind === 'total' ? 'font-bold' : l.kind === 'menos' ? 'text-[var(--m-muted)] pl-3' : 'font-semibold'}`}>
                  {l.kind === 'menos' ? '− ' : l.kind === 'total' ? '= ' : ''}{l.label}
                </span>
                {l.hint && <span className="text-[11px] text-[var(--m-muted)]">{l.hint}</span>}
                {l.p !== undefined && <Delta now={l.v} before={Number(l.p || 0)} goodWhenUp={l.up !== false} />}
              </span>
              <span className="flex flex-col items-end shrink-0">
                <span className={`text-sm whitespace-nowrap ${l.kind === 'total' ? 'font-extrabold' : 'font-semibold'}`} style={l.kind === 'menos' ? { color: 'var(--m-neg)' } : undefined}>
                  {money(l.v)}
                </span>
                {l.margem !== undefined && <span className="text-[11px] text-[var(--m-muted)]">margem {pct(l.margem)}</span>}
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 px-4 py-4 border-t border-[var(--m-line)]">
            <span className="text-[15px] font-extrabold">= Lucro líquido</span>
            <span className="font-heading text-lg font-extrabold" style={{ color: dre.net_profit >= 0 ? 'var(--m-pos)' : 'var(--m-neg)' }}>{money(dre.net_profit)}</span>
          </div>
        </div>
        <p className="mx-1 mt-3 text-xs text-[var(--m-muted)]">Regime de competência: entra no mês em que a receita ou despesa aconteceu, mesmo que o pagamento seja em outro mês.</p>
      </section>
    </div>
  );
};

// -------------------------------------------------------------- Fluxo de caixa

export type CashFlowMode = 'daily' | 'weekly' | 'monthly';

export const FluxoScreen: React.FC<{
  periods: CashFlowPeriod[];
  mode: CashFlowMode;
  onMode: (m: CashFlowMode) => void;
  accounts: BankAccount[];
  cashBalance: number;
  money: (v: number) => string;
  month: string;
  onMonth: (m: string) => void;
  onBack: () => void;
}> = ({ periods, mode, onMode, accounts, cashBalance, money, month, onMonth, onBack }) => {
  const [aberto, setAberto] = useState<string | null>(null);
  const entradas = periods.reduce((s, p) => s + Number(p.operational_inflows || 0), 0);
  const saidas = periods.reduce((s, p) => s + Number(p.operational_outflows || 0), 0);
  const ativos = accounts.filter((a) => (a as BankAccount & { active?: boolean }).active !== false);
  return (
    <div className="pb-28">
      <ScreenHeader title="Fluxo de caixa" onBack={onBack}>
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-[var(--m-head-muted)]">Saldo em caixa hoje</span>
          <span className="font-heading text-[30px] leading-tight font-extrabold">{money(cashBalance)}</span>
        </div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {mode !== 'monthly' ? <MonthNav month={month} onChange={onMonth} /> : <span className="text-[13px] text-[var(--m-head-muted)]">Visão por mês</span>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Entradas</span><span className="font-heading text-lg font-extrabold text-emerald-300">{money(entradas)}</span></div>
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Saídas</span><span className="font-heading text-lg font-extrabold text-red-300">{money(saidas)}</span></div>
        </div>
      </ScreenHeader>

      {ativos.length > 0 && (
        <section className="mt-4" aria-label="Contas bancárias">
          <h2 className="mx-5 mb-2 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">Contas</h2>
          <div className="flex gap-3 overflow-x-auto px-4 pb-1">
            {ativos.map((a) => (
              <div key={a.id} className="m-card rounded-[18px] px-4 py-3 min-w-[160px] flex flex-col gap-0.5 shrink-0">
                <span className="text-sm font-semibold truncate">{a.name}</span>
                <span className="text-xs text-[var(--m-muted)] truncate">{a.bank || (a.account_type === 'cash' ? 'Dinheiro' : a.account_type === 'investment' ? 'Investimento' : 'Conta corrente')}</span>
                <span className="font-heading text-base font-extrabold mt-1">{money(Number(a.current_balance || 0))}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="px-4 pt-4">
        <Chips<CashFlowMode> value={mode} onChange={onMode} label="Agrupar por" options={[['daily', 'Por dia'], ['weekly', 'Por semana'], ['monthly', 'Por mês']]} />
      </div>

      <section className="mx-4 mt-3 flex flex-col gap-3" aria-label="Movimento por período">
        {periods
          .filter((p) => mode === 'monthly' || Number(p.operational_inflows || 0) || Number(p.operational_outflows || 0) || Number(p.net_period_change || 0))
          .map((p) => {
            const open = aberto === p.period_key;
            const detalhes = [
              ...p.inflows_details.map((d) => ({ ...d, tipo: 'in' as const })),
              ...p.outflows_details.map((d) => ({ ...d, tipo: 'out' as const })),
            ];
            return (
              <div key={p.period_key} className="m-card rounded-[20px] overflow-hidden">
                <button type="button" onClick={() => setAberto(open ? null : p.period_key)} aria-expanded={open} className="w-full px-4 py-3.5 flex flex-col gap-2 text-left">
                  <span className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[15px] font-bold capitalize">{p.period_label}</span>
                    <ChevronDown className={`w-[18px] h-[18px] text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </span>
                  <span className="grid grid-cols-3 gap-2 w-full text-xs">
                    <span className="flex flex-col"><span className="text-[var(--m-muted)]">Entradas</span><span className="font-bold" style={{ color: 'var(--m-pos)' }}>{money(Number(p.operational_inflows || 0))}</span></span>
                    <span className="flex flex-col"><span className="text-[var(--m-muted)]">Saídas</span><span className="font-bold" style={{ color: 'var(--m-neg)' }}>{money(Number(p.operational_outflows || 0))}</span></span>
                    <span className="flex flex-col items-end"><span className="text-[var(--m-muted)]">Saldo final</span><span className="font-bold">{money(Number(p.closing_balance || 0))}</span></span>
                  </span>
                </button>
                {open && (
                  <div className="border-t border-[var(--m-line)]">
                    {detalhes.length === 0 && <p className="px-4 py-3 text-sm text-[var(--m-muted)]">Sem movimentos neste período.</p>}
                    {detalhes.map((d, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 border-t first:border-t-0 border-[var(--m-line)]">
                        <span className="flex flex-col min-w-0">
                          <span className="text-sm truncate">{d.description}</span>
                          <span className="text-[11px] text-[var(--m-muted)] truncate">{d.category}</span>
                        </span>
                        <span className="text-sm font-bold whitespace-nowrap" style={{ color: d.tipo === 'in' ? 'var(--m-pos)' : 'var(--m-neg)' }}>
                          {d.tipo === 'in' ? '+ ' : '− '}{money(Number(d.amount || 0))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        {periods.length === 0 && <Empty>Nenhum movimento de caixa neste período.</Empty>}
      </section>
      <p className="mx-5 mt-3 text-xs text-[var(--m-muted)]">Regime de caixa: conta o dia em que o dinheiro entrou ou saiu da conta.</p>
    </div>
  );
};

// ------------------------------------------------------------------- Orçamento

export const OrcamentoScreen: React.FC<{
  budgets: Budget[];
  categories: ExpenseCategory[];
  expenses: Expense[];
  money: (v: number) => string;
  month: string;
  onMonth: (m: string) => void;
  canEdit: boolean;
  onSave?: (b: Budget) => void | Promise<void>;
  onBack: () => void;
}> = ({ budgets, categories, expenses, money, month, onMonth, canEdit, onSave, onBack }) => {
  const [editando, setEditando] = useState<ExpenseCategory | null>(null);
  const [valor, setValor] = useState('');
  const [salvando, setSalvando] = useState(false);
  const itens = categories
    .filter((c) => c.active !== false && String(c.group) !== 'revenue' && String(c.group) !== 'equity')
    .map((c) => {
      const entry = budgets.find((b) => b.category_id === c.id && (b.year_month || b.reference_month) === month);
      const orcado = Number(entry?.budgeted_amount || 0);
      const real = expenses
        .filter((e) => e.category_id === c.id && (e.competence_date || '').startsWith(month) && !e.is_equity_movement && String(e.status).toLowerCase() !== 'cancelled')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      return { c, entry, orcado, real, uso: orcado > 0 ? (real / orcado) * 100 : 0 };
    })
    .filter((i) => i.orcado > 0 || i.real > 0)
    .sort((a, b) => (b.orcado > 0 ? 1 : 0) - (a.orcado > 0 ? 1 : 0) || b.uso - a.uso || b.real - a.real);
  const totalOrcado = itens.reduce((s, i) => s + i.orcado, 0);
  const totalReal = itens.filter((i) => i.orcado > 0).reduce((s, i) => s + i.real, 0);
  const estouradas = itens.filter((i) => i.orcado > 0 && i.real > i.orcado).length;
  const semTeto = categories.filter((c) => c.active !== false && String(c.group) !== 'revenue' && String(c.group) !== 'equity' && !itens.some((i) => i.c.id === c.id));

  const abrir = (c: ExpenseCategory, atual: number) => {
    if (!canEdit || !onSave) return;
    setEditando(c);
    setValor(atual ? String(atual).replace('.', ',') : '');
  };
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editando || !onSave) return;
    const existing = budgets.find((b) => b.category_id === editando.id && (b.year_month || b.reference_month) === month);
    setSalvando(true);
    try {
      await onSave({
        id: existing ? existing.id : '',
        company_id: existing?.company_id || '',
        year_month: month,
        category_id: editando.id,
        budgeted_amount: parseDecimalInput(valor),
        actual_amount: 0,
        created_at: new Date().toISOString(),
      });
      setEditando(null);
    } finally {
      setSalvando(false);
    }
  };

  const cor = (uso: number) => (uso > 100 ? 'var(--m-neg)' : uso >= 80 ? '#F59E0B' : 'var(--m-pos)');

  return (
    <div className="pb-28">
      <ScreenHeader title="Orçamento" onBack={onBack}>
        <MonthNav month={month} onChange={onMonth} />
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Teto do mês</span><span className="font-heading text-lg font-extrabold">{money(totalOrcado)}</span></div>
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Gasto até agora</span><span className={`font-heading text-lg font-extrabold ${totalReal > totalOrcado && totalOrcado > 0 ? 'text-red-300' : ''}`}>{money(totalReal)}</span></div>
        </div>
        {estouradas > 0 && <span className="text-[13px] font-bold text-red-300">{estouradas} {estouradas === 1 ? 'categoria passou' : 'categorias passaram'} do teto</span>}
      </ScreenHeader>

      {itens.length > 0 && (
        <section className="mx-4 mt-4" aria-label="Categorias do orçamento">
          <div className="m-card rounded-[20px] overflow-hidden">
            {itens.map((i) => (
              <button key={i.c.id} type="button" onClick={() => abrir(i.c, i.orcado)} className="w-full flex flex-col gap-2 px-4 py-3.5 text-left border-t first:border-t-0 border-[var(--m-line)]">
                <span className="flex items-center justify-between gap-3 w-full">
                  <span className="flex flex-col min-w-0">
                    <span className="text-[15px] font-semibold truncate">{i.c.name}</span>
                    <span className="text-xs text-[var(--m-muted)]">
                      {i.orcado > 0 ? `${money(i.real)} de ${money(i.orcado)}` : `${money(i.real)} gasto · sem teto`}
                    </span>
                  </span>
                  {i.orcado > 0 ? (
                    <span className="text-sm font-extrabold whitespace-nowrap" style={{ color: cor(i.uso) }}>{Math.round(i.uso)}%</span>
                  ) : (
                    canEdit && onSave && <span className="text-[13px] font-bold text-[var(--m-link)] whitespace-nowrap">Definir teto</span>
                  )}
                </span>
                {i.orcado > 0 && (
                  <span className="block h-2 w-full rounded-full bg-[var(--m-line)] overflow-hidden" aria-hidden="true">
                    <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(2, i.uso))}%`, background: cor(i.uso) }} />
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}
      {itens.length === 0 && <Empty>Nenhum teto definido e nenhum gasto neste mês.</Empty>}

      {canEdit && onSave && semTeto.length > 0 && (
        <section className="mx-4 mt-5" aria-label="Outras categorias">
          <h2 className="mx-1 mb-2 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">Definir teto para outras categorias</h2>
          <div className="m-card rounded-[20px] overflow-hidden">
            {semTeto.map((c) => (
              <button key={c.id} type="button" onClick={() => abrir(c, 0)} className="w-full flex items-center justify-between gap-3 min-h-12 px-4 text-left border-t first:border-t-0 border-[var(--m-line)]">
                <span className="text-sm truncate">{c.name}</span>
                <Plus className="w-4 h-4 text-[var(--m-link)] shrink-0" />
              </button>
            ))}
          </div>
        </section>
      )}

      {editando && (
        <Sheet title={`Teto de ${editando.name}`} onClose={() => setEditando(null)}>
          <form onSubmit={salvar} className="flex flex-col gap-4">
            <Field label={`Quanto pode gastar em ${shortMonthLabel(month)}`} value={valor} onChange={setValor} inputMode="decimal" placeholder="0,00" />
            <p className="m-0 text-xs text-[var(--m-muted)]">Deixe 0 para tirar o teto desta categoria.</p>
            <PrimaryButton disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar teto'}</PrimaryButton>
          </form>
        </Sheet>
      )}
    </div>
  );
};

// ----------------------------------------------------------- Produtos e serviços

export const ProdutosScreen: React.FC<{
  products: Product[];
  money: (v: number) => string;
  canEdit: boolean;
  onAdd?: (p: Omit<Product, 'id' | 'created_at'>) => void | Promise<void>;
  onUpdate?: (p: Product) => void | Promise<void>;
  onBack: () => void;
}> = ({ products, money, canEdit, onAdd, onUpdate, onBack }) => {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'ativos' | 'todos'>('ativos');
  const [form, setForm] = useState<null | { id?: string; name: string; price: string; cost: string; description: string; recurring: boolean; active: boolean }>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const q = norm(busca.trim());
  const lista = products
    .filter((p) => (filtro === 'todos' || p.active !== false) && (!q || norm(p.name).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const abrir = (p?: Product) => {
    if (!canEdit) return;
    setErro(null);
    setForm(
      p
        ? { id: p.id, name: p.name, price: p.price ? String(p.price).replace('.', ',') : '', cost: p.cost_estimate ? String(p.cost_estimate).replace('.', ',') : '', description: p.description || '', recurring: !!p.is_recurring, active: p.active !== false }
        : { name: '', price: '', cost: '', description: '', recurring: false, active: true }
    );
  };
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.name.trim()) return setErro('Informe o nome.');
    setSalvando(true);
    setErro(null);
    try {
      const base = { name: form.name.trim(), price: parseDecimalInput(form.price), cost_estimate: parseDecimalInput(form.cost), description: form.description.trim(), is_recurring: form.recurring, active: form.active };
      if (form.id) {
        const orig = products.find((p) => p.id === form.id)!;
        await onUpdate?.({ ...orig, ...base });
      } else {
        await onAdd?.({ ...base, type: form.recurring ? 'subscription' : 'service', company_id: '' });
      }
      setForm(null);
    } catch {
      setErro('Não foi possível salvar. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="pb-28">
      <ScreenHeader title="Produtos e serviços" onBack={onBack} action={canEdit && onAdd ? <HeadButton onClick={() => abrir()} label="Novo produto ou serviço"><Plus className="w-4 h-4" />Novo</HeadButton> : undefined}>
        <SearchBox value={busca} onChange={setBusca} placeholder="Buscar pelo nome" />
      </ScreenHeader>
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-1">
        <Chips<'ativos' | 'todos'> value={filtro} onChange={setFiltro} label="Filtro" options={[['ativos', 'Ativos'], ['todos', 'Todos']]} />
        <span className="text-[13px] text-[var(--m-muted)]">{lista.length} {lista.length === 1 ? 'item' : 'itens'}</span>
      </div>
      {lista.length > 0 && (
        <section className="mx-4 mt-2" aria-label="Lista de produtos e serviços">
          <div className="m-card rounded-[20px] overflow-hidden">
            {lista.map((p) => {
              const custo = Number(p.cost_estimate || 0);
              const margem = p.price > 0 ? ((p.price - custo) / p.price) * 100 : 0;
              return (
                <button key={p.id} type="button" onClick={() => abrir(p)} className="w-full flex items-center gap-3 px-4 py-3 text-left border-t first:border-t-0 border-[var(--m-line)]">
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold truncate">{p.name}</span>
                    <span className="text-xs text-[var(--m-muted)] truncate">
                      {p.is_recurring ? 'Recorrente' : 'Avulso'}{p.active === false ? ' · Inativo' : ''}{custo > 0 ? ` · custo ${money(custo)}` : ''}
                    </span>
                  </span>
                  <span className="flex flex-col items-end shrink-0">
                    <span className="text-sm font-bold">{money(Number(p.price || 0))}</span>
                    {custo > 0 && <span className="text-[11px] font-bold" style={{ color: margem >= 30 ? 'var(--m-pos)' : margem >= 0 ? '#F59E0B' : 'var(--m-neg)' }}>margem {pct(margem)}</span>}
                  </span>
                  {canEdit && <ChevronRight className="w-[18px] h-[18px] text-slate-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {lista.length === 0 && <Empty>{q ? `Nada encontrado com "${busca.trim()}".` : 'Nenhum produto ou serviço cadastrado.'}</Empty>}

      {form && (
        <Sheet title={form.id ? 'Editar produto/serviço' : 'Novo produto/serviço'} onClose={() => setForm(null)}>
          <form onSubmit={salvar} className="flex flex-col gap-4">
            <Field label="Nome" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Preço" value={form.price} onChange={(v) => setForm({ ...form, price: v })} inputMode="decimal" placeholder="0,00" />
              <Field label="Custo" value={form.cost} onChange={(v) => setForm({ ...form, cost: v })} inputMode="decimal" placeholder="0,00" />
            </div>
            <Field label="Descrição" value={form.description} onChange={(v) => setForm({ ...form, description: v })} multiline />
            <Toggle label="Cobrança recorrente" sub="Mensalidade, assinatura ou contrato" checked={form.recurring} onChange={(v) => setForm({ ...form, recurring: v })} />
            <Toggle label="Ativo" sub="Aparece para escolher nos lançamentos" checked={form.active} onChange={(v) => setForm({ ...form, active: v })} />
            {erro && <p className="m-0 text-sm font-semibold" style={{ color: 'var(--m-neg)' }}>{erro}</p>}
            <PrimaryButton disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</PrimaryButton>
          </form>
        </Sheet>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------- Sócios

export const SociosScreen: React.FC<{
  partners: Partner[];
  expenses: Expense[];
  money: (v: number) => string;
  month: string;
  onMonth: (m: string) => void;
  canEdit: boolean;
  onAdd?: (p: Omit<Partner, 'id' | 'company_id' | 'created_at'>) => Promise<boolean | void> | boolean | void;
  onUpdate?: (p: Partner) => Promise<boolean | void> | boolean | void;
  onBack: () => void;
}> = ({ partners, expenses, money, month, onMonth, canEdit, onAdd, onUpdate, onBack }) => {
  const [form, setForm] = useState<null | { id?: string; name: string; role: string; part: string; prolabore: string; document: string }>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const abrir = (p?: Partner) => {
    if (!canEdit) return;
    setErro(null);
    setForm(
      p
        ? { id: p.id, name: p.name, role: p.role || '', part: String(p.equity_percentage ?? p.ownership_percentage ?? '').replace('.', ','), prolabore: p.prolabore_amount ? String(p.prolabore_amount).replace('.', ',') : '', document: p.document || '' }
        : { name: '', role: '', part: '', prolabore: '', document: '' }
    );
  };
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.name.trim()) return setErro('Informe o nome do sócio.');
    const part = parseDecimalInput(form.part);
    if (part < 0 || part > 100) return setErro('A participação precisa ficar entre 0 e 100%.');
    setSalvando(true);
    setErro(null);
    try {
      const base = { name: form.name.trim(), role: form.role.trim() || 'Sócio', equity_percentage: part, prolabore_amount: parseDecimalInput(form.prolabore), document: form.document.trim() };
      const r = form.id ? await onUpdate?.({ ...partners.find((x) => x.id === form.id)!, ...base }) : await onAdd?.(base);
      if (r === false) return setErro('Não foi possível salvar. Confira os dados.');
      setForm(null);
    } catch {
      setErro('Não foi possível salvar. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };
  const ativos = partners.filter((p) => p.active !== false);
  const totalProlabore = ativos.reduce((s, p) => s + Number(p.prolabore_amount || 0), 0);
  const retiradas = expenses.filter((e) => e.is_equity_movement && String(e.status).toLowerCase() !== 'cancelled' && (e.competence_date || e.due_date || '').startsWith(month));
  const totalRetiradas = retiradas.reduce((s, e) => s + Number(e.amount || 0), 0);
  return (
    <div className="pb-28">
      <ScreenHeader title="Sócios" onBack={onBack} action={canEdit && onAdd ? <HeadButton onClick={() => abrir()} label="Novo sócio"><Plus className="w-4 h-4" />Novo</HeadButton> : undefined}>
        <MonthNav month={month} onChange={onMonth} />
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Pró-labore mensal</span><span className="font-heading text-lg font-extrabold">{money(totalProlabore)}</span></div>
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Retiradas no mês</span><span className="font-heading text-lg font-extrabold">{money(totalRetiradas)}</span></div>
        </div>
      </ScreenHeader>
      {ativos.length > 0 && (
        <section className="mx-4 mt-4" aria-label="Sócios">
          <div className="m-card rounded-[20px] overflow-hidden">
            {ativos.map((p) => {
              const part = Number(p.ownership_percentage ?? p.equity_percentage ?? 0);
              return (
                <button key={p.id} type="button" onClick={() => abrir(p)} className="w-full text-left flex items-center gap-3 px-4 py-3.5 border-t first:border-t-0 border-[var(--m-line)]">
                  <span className="w-10 h-10 rounded-full bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center font-heading font-extrabold shrink-0">{(p.name || '?').charAt(0).toUpperCase()}</span>
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold truncate">{p.name}</span>
                    <span className="text-xs text-[var(--m-muted)] truncate">{[p.role, part ? `${pct(part)} da empresa` : ''].filter(Boolean).join(' · ') || 'Sócio'}</span>
                  </span>
                  <span className="flex flex-col items-end shrink-0">
                    <span className="text-[11px] text-[var(--m-muted)]">pró-labore</span>
                    <span className="text-sm font-bold">{money(Number(p.prolabore_amount || 0))}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      {ativos.length === 0 && <Empty>Nenhum sócio cadastrado.</Empty>}
      {retiradas.length > 0 && (
        <section className="mx-4 mt-4" aria-label="Retiradas do mês">
          <h2 className="mx-1 mb-2 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">Retiradas e distribuições do mês</h2>
          <div className="m-card rounded-[20px] overflow-hidden">
            {retiradas.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-3 border-t first:border-t-0 border-[var(--m-line)]">
                <span className="flex flex-col min-w-0">
                  <span className="text-sm font-semibold truncate">{e.description || e.supplier}</span>
                  <span className="text-[11px] text-[var(--m-muted)]">{new Date(`${e.competence_date || e.due_date}T12:00:00`).toLocaleDateString('pt-BR')}</span>
                </span>
                <span className="text-sm font-bold whitespace-nowrap" style={{ color: 'var(--m-neg)' }}>− {formatCurrency(Number(e.amount || 0))}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="mx-5 mt-3 text-xs text-[var(--m-muted)]">Retiradas e distribuições de lucro entram aqui quando lançadas como movimento de sócio.</p>
      {form && (
        <Sheet title={form.id ? 'Editar sócio' : 'Novo sócio'} onClose={() => setForm(null)}>
          <form onSubmit={salvar} className="flex flex-col gap-4">
            <Field label="Nome" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
            <Field label="Cargo" value={form.role} onChange={(v) => setForm({ ...form, role: v })} placeholder="Ex.: Sócio administrador" />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Participação (%)" inputMode="decimal" value={form.part} onChange={(v) => setForm({ ...form, part: v })} placeholder="0" />
              <Field label="Pró-labore" inputMode="decimal" value={form.prolabore} onChange={(v) => setForm({ ...form, prolabore: v })} placeholder="0,00" />
            </div>
            <Field label="CPF" inputMode="numeric" value={form.document} onChange={(v) => setForm({ ...form, document: v })} />
            {erro && <p className="m-0 text-sm font-semibold" style={{ color: 'var(--m-neg)' }}>{erro}</p>}
            <PrimaryButton disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar sócio'}</PrimaryButton>
          </form>
        </Sheet>
      )}
    </div>
  );
};
