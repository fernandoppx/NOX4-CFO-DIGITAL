import React from 'react';
import { getRoleLabel } from '../../lib/utils';
import {
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  FileSpreadsheet,
  Users,
  Package,
  Layers,
  PiggyBank,
  UserCheck,
  LineChart,
  Settings,
  CreditCard,
  ChevronRight,
  ShieldCheck,
  Building2,
  ChevronDown,
  UserPlus,
  LogOut,
  X,
  LifeBuoy,
  PieChart,
  Sparkles,
  MessageCircle,
  ExternalLink,
  Search,
} from 'lucide-react';
import IconeLogo from '../brand/novo-icone.png';
import { User, Company } from '../../types';
import { HELP_CENTER_URL, SUPPORT_WHATSAPP_URL } from '../../lib/support';

export type NavTab =
  | 'dashboard'
  | 'assistant'
  | 'revenues'
  | 'expenses'
  | 'expense_breakdown'
  | 'receivables'
  | 'payables'
  | 'cashflow'
  | 'dre'
  | 'clients'
  | 'products'
  | 'cost_centers'
  | 'budget'
  | 'partners'
  | 'team'
  | 'settings'
  | 'billing'
  | 'admin_panel';

interface SidebarProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  currentUser?: User;
  isSystemAdmin?: boolean;
  currentUserRole?: string;
  userOrganizations?: Company[];
  activeOrganizationId?: string;
  onSelectCompany?: (companyId: string) => void;
  onLogout?: () => void;
  /** Controle do menu no celular (abre por cima da tela) */
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  /** Abre a busca (⌘K) */
  onOpenSearch?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  currentUser,
  isSystemAdmin = false,
  currentUserRole = 'owner',
  userOrganizations = [],
  activeOrganizationId,
  onSelectCompany,
  onLogout,
  isMobileOpen = false,
  onCloseMobile,
  onOpenSearch,
}) => {
  const selectTab = (tab: NavTab) => {
    onSelectTab(tab);
    onCloseMobile?.();
  };

  // Ordem pela frequência de uso (posição serial): o que se usa todo dia vem primeiro.
  const navSections: Array<{ title: string | null; items: Array<{ id: NavTab; label: string; icon: any }> }> = [
    {
      title: null,
      items: [
        { id: 'dashboard', label: 'Visão geral', icon: LayoutDashboard },
        { id: 'assistant', label: 'Assistente', icon: Sparkles },
      ],
    },
    {
      title: 'Financeiro',
      items: [
        { id: 'revenues', label: 'Receitas', icon: TrendingUp },
        { id: 'expenses', label: 'Despesas', icon: TrendingDown },
        { id: 'receivables', label: 'A receber', icon: ArrowDownLeft },
        { id: 'payables', label: 'A pagar', icon: ArrowUpRight },
        { id: 'cashflow', label: 'Fluxo de caixa', icon: Calculator },
        { id: 'dre', label: 'DRE', icon: FileSpreadsheet },
        { id: 'expense_breakdown', label: 'Gastos por categoria', icon: PieChart },
      ],
    },
    {
      title: 'Gestão',
      items: [
        { id: 'clients', label: 'Clientes', icon: Users },
        { id: 'products', label: 'Produtos e serviços', icon: Package },
        { id: 'cost_centers', label: 'Centros de resultado', icon: Layers },
        { id: 'budget', label: 'Orçamento', icon: PiggyBank },
        { id: 'partners', label: 'Sócios', icon: UserCheck },
      ],
    },
    {
      title: 'Empresa',
      items: [
        { id: 'team', label: 'Equipe', icon: UserPlus },
        { id: 'settings', label: 'Configurações', icon: Settings },
        ...(currentUserRole === 'owner' ? [{ id: 'billing' as NavTab, label: 'Plano e cobrança', icon: CreditCard }] : []),
      ],
    },
  ];

  const currentCompanyName =
    userOrganizations.find((c) => c.id === activeOrganizationId)?.name || userOrganizations[0]?.name || 'Empresa';
  const initials = (currentUser?.name || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  const itemCls = (active: boolean) =>
    `w-full flex items-center gap-2.5 h-8 px-2 rounded-md text-[13px] transition-colors ${
      active
        ? 'bg-white text-slate-900 font-medium shadow-[0_0_0_1px_rgb(28_27_25/0.06),0_1px_2px_rgb(28_27_25/0.05)]'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
    }`;

  return (
    <>
      {isMobileOpen && (
        <div className="fixed inset-0 bg-slate-950/30 z-40 lg:hidden" onClick={onCloseMobile} aria-hidden="true" />
      )}
      <aside
        className={`w-60 bg-slate-100 border-r border-slate-200 flex flex-col h-screen select-none shrink-0 text-slate-700
          fixed inset-y-0 left-0 z-50 transform transition-transform duration-200 lg:static lg:translate-x-0
          ${isMobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
        aria-label="Menu principal"
      >
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fechar menu"
            className="lg:hidden absolute top-3 right-3 p-1.5 rounded-md text-slate-500 hover:bg-slate-200 z-10"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {/* Empresa (como o workspace do Linear): um único seletor no app inteiro */}
        <div className="px-3 pt-3 pb-2">
          <div className="relative flex items-center gap-2 h-10 px-2 rounded-lg hover:bg-slate-200/50">
            <img src={IconeLogo} alt="NOX4" className="w-6 h-6 rounded-md object-contain bg-slate-900 p-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-slate-900 truncate leading-tight">{currentCompanyName}</p>
              <p className="text-[11px] text-slate-500 leading-tight">NOX4 CFO</p>
            </div>
            {userOrganizations.length > 1 && (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  aria-label="Trocar de empresa"
                  value={activeOrganizationId}
                  onChange={(e) => onSelectCompany?.(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                >
                  {userOrganizations.map((comp) => (
                    <option key={comp.id} value={comp.id}>
                      {comp.name}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              className="mt-2 w-full flex items-center gap-2 h-8 px-2.5 rounded-md bg-white border border-slate-200 text-[13px] text-slate-500 hover:border-slate-300 hover:text-slate-700"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="flex-1 text-left">Buscar</span>
              <kbd className="text-[11px] text-slate-400 font-sans">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-3 space-y-4">
          {navSections.map((sec, sIdx) => (
            <div key={sIdx}>
              {sec.title && <p className="px-2 pt-1 pb-1 text-[11px] font-medium text-slate-400">{sec.title}</p>}
              <div className="space-y-px">
                {sec.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = currentTab === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`nav-btn-${item.id}`}
                      onClick={() => selectTab(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={itemCls(isActive)}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} strokeWidth={1.75} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-3 pb-3 pt-2 border-t border-slate-200 space-y-px">
          <a
            id="nav-btn-help"
            href={HELP_CENTER_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onCloseMobile?.()}
            className={itemCls(false)}
          >
            <LifeBuoy className="w-4 h-4 text-slate-400 shrink-0" strokeWidth={1.75} />
            <span className="flex-1 text-left truncate">Ajuda</span>
            <ExternalLink className="w-3 h-3 text-slate-300" />
          </a>
          <a
            id="nav-btn-support-whatsapp"
            href={SUPPORT_WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onCloseMobile?.()}
            className={itemCls(false)}
          >
            <MessageCircle className="w-4 h-4 text-slate-400 shrink-0" strokeWidth={1.75} />
            <span className="flex-1 text-left truncate">Suporte</span>
            <ExternalLink className="w-3 h-3 text-slate-300" />
          </a>

        </div>
      </aside>
    </>
  );
};
