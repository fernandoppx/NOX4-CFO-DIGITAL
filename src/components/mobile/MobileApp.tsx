import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Camera,
  ChartPie,
  ChartColumn,
  Package,
  Pencil,
  Settings,
  Target,
  TrendingUp,
  UserCog,
  Handshake,
  CreditCard,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleQuestionMark,
  Eye,
  EyeOff,
  Home,
  List,
  LogOut,
  Mail,
  MessageCircle,
  Monitor,
  MoreHorizontal,
  Phone,
  Plus,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  BankAccount,
  Budget,
  CashFlowPeriod,
  Client,
  Company,
  DREStatement,
  Partner,
  Product,
  Expense,
  ExpenseCategory,
  FinancialIndicators,
  Revenue,
  RevenueCategory,
  User,
} from '../../types';
import { formatCurrency, getTodayISO, parseDecimalInput } from '../../lib/utils';
import { greetingFor, ThemePref, useThemePreference } from '../../lib/mobileUi';
import { ProfilePhotoModal } from '../modals/ProfilePhotoModal';
import type { NavTab } from '../layout/Sidebar';
import {
  CashFlowMode,
  DreScreen,
  Field,
  FluxoScreen,
  HeadButton,
  OrcamentoScreen,
  PrimaryButton,
  ProdutosScreen,
  Sheet,
  SociosScreen,
  Toggle,
} from './MobileScreens';

export interface MobileAlert {
  title: string;
  description?: string;
  severity?: string;
}

type Page =
  | 'inicio'
  | 'lancamentos'
  | 'contas'
  | 'mais'
  | 'assistente'
  | 'gastos'
  | 'clientes'
  | 'dre'
  | 'fluxo'
  | 'orcamento'
  | 'produtos'
  | 'socios'
  | 'legacy';

const SUBPAGES: Page[] = ['gastos', 'clientes', 'dre', 'fluxo', 'orcamento', 'produtos', 'socios', 'legacy'];

interface MobileAppProps {
  currentUser: User;
  currentUserRole: string;
  isSystemAdmin: boolean;
  companies: Company[];
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
  dre: DREStatement;
  indicators: FinancialIndicators;
  alerts: MobileAlert[];
  revenues: Revenue[];
  expenses: Expense[];
  revenueCategories: RevenueCategory[];
  expenseCategories: ExpenseCategory[];
  clients: Client[];
  selectedMonth: string;
  onSelectMonth: (m: string) => void;
  isLoading?: boolean;
  onMarkReceived: (revenueId: string) => void | Promise<void>;
  onMarkPaid: (expenseId: string) => void | Promise<void>;
  onNewTransaction: (type: 'revenue' | 'expense', clientId?: string) => void;
  onEditRevenue: (r: Revenue) => void;
  onEditExpense: (e: Expense) => void;
  /** O Assistente de Lançamentos já montado (modo compacto). */
  assistant: React.ReactNode;
  /** Telas de administração (Equipe, Configurações, Plano) abertas dentro do app. */
  legacyContent?: React.ReactNode;
  legacyTitle?: string;
  onOpenLegacyTab?: (tab: NavTab) => void;
  previousDre?: DREStatement;
  cashFlowPeriods?: CashFlowPeriod[];
  cashFlowMode?: CashFlowMode;
  onChangeCashFlowMode?: (m: CashFlowMode) => void;
  bankAccounts?: BankAccount[];
  budgets?: Budget[];
  onSaveBudget?: (b: Budget) => void | Promise<void>;
  products?: Product[];
  onAddProduct?: (p: Omit<Product, 'id' | 'created_at'>) => void | Promise<void>;
  onUpdateProduct?: (p: Product) => void | Promise<void>;
  partners?: Partner[];
  onAddPartner?: (p: Omit<Partner, 'id' | 'company_id' | 'created_at'>) => Promise<boolean | void> | boolean | void;
  onUpdatePartner?: (p: Partner) => Promise<boolean | void> | boolean | void;
  onAddClient?: (c: Omit<Client, 'id' | 'created_at'>) => void | Promise<unknown>;
  onUpdateClient?: (c: Client) => void | Promise<unknown>;
  onUpdateUser: (u: User) => void;
  onLogout: () => void;
  onUseDesktop: () => void;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1]} ${y}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayLabel(iso: string, today: string): string {
  if (iso === today) return 'Hoje';
  if (iso === addDaysISO(today, -1)) return 'Ontem';
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
}

function shortMoney(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000000) return `R$ ${(v / 1000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 10000) return `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return formatCurrency(v);
}

function initials(name: string): string {
  return (name || '?').trim().charAt(0).toUpperCase();
}

/** Minúsculas e sem acento, para a busca achar "joao" em "João". */
function norm(t: string): string {
  return (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const isOpenStatus = (s: string) => s === 'pending' || s === 'overdue';

interface Mov {
  id: string;
  kind: 'revenue' | 'expense';
  date: string;
  title: string;
  sub: string;
  amount: number;
  status: string;
  raw: Revenue | Expense;
}

export const MobileApp: React.FC<MobileAppProps> = (props) => {
  const {
    currentUser,
    currentUserRole,
    isSystemAdmin,
    companies,
    selectedCompanyId,
    onSelectCompany,
    dre,
    indicators,
    alerts,
    revenues,
    expenses,
    revenueCategories,
    expenseCategories,
    clients,
    selectedMonth,
    onSelectMonth,
    isLoading,
  } = props;

  const { pref, setPref, isDark } = useThemePreference();
  const [page, setPage] = useState<Page>('inicio');
  const [hidden, setHidden] = useState(false);
  const [sheet, setSheet] = useState<null | 'novo' | 'empresa'>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [filtro, setFiltro] = useState<'todos' | 'receitas' | 'despesas' | 'pendentes'>('todos');
  const [busca, setBusca] = useState('');
  const [contasAba, setContasAba] = useState<'pagar' | 'receber'>('pagar');
  const [baixando, setBaixando] = useState<string | null>(null);
  const [gastoCat, setGastoCat] = useState<string | null>(null);
  const [clienteBusca, setClienteBusca] = useState('');
  const [clienteFiltro, setClienteFiltro] = useState<'ativos' | 'todos'>('ativos');
  const [clienteSel, setClienteSel] = useState<string | null>(null);
  const [cliForm, setCliForm] = useState<null | { id?: string; name: string; phone: string; email: string; document: string; segment: string; mrr: string; active: boolean }>(null);
  const [cliErro, setCliErro] = useState<string | null>(null);
  const [cliSalvando, setCliSalvando] = useState(false);

  const today = getTodayISO();
  const company = companies.find((c) => c.id === selectedCompanyId);
  const isViewer = currentUserRole === 'viewer';
  const money = (v: number) => (hidden ? 'R$ ••••' : formatCurrency(v));
  const moneyShort = (v: number) => (hidden ? 'R$ ••••' : shortMoney(v));

  const catName = useMemo(() => {
    const m = new Map<string, string>();
    revenueCategories.forEach((c) => m.set(c.id, c.name));
    expenseCategories.forEach((c) => m.set(c.id, c.name));
    return m;
  }, [revenueCategories, expenseCategories]);

  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);

  const movs: Mov[] = useMemo(() => {
    const r: Mov[] = revenues
      .filter((x) => x.status !== 'cancelled')
      .map((x) => ({
        id: x.id,
        kind: 'revenue' as const,
        date: x.received_date || x.competence_date || x.due_date,
        title: x.description || 'Receita',
        sub: [x.client_id ? clientName.get(x.client_id) : '', catName.get(x.category_id) || 'Receita'].filter(Boolean).join(' · '),
        amount: Number(x.net_amount || 0),
        status: x.status,
        raw: x,
      }));
    const e: Mov[] = expenses
      .filter((x) => x.status !== 'cancelled')
      .map((x) => ({
        id: x.id,
        kind: 'expense' as const,
        date: x.paid_date || x.competence_date || x.due_date,
        title: x.description || x.supplier || 'Despesa',
        sub: [x.supplier, catName.get(x.category_id) || 'Despesa'].filter(Boolean).join(' · '),
        amount: Number(x.amount || 0),
        status: x.status,
        raw: x,
      }));
    return [...r, ...e].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [revenues, expenses, catName, clientName]);

  const openLegacy = (tab: NavTab) => {
    props.onOpenLegacyTab?.(tab);
    go('legacy');
  };

  const go = (p: Page) => {
    setPage(p);
    setSheet(null);
    window.scrollTo?.(0, 0);
  };


  const statusLabel = (m: Mov) => {
    if (m.kind === 'revenue') return m.status === 'received' ? 'Recebido' : m.status === 'overdue' || (isOpenStatus(m.status) && m.raw.due_date < today) ? 'Vencido' : 'A receber';
    return m.status === 'paid' ? 'Pago' : m.status === 'overdue' || (isOpenStatus(m.status) && m.raw.due_date < today) ? 'Vencido' : 'A pagar';
  };

  const MovRow: React.FC<{ m: Mov; onClick?: () => void }> = ({ m, onClick }) => {
    const pos = m.kind === 'revenue';
    const label = statusLabel(m);
    const done = label === 'Recebido' || label === 'Pago';
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full flex items-center gap-3 px-4 py-3 text-left border-t first:border-t-0 border-[var(--m-line)] bg-transparent"
      >
        <span
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-heading font-extrabold text-sm"
          style={{ background: pos ? 'var(--m-pos-bg)' : 'var(--m-neg-bg)', color: pos ? 'var(--m-pos)' : 'var(--m-neg)' }}
        >
          {pos ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownLeft className="w-5 h-5" />}
        </span>
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="text-sm font-semibold truncate">{m.title}</span>
          <span className="flex items-center gap-1.5 text-xs text-[var(--m-muted)] min-w-0">
            <span className="truncate">{m.sub}</span>
            <span
              className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold"
              style={
                done
                  ? { background: 'var(--m-pos-bg)', color: 'var(--m-pos)' }
                  : label === 'Vencido'
                  ? { background: 'var(--m-neg-bg)', color: 'var(--m-neg)' }
                  : { background: 'var(--m-warn-bg)', color: 'var(--m-warn-title)' }
              }
            >
              {label}
            </span>
          </span>
        </span>
        <span className="text-sm font-bold whitespace-nowrap" style={{ color: pos ? 'var(--m-pos)' : 'var(--m-neg)' }}>
          {hidden ? '••••' : `${pos ? '+' : '−'} ${formatCurrency(m.amount)}`}
        </span>
      </button>
    );
  };

  const openEdit = (m: Mov) => {
    if (isViewer) return;
    if (m.kind === 'revenue') props.onEditRevenue(m.raw as Revenue);
    else props.onEditExpense(m.raw as Expense);
  };

  const Avatar: React.FC<{ size: number }> = ({ size }) => (
    <button
      type="button"
      onClick={() => setPhotoOpen(true)}
      aria-label={currentUser.avatar ? 'Trocar foto de perfil' : 'Adicionar foto de perfil'}
      className="relative shrink-0 rounded-full bg-blue-600 text-white font-heading font-extrabold flex items-center justify-center overflow-visible border-2 border-[var(--m-head-border)]"
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {currentUser.avatar ? (
        <img src={currentUser.avatar} alt="" className="w-full h-full rounded-full object-cover" />
      ) : (
        initials(currentUser.name || currentUser.email)
      )}
      <span className="absolute -right-1 -bottom-1 w-[22px] h-[22px] rounded-full bg-white border-2 border-[var(--m-head)] flex items-center justify-center">
        <Camera className="w-3 h-3 text-slate-900" />
      </span>
    </button>
  );

  // ------------------------------------------------------------------ Início
  const next7 = addDaysISO(today, 7);
  const receber = revenues.filter((r) => isOpenStatus(r.status) && r.due_date <= next7);
  const pagar = expenses.filter((e) => isOpenStatus(e.status) && e.due_date <= next7);
  const receberTotal = receber.reduce((s, r) => s + Number(r.net_amount || 0), 0);
  const pagarTotal = pagar.reduce((s, e) => s + Number(e.amount || 0), 0);
  const receberVencidos = receber.filter((r) => r.due_date < today).length;
  const pagarVencidos = pagar.filter((e) => e.due_date < today).length;
  const despesasMes = Number(dre.cost_of_services || 0) + Number(dre.total_operating_expenses || 0);
  const lucroPct = dre.net_revenue > 0 ? Math.max(0, Math.min(100, (dre.net_profit / dre.net_revenue) * 100)) : 0;

  const Inicio = (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-[72px] m-safe-top rounded-b-[28px] flex flex-col gap-5 border-b border-[var(--m-head-border)]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar size={48} />
            <div className="min-w-0 flex flex-col">
              <span className="font-heading text-lg font-extrabold truncate">{greetingFor(currentUser.name)}</span>
              <button
                type="button"
                onClick={() => companies.length > 1 && setSheet('empresa')}
                className="flex items-center gap-1 text-[13px] font-semibold text-[var(--m-head-muted)] min-h-[28px] text-left"
                aria-label="Trocar empresa"
              >
                <span className="truncate">{company?.name || 'Empresa'}</span>
                {companies.length > 1 && <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
              </button>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setHidden((h) => !h)}
              aria-label={hidden ? 'Mostrar valores' : 'Ocultar valores'}
              className="w-11 h-11 rounded-full bg-[var(--m-head-2)] border border-[var(--m-head-border)] flex items-center justify-center"
            >
              {hidden ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={() => document.getElementById('m-alertas')?.scrollIntoView({ behavior: 'smooth' })}
              aria-label={`Alertas: ${alerts.length}`}
              className="relative w-11 h-11 rounded-full bg-[var(--m-head-2)] border border-[var(--m-head-border)] flex items-center justify-center"
            >
              <Bell className="w-5 h-5" />
              {alerts.length > 0 && (
                <span className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-amber-500 border-2 border-[var(--m-head-2)]" />
              )}
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-[var(--m-head-muted)]">Resultado de caixa do mês</span>
          <span className="font-heading text-[34px] leading-tight font-extrabold tracking-tight">{money(indicators.cash_result_month ?? 0)}</span>
          {isLoading && <span className="text-[13px] text-[var(--m-head-muted)]">Atualizando…</span>}
        </div>
      </header>

      <section className="mx-4 -mt-12 m-card rounded-[20px] p-4 px-2 grid grid-cols-4 gap-1 shadow-lg shadow-slate-900/5" aria-label="Atalhos">
        {[
          { label: 'Lançar com IA', icon: <Sparkles className="w-6 h-6" />, onClick: () => go('assistente') },
          { label: 'Foto do comprovante', icon: <Camera className="w-6 h-6" />, onClick: () => go('assistente') },
          { label: 'Nova despesa', icon: <ArrowDown className="w-6 h-6" />, onClick: () => props.onNewTransaction('expense') },
          { label: 'Nova receita', icon: <ArrowUp className="w-6 h-6" />, onClick: () => props.onNewTransaction('revenue') },
        ].map((a) => (
          <button key={a.label} type="button" disabled={isViewer} onClick={a.onClick} className="flex flex-col items-center gap-2 py-1 disabled:opacity-40">
            <span className="w-[52px] h-[52px] rounded-2xl bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center">{a.icon}</span>
            <span className="text-xs font-semibold text-center leading-tight">{a.label}</span>
          </button>
        ))}
      </section>

      <section className="mx-4 mt-4 m-card rounded-[20px] p-5 flex flex-col gap-3.5" aria-label="Resultado do mês">
        <div className="flex items-center justify-between">
          <h2 className="m-0 font-heading text-base font-bold">Resultado de {MONTHS[Number(selectedMonth.split('-')[1]) - 1]}</h2>
          <button type="button" onClick={() => go('dre')} className="text-[13px] font-semibold text-[var(--m-link)] min-h-[44px]">
            Ver DRE
          </button>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm text-[var(--m-muted)]">Lucro líquido</span>
          <span className="font-heading text-2xl font-extrabold" style={{ color: dre.net_profit >= 0 ? 'var(--m-pos)' : 'var(--m-neg)' }}>
            {money(dre.net_profit)}
          </span>
        </div>
        <div className="h-2.5 rounded-full bg-[var(--m-bar)] overflow-hidden">
          <div className="h-full bg-blue-600 rounded-full" style={{ width: `${lucroPct}%` }} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="flex flex-col gap-0.5"><span className="text-xs text-[var(--m-muted)]">Receita líquida</span><span className="text-[15px] font-bold">{moneyShort(dre.net_revenue)}</span></div>
          <div className="flex flex-col gap-0.5"><span className="text-xs text-[var(--m-muted)]">Despesas</span><span className="text-[15px] font-bold">{moneyShort(despesasMes)}</span></div>
          <div className="flex flex-col gap-0.5"><span className="text-xs text-[var(--m-muted)]">Margem</span><span className="text-[15px] font-bold">{hidden ? '••' : `${(dre.net_margin || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</span></div>
        </div>
      </section>

      <section className="mx-4 mt-4 grid grid-cols-2 gap-3" aria-label="Próximos 7 dias">
        <button type="button" onClick={() => { setContasAba('receber'); go('contas'); }} className="m-card rounded-[20px] p-4 flex flex-col gap-1.5 text-left">
          <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--m-pos)' }}><ArrowUpRight className="w-3.5 h-3.5" />A receber em 7 dias</span>
          <span className="font-heading text-lg font-extrabold">{moneyShort(receberTotal)}</span>
          <span className="text-xs text-[var(--m-muted)]">{receber.length} {receber.length === 1 ? 'título' : 'títulos'}{receberVencidos ? ` · ${receberVencidos} vencido${receberVencidos > 1 ? 's' : ''}` : ''}</span>
        </button>
        <button type="button" onClick={() => { setContasAba('pagar'); go('contas'); }} className="m-card rounded-[20px] p-4 flex flex-col gap-1.5 text-left">
          <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--m-neg)' }}><ArrowDownLeft className="w-3.5 h-3.5" />A pagar em 7 dias</span>
          <span className="font-heading text-lg font-extrabold">{moneyShort(pagarTotal)}</span>
          <span className="text-xs text-[var(--m-muted)]">{pagar.length} {pagar.length === 1 ? 'conta' : 'contas'}{pagarVencidos ? ` · ${pagarVencidos} vencida${pagarVencidos > 1 ? 's' : ''}` : ''}</span>
        </button>
      </section>

      <div id="m-alertas">
        {alerts.slice(0, 2).map((a, i) => (
          <section key={i} className="mx-4 mt-4 rounded-[20px] p-4 flex gap-3 items-start border" style={{ background: 'var(--m-warn-bg)', borderColor: 'var(--m-warn-border)' }} aria-label="Alerta">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--m-warn-ic)' }} />
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-bold" style={{ color: 'var(--m-warn-title)' }}>{a.title}</span>
              {a.description && <span className="text-[13px] leading-snug" style={{ color: 'var(--m-warn-text)' }}>{a.description}</span>}
            </div>
          </section>
        ))}
      </div>

      <section className="mx-4 mt-4 m-card rounded-[20px] py-1" aria-label="Últimas movimentações">
        <div className="flex items-center justify-between px-5 py-1">
          <h2 className="m-0 font-heading text-base font-bold">Últimas movimentações</h2>
          <button type="button" onClick={() => go('lancamentos')} className="text-[13px] font-semibold text-[var(--m-link)] min-h-[44px]">Ver todas</button>
        </div>
        {movs.slice(0, 5).map((m) => <MovRow key={`${m.kind}-${m.id}`} m={m} onClick={() => openEdit(m)} />)}
        {movs.length === 0 && (
          <p className="px-5 pb-4 text-sm text-[var(--m-muted)]">Nenhum lançamento ainda. Use "Lançar com IA" ou o botão + para começar.</p>
        )}
      </section>
    </div>
  );

  // ------------------------------------------------------------- Lançamentos
  const doMes = movs.filter((m) => {
    const comp = (m.raw.competence_date || m.date || '').slice(0, 7);
    return comp === selectedMonth;
  });
  const entradas = doMes.filter((m) => m.kind === 'revenue').reduce((s, m) => s + m.amount, 0);
  const saidas = doMes.filter((m) => m.kind === 'expense').reduce((s, m) => s + m.amount, 0);
  const q = busca.trim().toLowerCase();
  const filtrados = doMes.filter(
    (m) =>
      (filtro === 'todos' ||
        (filtro === 'receitas' && m.kind === 'revenue') ||
        (filtro === 'despesas' && m.kind === 'expense') ||
        (filtro === 'pendentes' && isOpenStatus(m.status))) &&
      (!q || `${m.title} ${m.sub}`.toLowerCase().includes(q))
  );
  const porDia: Array<{ dia: string; itens: Mov[] }> = [];
  filtrados.forEach((m) => {
    const d = (m.raw.competence_date || m.date).slice(0, 10);
    const g = porDia.find((x) => x.dia === d);
    if (g) g.itens.push(m);
    else porDia.push({ dia: d, itens: [m] });
  });
  porDia.sort((a, b) => (a.dia < b.dia ? 1 : -1));

  const Lancamentos = (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-6 m-safe-top flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="m-0 font-heading text-[22px] font-extrabold">Lançamentos</h1>
          <div className="flex items-center gap-1 bg-[var(--m-head-2)] border border-[var(--m-head-border)] rounded-full">
            <button type="button" aria-label="Mês anterior" onClick={() => onSelectMonth(shiftMonth(selectedMonth, -1))} className="w-10 h-10 flex items-center justify-center"><ChevronLeft className="w-4 h-4" /></button>
            <span className="text-[13px] font-semibold capitalize whitespace-nowrap">{monthLabel(selectedMonth).replace(/ (\d{4})$/, '/$1').replace(/^(\S{3})\S*/, '$1')}</span>
            <button type="button" aria-label="Próximo mês" onClick={() => onSelectMonth(shiftMonth(selectedMonth, 1))} className="w-10 h-10 flex items-center justify-center"><ChevronRight className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Entradas</span><span className="font-heading text-lg font-extrabold text-emerald-300">{moneyShort(entradas)}</span></div>
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Saídas</span><span className="font-heading text-lg font-extrabold text-red-300">{moneyShort(saidas)}</span></div>
        </div>
        <label className="relative block">
          <span className="sr-only">Buscar lançamento</span>
          <Search className="w-[18px] h-[18px] text-slate-500 absolute left-3.5 top-[15px]" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por descrição, cliente ou fornecedor"
            className="w-full h-12 rounded-[14px] pl-10 pr-3 bg-white text-slate-900 text-[15px] border-0 outline-none"
          />
        </label>
      </header>
      <div className="flex gap-2 px-4 pt-3.5 pb-1 overflow-x-auto" role="group" aria-label="Filtro">
        {([['todos', 'Todos'], ['receitas', 'Receitas'], ['despesas', 'Despesas'], ['pendentes', 'Pendentes']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filtro === id}
            onClick={() => setFiltro(id)}
            className={`shrink-0 min-h-10 px-4 rounded-full text-sm font-semibold border ${
              filtro === id ? 'bg-[var(--m-text)] text-[var(--m-bg)] border-[var(--m-text)]' : 'bg-[var(--m-card)] text-[var(--m-text)] border-[var(--m-border)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {porDia.map((g) => (
        <section key={g.dia} className="mx-4 mt-3" aria-label={dayLabel(g.dia, today)}>
          <div className="flex justify-between px-1 pb-2 text-[13px] text-[var(--m-muted)]">
            <span className="font-bold capitalize">{dayLabel(g.dia, today)}</span>
          </div>
          <div className="m-card rounded-[20px] overflow-hidden">
            {g.itens.map((m) => <MovRow key={`${m.kind}-${m.id}`} m={m} onClick={() => openEdit(m)} />)}
          </div>
        </section>
      ))}
      {porDia.length === 0 && (
        <p className="mx-6 mt-8 text-center text-sm text-[var(--m-muted)]">Nenhum lançamento neste mês com esse filtro.</p>
      )}
    </div>
  );

  // ------------------------------------------------------------------ Contas
  const abertas = (contasAba === 'pagar'
    ? expenses.filter((e) => isOpenStatus(e.status)).map((e) => ({ id: e.id, due: e.due_date, desc: e.description || e.supplier, valor: Number(e.amount || 0) }))
    : revenues.filter((r) => isOpenStatus(r.status)).map((r) => ({ id: r.id, due: r.due_date, desc: r.description, valor: Number(r.net_amount || 0) }))
  ).sort((a, b) => (a.due < b.due ? -1 : 1));
  const grupos = [
    { titulo: 'Vencidas', cor: 'var(--m-neg)', itens: abertas.filter((c) => c.due < today) },
    { titulo: 'Próximos 7 dias', cor: 'var(--m-text)', itens: abertas.filter((c) => c.due >= today && c.due <= next7) },
    { titulo: 'Depois', cor: 'var(--m-text)', itens: abertas.filter((c) => c.due > next7) },
  ].filter((g) => g.itens.length);
  const somaVencidas = abertas.filter((c) => c.due < today).reduce((s, c) => s + c.valor, 0);
  const somaProximas = abertas.filter((c) => c.due >= today && c.due <= addDaysISO(today, 30)).reduce((s, c) => s + c.valor, 0);

  const baixar = async (id: string) => {
    setBaixando(id);
    try {
      if (contasAba === 'pagar') await props.onMarkPaid(id);
      else await props.onMarkReceived(id);
    } finally {
      setBaixando(null);
    }
  };

  const Contas = (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-5 m-safe-top flex flex-col gap-4">
        <h1 className="m-0 font-heading text-[22px] font-extrabold">Contas</h1>
        <div className="grid grid-cols-2 bg-[var(--m-head-2)] rounded-[14px] p-1" role="tablist" aria-label="Tipo de conta">
          {(['pagar', 'receber'] as const).map((aba) => (
            <button
              key={aba}
              type="button"
              role="tab"
              aria-selected={contasAba === aba}
              onClick={() => setContasAba(aba)}
              className={`min-h-11 rounded-[10px] text-sm font-bold ${contasAba === aba ? 'bg-white text-slate-900' : 'text-[var(--m-head-muted)]'}`}
            >
              {aba === 'pagar' ? 'A pagar' : 'A receber'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-red-300">Vencidas</span><span className="font-heading text-lg font-extrabold">{moneyShort(somaVencidas)}</span></div>
          <div className="bg-[var(--m-head-2)] rounded-2xl px-3.5 py-3 flex flex-col"><span className="text-xs text-[var(--m-head-muted)]">Próximos 30 dias</span><span className="font-heading text-lg font-extrabold">{moneyShort(somaProximas)}</span></div>
        </div>
      </header>
      {grupos.map((g) => (
        <section key={g.titulo} className="mx-4 mt-4" aria-label={g.titulo}>
          <h2 className="mx-1 mb-2 text-[13px] font-bold" style={{ color: g.cor }}>{g.titulo}</h2>
          <div className="m-card rounded-[20px] overflow-hidden">
            {g.itens.map((c) => {
              const d = new Date(`${c.due}T12:00:00`);
              const venc = c.due < today;
              return (
                <div key={c.id} className="flex items-center gap-3 pl-4 pr-3 py-3.5 border-t first:border-t-0 border-[var(--m-line)]">
                  <div className="w-11 shrink-0 flex flex-col items-center py-1.5 rounded-xl" style={{ background: venc ? 'var(--m-neg-bg)' : 'var(--m-line)', color: venc ? 'var(--m-neg)' : 'var(--m-text)' }}>
                    <span className="font-heading text-base font-extrabold">{String(d.getDate()).padStart(2, '0')}</span>
                    <span className="text-[10px] font-bold uppercase">{MONTHS[d.getMonth()].slice(0, 3)}</span>
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-sm font-semibold truncate">{c.desc}</span>
                    <span className="text-xs text-[var(--m-muted)]">{money(c.valor)}</span>
                  </div>
                  {!isViewer && (
                    <button
                      type="button"
                      disabled={baixando === c.id}
                      onClick={() => baixar(c.id)}
                      className="min-h-10 px-3 rounded-[10px] text-[13px] font-bold border border-blue-200 bg-[var(--m-chip)] text-[var(--m-chip-ic)] whitespace-nowrap disabled:opacity-50"
                    >
                      {baixando === c.id ? '…' : contasAba === 'pagar' ? 'Pagar' : 'Receber'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {grupos.length === 0 && (
        <p className="mx-6 mt-8 text-center text-sm text-[var(--m-muted)]">
          {contasAba === 'pagar' ? 'Nenhuma conta a pagar em aberto.' : 'Nenhum valor a receber em aberto.'}
        </p>
      )}
    </div>
  );

  // ---------------------------------------------------- Gastos por categoria
  const mesDe = (e: Expense) => (e.competence_date || e.due_date || '').slice(0, 7);
  const contaComoGasto = (e: Expense) => e.status !== 'cancelled' && !e.is_equity_movement;
  const mesAnterior = shiftMonth(selectedMonth, -1);
  const despesasDoMes = expenses.filter((e) => contaComoGasto(e) && mesDe(e) === selectedMonth);
  const totalGastos = despesasDoMes.reduce((s, e) => s + Number(e.amount || 0), 0);
  const anteriorPorCat = new Map<string, number>();
  expenses
    .filter((e) => contaComoGasto(e) && mesDe(e) === mesAnterior)
    .forEach((e) => anteriorPorCat.set(e.category_id || '-', (anteriorPorCat.get(e.category_id || '-') || 0) + Number(e.amount || 0)));
  type CatGasto = { id: string; nome: string; total: number; qtd: number };
  const catMap = new Map<string, CatGasto>();
  despesasDoMes.forEach((e) => {
    const id = e.category_id || '-';
    const g = catMap.get(id) || { id, nome: catName.get(id) || 'Sem categoria', total: 0, qtd: 0 };
    g.total += Number(e.amount || 0);
    g.qtd += 1;
    catMap.set(id, g);
  });
  const porCategoria: CatGasto[] = Array.from(catMap.values()).sort((x, y) => y.total - x.total);
  const catAtual = gastoCat ? porCategoria.find((c) => c.id === gastoCat) : undefined;
  const movsDaCategoria = movs.filter(
    (m) => m.kind === 'expense' && ((m.raw as Expense).category_id || '-') === gastoCat && mesDe(m.raw as Expense) === selectedMonth
  );
  const variacao = (id: string, atual: number) => {
    const ant = anteriorPorCat.get(id) || 0;
    if (ant <= 0) return null;
    return Math.round(((atual - ant) / ant) * 100);
  };

  const MonthNav = (
    <div className="flex items-center gap-1 bg-[var(--m-head-2)] border border-[var(--m-head-border)] rounded-full">
      <button type="button" aria-label="Mês anterior" onClick={() => onSelectMonth(shiftMonth(selectedMonth, -1))} className="w-10 h-10 flex items-center justify-center"><ChevronLeft className="w-4 h-4" /></button>
      <span className="text-[13px] font-semibold capitalize whitespace-nowrap">{monthLabel(selectedMonth).replace(/ (\d{4})$/, '/$1').replace(/^(\S{3})\S*/, '$1')}</span>
      <button type="button" aria-label="Próximo mês" onClick={() => onSelectMonth(shiftMonth(selectedMonth, 1))} className="w-10 h-10 flex items-center justify-center"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );

  const BackBtn: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
    <button type="button" onClick={onClick} aria-label={label} className="w-11 h-11 -ml-2 flex items-center justify-center rounded-full shrink-0">
      <ChevronLeft className="w-6 h-6" />
    </button>
  );

  const Gastos = (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-6 m-safe-top flex flex-col gap-4">
        <div className="flex items-center gap-1 min-w-0">
          <BackBtn onClick={() => (gastoCat ? setGastoCat(null) : go('mais'))} label={gastoCat ? 'Voltar para as categorias' : 'Voltar'} />
          <h1 className="m-0 font-heading text-[20px] font-extrabold leading-tight break-words">{catAtual ? catAtual.nome : 'Gastos por categoria'}</h1>
        </div>
        <div className="self-start">{MonthNav}</div>
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-[var(--m-head-muted)]">{catAtual ? 'Gasto nesta categoria' : `Total de gastos em ${MONTHS[Number(selectedMonth.split('-')[1]) - 1]}`}</span>
          <span className="font-heading text-[30px] leading-tight font-extrabold">{money(catAtual ? catAtual.total : totalGastos)}</span>
          <span className="text-[13px] text-[var(--m-head-muted)]">
            {catAtual
              ? `${catAtual.qtd} ${catAtual.qtd === 1 ? 'lançamento' : 'lançamentos'} · ${totalGastos > 0 ? Math.round((catAtual.total / totalGastos) * 100) : 0}% dos gastos do mês`
              : `${despesasDoMes.length} ${despesasDoMes.length === 1 ? 'lançamento' : 'lançamentos'} em ${porCategoria.length} ${porCategoria.length === 1 ? 'categoria' : 'categorias'}`}
          </span>
        </div>
      </header>

      {!gastoCat && porCategoria.length > 0 && (
        <section className="mx-4 mt-4" aria-label="Categorias">
          <div className="m-card rounded-[20px] overflow-hidden">
            {porCategoria.map((c, i) => {
              const pct = totalGastos > 0 ? (c.total / totalGastos) * 100 : 0;
              const v = variacao(c.id, c.total);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { setGastoCat(c.id); window.scrollTo?.(0, 0); }}
                  className="w-full flex flex-col gap-2 px-4 py-3.5 text-left border-t first:border-t-0 border-[var(--m-line)]"
                >
                  <span className="flex items-center gap-3 w-full">
                    <span className="w-8 h-8 rounded-[10px] bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center font-heading text-[13px] font-extrabold shrink-0">{i + 1}</span>
                    <span className="flex-1 min-w-0 flex flex-col">
                      <span className="text-[15px] font-semibold truncate">{c.nome}</span>
                      <span className="text-xs text-[var(--m-muted)]">
                        {Math.round(pct)}% · {c.qtd} {c.qtd === 1 ? 'lançamento' : 'lançamentos'}
                        {v !== null && (
                          <span className="font-bold" style={{ color: v > 0 ? 'var(--m-neg)' : 'var(--m-pos)' }}>
                            {' '}· {v > 0 ? '↑' : v < 0 ? '↓' : ''}{Math.abs(v)}% vs mês anterior
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="text-sm font-bold whitespace-nowrap">{money(c.total)}</span>
                    <ChevronRight className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                  </span>
                  <span className="block h-2 w-full rounded-full bg-[var(--m-line)] overflow-hidden" aria-hidden="true">
                    <span className="block h-full rounded-full bg-blue-600" style={{ width: `${Math.max(2, pct)}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {gastoCat && (
        <section className="mx-4 mt-4" aria-label="Lançamentos da categoria">
          <div className="m-card rounded-[20px] overflow-hidden">
            {movsDaCategoria.map((m) => <MovRow key={m.id} m={m} onClick={() => openEdit(m)} />)}
          </div>
          {movsDaCategoria.length === 0 && <p className="mx-2 mt-6 text-center text-sm text-[var(--m-muted)]">Nenhum lançamento nesta categoria no mês.</p>}
        </section>
      )}

      {!gastoCat && porCategoria.length === 0 && (
        <p className="mx-6 mt-8 text-center text-sm text-[var(--m-muted)]">Nenhum gasto lançado neste mês.</p>
      )}
    </div>
  );

  // ----------------------------------------------------------------- Clientes
  const ativo = (c: Client) => String(c.status || '').toLowerCase() === 'active';
  const qCli = norm(clienteBusca.trim());
  const clientesLista = clients
    .filter((c) => (clienteFiltro === 'todos' || ativo(c)) && (!qCli || norm(c.name).includes(qCli)))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const receitasDoCliente = (id: string) => revenues.filter((r) => r.client_id === id && r.status !== 'cancelled');
  const emAbertoCliente = (id: string) =>
    receitasDoCliente(id).filter((r) => isOpenStatus(r.status)).reduce((s, r) => s + Number(r.net_amount || 0), 0);
  const cliAtual = clienteSel ? clients.find((c) => c.id === clienteSel) : undefined;
  const so = (t: string) => (t || '').replace(/\D/g, '');
  const whatsLink = (tel: string) => {
    const d = so(tel);
    if (d.length < 10) return '';
    return `https://wa.me/${d.length <= 11 ? `55${d}` : d}`;
  };

  const canEdit = !isViewer;
  const abrirCliForm = (c?: Client) => {
    setCliErro(null);
    setCliForm(
      c
        ? { id: c.id, name: c.name || '', phone: c.phone || '', email: c.email || '', document: c.document || '', segment: c.segment || '', mrr: c.mrr ? String(c.mrr).replace('.', ',') : '', active: ativo(c) }
        : { name: clienteBusca.trim(), phone: '', email: '', document: '', segment: '', mrr: '', active: true }
    );
  };
  const salvarCliente = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliForm) return;
    if (!cliForm.name.trim()) return setCliErro('Informe o nome do cliente.');
    setCliSalvando(true);
    setCliErro(null);
    const base = {
      name: cliForm.name.trim(),
      phone: cliForm.phone.trim(),
      email: cliForm.email.trim(),
      document: cliForm.document.trim(),
      segment: cliForm.segment.trim() || undefined,
      mrr: cliForm.mrr ? parseDecimalInput(cliForm.mrr) : undefined,
      status: (cliForm.active ? 'active' : 'inactive') as Client['status'],
    };
    try {
      if (cliForm.id) {
        const orig = clients.find((c) => c.id === cliForm.id)!;
        await props.onUpdateClient?.({ ...orig, ...base });
      } else {
        await props.onAddClient?.({ ...base, company_id: selectedCompanyId, contract_start_date: today });
      }
      setCliForm(null);
    } catch {
      setCliErro('Não foi possível salvar. Tente de novo.');
    } finally {
      setCliSalvando(false);
    }
  };

  const ClienteForm = cliForm && (
    <Sheet title={cliForm.id ? 'Editar cliente' : 'Novo cliente'} onClose={() => setCliForm(null)}>
      <form onSubmit={salvarCliente} className="flex flex-col gap-4">
        <Field label="Nome" required value={cliForm.name} onChange={(v) => setCliForm({ ...cliForm, name: v })} />
        <Field label="Telefone / WhatsApp" type="tel" inputMode="tel" value={cliForm.phone} onChange={(v) => setCliForm({ ...cliForm, phone: v })} placeholder="(00) 00000-0000" />
        <Field label="E-mail" type="email" inputMode="email" value={cliForm.email} onChange={(v) => setCliForm({ ...cliForm, email: v })} />
        <Field label="CPF ou CNPJ" inputMode="numeric" value={cliForm.document} onChange={(v) => setCliForm({ ...cliForm, document: v })} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Segmento" value={cliForm.segment} onChange={(v) => setCliForm({ ...cliForm, segment: v })} placeholder="Ex.: Academia" />
          <Field label="Mensalidade" inputMode="decimal" value={cliForm.mrr} onChange={(v) => setCliForm({ ...cliForm, mrr: v })} placeholder="0,00" />
        </div>
        <Toggle label="Cliente ativo" checked={cliForm.active} onChange={(v) => setCliForm({ ...cliForm, active: v })} />
        {cliErro && <p className="m-0 text-sm font-semibold" style={{ color: 'var(--m-neg)' }}>{cliErro}</p>}
        <PrimaryButton disabled={cliSalvando}>{cliSalvando ? 'Salvando…' : 'Salvar cliente'}</PrimaryButton>
      </form>
    </Sheet>
  );

  const ClienteDetalhe = cliAtual ? (() => {
    const recs = receitasDoCliente(cliAtual.id);
    const aberto = recs.filter((r) => isOpenStatus(r.status));
    const vencido = aberto.filter((r) => r.due_date < today).reduce((s, r) => s + Number(r.net_amount || 0), 0);
    const recebidoMes = recs
      .filter((r) => r.status === 'received' && (r.received_date || r.competence_date || '').slice(0, 7) === selectedMonth)
      .reduce((s, r) => s + Number(r.net_amount || 0), 0);
    const movsCli = movs.filter((m) => m.kind === 'revenue' && (m.raw as Revenue).client_id === cliAtual.id).slice(0, 20);
    const wa = whatsLink(cliAtual.phone);
    const acoes = [
      cliAtual.phone ? { label: 'Ligar', icon: <Phone className="w-5 h-5" />, href: `tel:${so(cliAtual.phone)}` } : null,
      wa ? { label: 'WhatsApp', icon: <MessageCircle className="w-5 h-5" />, href: wa } : null,
      cliAtual.email ? { label: 'E-mail', icon: <Mail className="w-5 h-5" />, href: `mailto:${cliAtual.email}` } : null,
    ].filter(Boolean) as Array<{ label: string; icon: React.ReactNode; href: string }>;
    return (
      <div className="pb-28">
        <header className="bg-[var(--m-head)] text-white px-5 pb-6 m-safe-top flex flex-col gap-4">
          <div className="flex items-center gap-1">
            <BackBtn onClick={() => setClienteSel(null)} label="Voltar para clientes" />
            <span className="flex-1 text-[15px] font-semibold">Clientes</span>
            {canEdit && props.onUpdateClient && <HeadButton onClick={() => abrirCliForm(cliAtual)} label="Editar cliente"><Pencil className="w-4 h-4" />Editar</HeadButton>}
          </div>
          <div className="flex items-center gap-3.5">
            <span className="w-14 h-14 rounded-full bg-blue-600 flex items-center justify-center font-heading text-xl font-extrabold shrink-0">{initials(cliAtual.name)}</span>
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <h1 className="m-0 font-heading text-[20px] font-extrabold leading-tight break-words">{cliAtual.name}</h1>
              <span className="text-[13px] text-[var(--m-head-muted)] truncate">{[cliAtual.segment, ativo(cliAtual) ? 'Ativo' : 'Inativo'].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
          {acoes.length > 0 && (
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${acoes.length}, minmax(0, 1fr))` }}>
              {acoes.map((a) => (
                <a key={a.label} href={a.href} target={a.label === 'WhatsApp' ? '_blank' : undefined} rel="noreferrer" className="min-h-12 rounded-[14px] bg-[var(--m-head-2)] border border-[var(--m-head-border)] flex items-center justify-center gap-2 text-sm font-bold text-white no-underline">
                  {a.icon}{a.label}
                </a>
              ))}
            </div>
          )}
        </header>
        <div className="mx-4 mt-4 grid grid-cols-2 gap-3">
          <div className="m-card rounded-[20px] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-[var(--m-muted)]">Em aberto</span>
            <span className="font-heading text-lg font-extrabold">{moneyShort(aberto.reduce((s, r) => s + Number(r.net_amount || 0), 0))}</span>
            {vencido > 0 && <span className="text-xs font-bold" style={{ color: 'var(--m-neg)' }}>{moneyShort(vencido)} vencido</span>}
          </div>
          <div className="m-card rounded-[20px] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-[var(--m-muted)]">Recebido em {MONTHS[Number(selectedMonth.split('-')[1]) - 1]}</span>
            <span className="font-heading text-lg font-extrabold" style={{ color: 'var(--m-pos)' }}>{moneyShort(recebidoMes)}</span>
          </div>
        </div>
        {(cliAtual.document || cliAtual.email || cliAtual.phone || cliAtual.mrr || cliAtual.contract_value) && (
          <section className="mx-4 mt-4" aria-label="Dados do cliente">
            <div className="m-card rounded-[20px] overflow-hidden text-sm">
              {[
                ['Telefone', cliAtual.phone],
                ['E-mail', cliAtual.email],
                ['CPF/CNPJ', cliAtual.document],
                ['Mensalidade', cliAtual.mrr ? money(Number(cliAtual.mrr)) : ''],
                ['Valor do contrato', cliAtual.contract_value ? money(Number(cliAtual.contract_value)) : ''],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 px-4 py-3 border-t first:border-t-0 border-[var(--m-line)]">
                    <span className="text-[var(--m-muted)] shrink-0">{k}</span>
                    <span className="font-semibold text-right break-all">{v}</span>
                  </div>
                ))}
            </div>
          </section>
        )}
        <section className="mx-4 mt-4" aria-label="Lançamentos do cliente">
          <div className="flex items-center justify-between mx-1 mb-2">
            <h2 className="m-0 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">Lançamentos</h2>
            {!isViewer && (
              <button type="button" onClick={() => props.onNewTransaction('revenue', cliAtual.id)} className="min-h-10 px-3 rounded-[10px] text-[13px] font-bold bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center gap-1">
                <Plus className="w-4 h-4" />Nova receita
              </button>
            )}
          </div>
          <div className="m-card rounded-[20px] overflow-hidden">
            {movsCli.map((m) => <MovRow key={m.id} m={m} onClick={() => openEdit(m)} />)}
          </div>
          {movsCli.length === 0 && <p className="mx-2 mt-4 text-center text-sm text-[var(--m-muted)]">Nenhuma receita lançada para este cliente.</p>}
        </section>
      </div>
    );
  })() : null;

  const Clientes = ClienteDetalhe || (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-5 m-safe-top flex flex-col gap-4">
        <div className="flex items-center gap-1">
          <BackBtn onClick={() => go('mais')} label="Voltar" />
          <h1 className="m-0 flex-1 font-heading text-[22px] font-extrabold">Clientes</h1>
          {canEdit && props.onAddClient && <HeadButton onClick={() => abrirCliForm()} label="Novo cliente"><Plus className="w-4 h-4" />Novo</HeadButton>}
        </div>
        <label className="relative block">
          <span className="sr-only">Buscar cliente pelo nome</span>
          <Search className="w-[18px] h-[18px] text-slate-500 absolute left-3.5 top-[15px]" />
          <input
            type="search"
            value={clienteBusca}
            onChange={(e) => setClienteBusca(e.target.value)}
            placeholder="Buscar cliente pelo nome"
            autoComplete="off"
            className="w-full h-12 rounded-[14px] pl-10 pr-3 bg-white text-slate-900 text-[15px] border-0 outline-none"
          />
        </label>
      </header>
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-1">
        <div className="flex gap-2" role="group" aria-label="Filtro de clientes">
          {([['ativos', 'Ativos'], ['todos', 'Todos']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={clienteFiltro === id}
              onClick={() => setClienteFiltro(id)}
              className={`min-h-10 px-4 rounded-full text-sm font-semibold border ${
                clienteFiltro === id ? 'bg-[var(--m-text)] text-[var(--m-bg)] border-[var(--m-text)]' : 'bg-[var(--m-card)] text-[var(--m-text)] border-[var(--m-border)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-[13px] text-[var(--m-muted)]">{clientesLista.length} {clientesLista.length === 1 ? 'cliente' : 'clientes'}</span>
      </div>
      {clientesLista.length > 0 && (
        <section className="mx-4 mt-2" aria-label="Lista de clientes">
          <div className="m-card rounded-[20px] overflow-hidden">
            {clientesLista.map((c) => {
              const aberto = emAbertoCliente(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { setClienteSel(c.id); window.scrollTo?.(0, 0); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left border-t first:border-t-0 border-[var(--m-line)]"
                >
                  <span className="w-10 h-10 rounded-full bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center font-heading font-extrabold shrink-0">{initials(c.name)}</span>
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold truncate">{c.name}</span>
                    <span className="text-xs text-[var(--m-muted)] truncate">{c.phone || c.email || c.segment || (ativo(c) ? 'Ativo' : 'Inativo')}</span>
                  </span>
                  {aberto > 0 && (
                    <span className="flex flex-col items-end shrink-0">
                      <span className="text-[11px] text-[var(--m-muted)]">em aberto</span>
                      <span className="text-sm font-bold" style={{ color: 'var(--m-warn-title)' }}>{moneyShort(aberto)}</span>
                    </span>
                  )}
                  <ChevronRight className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                </button>
              );
            })}
          </div>
        </section>
      )}
      {clientesLista.length === 0 && (
        <p className="mx-6 mt-8 text-center text-sm text-[var(--m-muted)]">
          {qCli ? `Nenhum cliente encontrado com "${clienteBusca.trim()}".` : clienteFiltro === 'ativos' ? 'Nenhum cliente ativo cadastrado.' : 'Nenhum cliente cadastrado.'}
        </p>
      )}
    </div>
  );

  // -------------------------------------------------------------------- Mais
  // Curadoria do app: só o que ajuda no dia a dia dos lançamentos. DRE, fluxo de caixa,
  // orçamento, sócios, equipe, configurações e plano ficam na versão de computador.
  const isOwner = currentUserRole === 'owner' || isSystemAdmin;
  const ic = 'w-5 h-5';
  const secoes: Array<{ titulo: string; itens: Array<{ ic: React.ReactNode; nome: string; sub: string; onClick: () => void }> }> = [
    {
      titulo: 'Relatórios',
      itens: [
        { ic: <ChartColumn className={ic} />, nome: 'DRE do mês', sub: 'Receita, custos, despesas e lucro', onClick: () => go('dre') },
        { ic: <TrendingUp className={ic} />, nome: 'Fluxo de caixa', sub: 'Entradas, saídas e resultado por período', onClick: () => go('fluxo') },
        { ic: <ChartPie className={ic} />, nome: 'Gastos por categoria', sub: 'Para onde foi o dinheiro no mês', onClick: () => { setGastoCat(null); go('gastos'); } },
      ],
    },
    {
      titulo: 'Gestão',
      itens: [
        { ic: <Users className={ic} />, nome: 'Clientes', sub: 'Buscar pelo nome, contato e valores em aberto', onClick: () => { setClienteSel(null); go('clientes'); } },
        { ic: <Package className={ic} />, nome: 'Produtos e serviços', sub: 'Preço, custo e margem', onClick: () => go('produtos') },
        { ic: <Target className={ic} />, nome: 'Orçamento', sub: 'Teto de gastos por categoria', onClick: () => go('orcamento') },
        { ic: <Handshake className={ic} />, nome: 'Sócios', sub: 'Pró-labore e retiradas', onClick: () => go('socios') },
      ],
    },
    {
      titulo: 'Conta',
      itens: [
        ...(isOwner ? [{ ic: <UserCog className={ic} />, nome: 'Equipe', sub: 'Usuários e permissões', onClick: () => openLegacy('team') }] : []),
        { ic: <Settings className={ic} />, nome: 'Configurações', sub: 'Empresas, plano de contas, regras da IA', onClick: () => openLegacy('settings') },
        ...(isOwner ? [{ ic: <CreditCard className={ic} />, nome: 'Plano e cobrança', sub: 'Assinatura e leituras com IA', onClick: () => openLegacy('billing') }] : []),
        { ic: <CircleQuestionMark className={ic} />, nome: 'Ajuda e treinamentos', sub: 'Manual e suporte por WhatsApp', onClick: () => window.open('/ajuda.html', '_blank') },
        { ic: <Monitor className={ic} />, nome: 'Versão de computador', sub: 'Abrir o layout completo do site', onClick: props.onUseDesktop },
      ],
    },
  ];
  const roleLabel = isSystemAdmin ? 'Admin do sistema' : currentUserRole === 'owner' ? 'Proprietário' : currentUserRole === 'finance' ? 'Financeiro' : 'Visualizador';

  const Mais = (
    <div className="pb-28">
      <header className="bg-[var(--m-head)] text-white px-5 pb-5 m-safe-top flex items-center gap-3.5">
        <Avatar size={56} />
        <div className="flex-1 min-w-0 flex flex-col">
          <span className="font-heading text-[17px] font-extrabold truncate">{currentUser.name || currentUser.email}</span>
          <span className="text-[13px] text-[var(--m-head-muted)] truncate">{roleLabel} · {company?.name}</span>
        </div>
      </header>
      <section className="mx-4 mt-4" aria-label="Aparência">
        <h2 className="mx-1 mb-2 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">Aparência</h2>
        <div className="m-card rounded-[20px] p-1.5 grid grid-cols-3 gap-1" role="radiogroup" aria-label="Tema do app">
          {([['claro', 'Claro', 'Sempre claro'], ['escuro', 'Escuro', 'Sempre escuro'], ['auto', 'Automático', 'Igual ao celular']] as Array<[ThemePref, string, string]>).map(([id, nome, desc]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={pref === id}
              onClick={() => setPref(id)}
              className={`min-h-12 rounded-[14px] flex flex-col items-center justify-center gap-0.5 text-[13px] font-bold ${
                pref === id ? 'bg-[var(--m-text)] text-[var(--m-bg)]' : 'text-[var(--m-text)]'
              }`}
            >
              {nome}
              <span className="text-[11px] font-medium opacity-80">{desc}</span>
            </button>
          ))}
        </div>
      </section>
      {secoes.map((s) => (
        <section key={s.titulo} className="mx-4 mt-4" aria-label={s.titulo}>
          <h2 className="mx-1 mb-2 text-[13px] font-bold text-[var(--m-muted)] uppercase tracking-wide">{s.titulo}</h2>
          <div className="m-card rounded-[20px] overflow-hidden">
            {s.itens.map((i) => (
              <button key={i.nome} type="button" onClick={i.onClick} className="w-full flex items-center gap-3.5 min-h-14 px-4 border-t first:border-t-0 border-[var(--m-line)] text-left">
                <span className="w-9 h-9 rounded-[10px] bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center shrink-0">{i.ic}</span>
                <span className="flex-1 flex flex-col"><span className="text-[15px] font-semibold">{i.nome}</span><span className="text-xs text-[var(--m-muted)]">{i.sub}</span></span>
                <ChevronRight className="w-[18px] h-[18px] text-slate-400" />
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="mx-4 mt-5">
        <button type="button" onClick={props.onLogout} className="w-full min-h-[52px] rounded-2xl m-card text-red-600 font-bold text-[15px] flex items-center justify-center gap-2">
          <LogOut className="w-4 h-4" />Sair da conta
        </button>
      </div>
    </div>
  );

  // -------------------------------------------------------------- Assistente
  const Assistente = (
    <div className="flex flex-col h-[100dvh]">
      <header className="bg-[var(--m-head)] text-white px-3 pb-3 m-safe-top flex items-center gap-2 shrink-0">
        <button type="button" onClick={() => go('inicio')} aria-label="Voltar ao início" className="w-11 h-11 flex items-center justify-center rounded-full">
          <ChevronLeft className="w-6 h-6" />
        </button>
        <div className="flex flex-col">
          <h1 className="m-0 font-heading text-lg font-extrabold">Assistente com IA</h1>
          <span className="text-xs text-[var(--m-head-muted)]">Nada é gravado sem a sua confirmação</span>
        </div>
      </header>
      <div className="flex-1 min-h-0 bg-white text-slate-900">{props.assistant}</div>
    </div>
  );

  const moneyFull = (v: number) => (hidden ? 'R$ ••••' : formatCurrency(v));
  const voltarMais = () => go('mais');
  const Dre = <DreScreen dre={dre} prev={props.previousDre} money={moneyFull} month={selectedMonth} onMonth={onSelectMonth} onBack={voltarMais} />;
  const Fluxo = (
    <FluxoScreen
      periods={props.cashFlowPeriods || []}
      mode={props.cashFlowMode || 'monthly'}
      onMode={(m) => props.onChangeCashFlowMode?.(m)}
      accounts={props.bankAccounts || []}
      cashBalance={Number(indicators.cash_balance || 0)}
      money={moneyFull}
      month={selectedMonth}
      onMonth={onSelectMonth}
      onBack={voltarMais}
    />
  );
  const Orcamento = (
    <OrcamentoScreen
      budgets={props.budgets || []}
      categories={expenseCategories}
      expenses={expenses}
      money={moneyFull}
      month={selectedMonth}
      onMonth={onSelectMonth}
      canEdit={canEdit}
      onSave={props.onSaveBudget}
      onBack={voltarMais}
    />
  );
  const Produtos = <ProdutosScreen products={props.products || []} money={moneyFull} canEdit={canEdit} onAdd={props.onAddProduct} onUpdate={props.onUpdateProduct} onBack={voltarMais} />;
  const Socios = <SociosScreen partners={props.partners || []} expenses={expenses} money={moneyFull} month={selectedMonth} onMonth={onSelectMonth} canEdit={canEdit} onAdd={props.onAddPartner} onUpdate={props.onUpdatePartner} onBack={voltarMais} />;

  const Legacy = (
    <div className="pb-28 min-h-[100dvh]">
      <header className="bg-[var(--m-head)] text-white px-3 pb-3 m-safe-top flex items-center gap-2 sticky top-0 z-20">
        <button type="button" onClick={voltarMais} aria-label="Voltar" className="w-11 h-11 flex items-center justify-center rounded-full">
          <ChevronLeft className="w-6 h-6" />
        </button>
        <h1 className="m-0 font-heading text-lg font-extrabold truncate">{props.legacyTitle}</h1>
      </header>
      <div className="m-legacy px-3 py-4 bg-[#F1F5F9] text-slate-900 min-h-[60dvh]">{props.legacyContent}</div>
    </div>
  );

  const navItem = (id: Page, label: string, icon: React.ReactNode) => {
    const on = page === id || (id === 'mais' && SUBPAGES.includes(page));
    return (
      <button
        type="button"
        onClick={() => go(id)}
        aria-current={on ? 'page' : undefined}
        className="flex flex-col items-center gap-1 min-h-11 text-[11px]"
        style={{ color: on ? 'var(--m-nav-on)' : 'var(--m-nav-ic)', fontWeight: on ? 700 : 600 }}
      >
        {icon}
        {label}
      </button>
    );
  };

  return (
    <div className={`nox-m font-sans antialiased min-h-[100dvh] ${isDark ? 'nox-dark' : ''}`}>
      {page === 'inicio' && Inicio}
      {page === 'lancamentos' && Lancamentos}
      {page === 'contas' && Contas}
      {page === 'mais' && Mais}
      {page === 'assistente' && Assistente}
      {page === 'gastos' && Gastos}
      {page === 'clientes' && Clientes}
      {page === 'dre' && Dre}
      {page === 'fluxo' && Fluxo}
      {page === 'orcamento' && Orcamento}
      {page === 'produtos' && Produtos}
      {page === 'socios' && Socios}
      {page === 'legacy' && Legacy}
      {ClienteForm}

      {page !== 'assistente' && (
        <nav
          className="fixed left-0 right-0 bottom-0 z-30 bg-[var(--m-nav)] border-t border-[var(--m-border)] grid grid-cols-5 items-start pt-2 m-safe-bottom"
          aria-label="Menu principal"
        >
          {navItem('inicio', 'Início', <Home className="w-6 h-6" />)}
          {navItem('lancamentos', 'Lançamentos', <List className="w-6 h-6" />)}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setSheet('novo')}
              disabled={isViewer}
              aria-label="Novo lançamento"
              className="w-14 h-14 -mt-7 rounded-full bg-blue-600 border-4 border-[var(--m-bg)] flex items-center justify-center shadow-lg shadow-blue-600/30 disabled:opacity-50"
            >
              <Plus className="w-7 h-7 text-white" />
            </button>
          </div>
          {navItem('contas', 'Contas', <CalendarDays className="w-6 h-6" />)}
          {navItem('mais', 'Mais', <MoreHorizontal className="w-6 h-6" />)}
        </nav>
      )}

      {sheet && (
        <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-modal="true" aria-label={sheet === 'novo' ? 'Novo lançamento' : 'Trocar empresa'}>
          <button type="button" aria-label="Fechar" className="absolute inset-0 bg-slate-950/50" onClick={() => setSheet(null)} />
          <div className="relative w-full m-card rounded-t-[24px] p-4 pb-8 flex flex-col gap-2 text-[var(--m-text)]">
            <div className="flex items-center justify-between px-1 pb-1">
              <h2 className="m-0 font-heading text-base font-bold">{sheet === 'novo' ? 'Novo lançamento' : 'Trocar empresa'}</h2>
              <button type="button" onClick={() => setSheet(null)} aria-label="Fechar" className="w-11 h-11 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            {sheet === 'novo' &&
              [
                { label: 'Lançar com IA', sub: 'Mensagem, foto do comprovante ou extrato', icon: <Sparkles className="w-5 h-5" />, onClick: () => go('assistente') },
                { label: 'Nova despesa', sub: 'Formulário completo', icon: <ArrowDown className="w-5 h-5" />, onClick: () => { setSheet(null); props.onNewTransaction('expense'); } },
                { label: 'Nova receita', sub: 'Formulário completo', icon: <ArrowUp className="w-5 h-5" />, onClick: () => { setSheet(null); props.onNewTransaction('revenue'); } },
              ].map((o) => (
                <button key={o.label} type="button" onClick={o.onClick} className="flex items-center gap-3 min-h-14 px-3 rounded-2xl border border-[var(--m-border)] text-left">
                  <span className="w-10 h-10 rounded-xl bg-[var(--m-chip)] text-[var(--m-chip-ic)] flex items-center justify-center">{o.icon}</span>
                  <span className="flex flex-col"><span className="text-[15px] font-bold">{o.label}</span><span className="text-xs text-[var(--m-muted)]">{o.sub}</span></span>
                </button>
              ))}
            {sheet === 'empresa' &&
              companies.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { onSelectCompany(c.id); setSheet(null); }}
                  className="flex items-center justify-between min-h-14 px-4 rounded-2xl border border-[var(--m-border)] text-left text-[15px] font-semibold"
                >
                  <span className="truncate">{c.name}</span>
                  {c.id === selectedCompanyId && <Check className="w-5 h-5 text-[var(--m-link)]" />}
                </button>
              ))}
          </div>
        </div>
      )}

      {photoOpen && (
        <ProfilePhotoModal
          isOpen={photoOpen}
          onClose={() => setPhotoOpen(false)}
          currentUser={currentUser}
          onSaveProfile={(u) => props.onUpdateUser(u)}
        />
      )}
    </div>
  );
};
