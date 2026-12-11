import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { CommandPalette, type CommandItem } from './components/layout/CommandPalette';
import {
  LayoutDashboard, Sparkles, TrendingUp, TrendingDown, ArrowDownLeft, ArrowUpRight, Calculator, FileSpreadsheet,
  PieChart, Users, Package, Layers, PiggyBank, UserCheck, UserPlus, Settings as SettingsIcon, CreditCard, Plus,
} from 'lucide-react';
import { MobileApp } from './components/mobile/MobileApp';
import { useMobileLayout } from './lib/mobileUi';
import { Header } from './components/layout/Header';
import { ExecutiveDashboard } from './components/dashboard/ExecutiveDashboard';
import { DREView } from './components/dre/DREView';
import { CashFlowView } from './components/cashflow/CashFlowView';
import { RevenuesView } from './components/transactions/RevenuesView';
import { ExpensesView } from './components/transactions/ExpensesView';
import { ReceivablesPayablesView } from './components/transactions/ReceivablesPayablesView';
import { ClientsView } from './components/management/ClientsView';
import { ProductsView } from './components/management/ProductsView';
import { CostCentersView } from './components/management/CostCentersView';
import { BudgetView } from './components/management/BudgetView';
import { PartnersView } from './components/management/PartnersView';
import { SettingsView } from './components/settings/SettingsView';
import { PlanAndBillingView } from './components/settings/PlanAndBillingView';
import { NewTransactionModal } from './components/modals/NewTransactionModal';
import { EditTransactionModal } from './components/modals/EditTransactionModal';
import { LoginView } from './components/auth/LoginView';
import { VerifyEmailView } from './components/auth/VerifyEmailView';
import { CreateOrganizationOnboarding } from './components/auth/CreateOrganizationOnboarding';
import { EmailConfirmedView } from './components/auth/EmailConfirmedView';
import { WaitingOrganizationView } from './components/auth/WaitingOrganizationView';
import { PlansView } from './components/billing/PlansView';
import { ExpenseBreakdownView } from './components/analysis/ExpenseBreakdownView';
import { CheckoutView } from './components/billing/CheckoutView';
import { SubscriptionProcessingView } from './components/billing/SubscriptionProcessingView';
import { AccessBlockedView, AccessNoticeBanner, AnnualRenewalModal, useAccessStatus } from './components/billing/AccessGate';
import { TeamView } from './components/team/TeamView';
import { NoxLogo } from './components/brand/NoxLogo';
import { AssistantWorkspace } from './components/assistant/AssistantWorkspace';
import { AssistantDrawer } from './components/assistant/AssistantDrawer';
import { AttachmentPreviewModal } from './components/assistant/AttachmentPreviewModal';
import { InternalPreviewApp } from './dev/preview/InternalPreviewApp';
import { isInternalPreviewEnabled } from './dev/preview/previewGuard';
import { supabase } from './lib/supabase';
import {
  loadUserProfile,
  loadUserOrganizations,
  isSystemAdmin,
  claimPendingInvitations,
  getUserRoleInOrganization,
  createOrganizationRPC, OrganizationCreationDeniedError } from './lib/supabaseAuth';

import { createEmptyDatabase, DatabaseState } from './lib/mockDatabase';
import { toSystemPaymentMethod } from './lib/financialRowMappers';
import { fetchAllRows } from './lib/supabasePaging';
import {
  loadCompanyFinancialData,
  migrateLegacyLocalData,
  clearLegacyLocalDataIfFullyMigrated,
  insertExpense,
  updateExpense as updateExpenseInDb,
  deleteExpense as deleteExpenseInDb,
  insertRevenueCategory,
  insertExpenseCategory,
  updateRevenueCategory,
  updateExpenseCategory,
  deleteCategory as deleteCategoryInDb,
  insertCostCenter,
  updateCostCenter as updateCostCenterInDb,
  deleteCostCenter as deleteCostCenterInDb,
  updateClient as updateClientInDb,
  insertClients as insertClientsInDb,
  deleteClient as deleteClientInDb,
  upsertBudget,
  insertBankAccount,
  updateBankAccount as updateBankAccountInDb,
  deleteBankAccount as deleteBankAccountInDb,
} from './lib/financialRepository';
import { getCurrentYearMonth, getTodayISO, parseDecimalInput } from './lib/utils';

import {
  calculateDRE,
  calculateCashFlow,
  calculateIndicators,
  calculateClientProfitability,
  generateProactiveAlerts,
  normalizeTransactionStatus,
} from './lib/financialEngine';

import {
  User,
  CompanyRole,
  Revenue,
  Expense,
  Client,
  Product,
  CostCenter,
  Company,
  Budget,
  Partner,
  RevenueCategory,
  ExpenseCategory,
  ExpenseGroup,
  Category,
  Plan,
  AccountsReceivable,
  AccountsPayable,
  PartnerTransaction,
  TransactionStatus,
  BankAccount,
} from './types';

/** Limites de espera na abertura do sistema */
const AUTH_TIMEOUT_MS = 8000;
const DATA_TIMEOUT_MS = 15000;

class TimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(`${label} excedeu ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function isNetworkError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  return /failed to fetch|networkerror|network request failed|load failed/i.test(msg);
}

export default function App() {
  // Authentication & Multi-Tenant State (Supabase Auth & RLS)
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [isSysAdmin, setIsSysAdmin] = useState<boolean>(false);
  const [currentUserRole, setCurrentUserRole] = useState<'owner' | 'finance' | 'system_admin' | string>('owner');
  const [userOrganizations, setUserOrganizations] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [isCreateOrgModalOpen, setIsCreateOrgModalOpen] = useState<boolean>(false);

  // Detecção de rotas públicas com prioridade absoluta
  const getInitialRoute = (): string => {
    if (typeof window === 'undefined') return '/';
    const path = window.location.pathname || '';
    const hash = window.location.hash || '';
    const search = window.location.search || '';

    if (path === '/__dev/preview' || path.startsWith('/__dev/preview')) {
      return '/__dev/preview';
    }
    if (path === '/auth/verify-email' || path.startsWith('/auth/verify-email')) {
      return '/auth/verify-email';
    }
    if (
      path === '/auth/confirmed' ||
      path.startsWith('/auth/confirmed') ||
      hash.includes('type=signup') ||
      hash.includes('type=email_change') ||
      hash.includes('type=recovery') ||
      hash.includes('email-confirmed') ||
      search.includes('type=signup') ||
      search.includes('confirmation=true')
    ) {
      return '/auth/confirmed';
    }
    if (path === '/auth/register' || path.startsWith('/auth/register')) {
      return '/auth/register';
    }
    if (path === '/login' || path.startsWith('/login')) {
      return '/login';
    }
    if (path === '/plans' || path.startsWith('/plans')) {
      return '/plans';
    }
    if (path === '/checkout' || path.startsWith('/checkout')) {
      return '/checkout';
    }
    if (path === '/subscription/processing' || path.startsWith('/subscription/processing')) {
      return '/subscription/processing';
    }
    return path || '/';
  };

  const [currentRoute, setCurrentRoute] = useState<string>(() => getInitialRoute());
  const [selectedPlanId, setSelectedPlanId] = useState<string>(() => {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return sessionStorage.getItem('nox4_selected_plan_id') || '';
    }
    return '';
  });

  const navigateTo = (route: string) => {
    setCurrentRoute(route);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState(null, '', route);
    }
  };
  const [tempVerifyEmail, setTempVerifyEmail] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return params.get('email') || '';
    }
    return '';
  });

  const [isEmailConfirmedScreen, setIsEmailConfirmedScreen] = useState<boolean>(() => currentRoute === '/auth/confirmed');

  // Listen to browser popstate (back/forward)
  useEffect(() => {
    const handlePopState = () => {
      const newRoute = getInitialRoute();
      setCurrentRoute(newRoute);
      if (newRoute === '/auth/confirmed') {
        setIsEmailConfirmedScreen(true);
      }
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const emailParam = params.get('email');
        if (emailParam) {
          setTempVerifyEmail(emailParam);
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Estado em memória dos dados da empresa selecionada.
  // A fonte da verdade é o Supabase: nada financeiro é salvo no navegador.
  const [db, setDb] = useState<DatabaseState>(() => createEmptyDatabase());
  const [isFinancialDataLoading, setIsFinancialDataLoading] = useState<boolean>(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);

  // Navigation & Filter States
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const { isMobile, isSmallScreen, layoutPref, setLayoutPref } = useMobileLayout();
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentYearMonth());
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);

  // Assistente de Lançamentos
  const [previewAttachment, setPreviewAttachment] = useState<{ path: string; title?: string } | null>(null);
  const [settingsInitialSubTab, setSettingsInitialSubTab] = useState<'assistant_rules' | 'categories' | undefined>(undefined);

  // Falha de conexão com o servidor na abertura (ex.: Supabase fora do ar)
  const [connectionError, setConnectionError] = useState<string | null>(null);
  // Evita carregar o contexto do usuário duas vezes na abertura (getSession + INITIAL_SESSION)
  const syncStateRef = useRef<{ userId: string | null; inFlight: Promise<void> | null }>({ userId: null, inFlight: null });

  // Unified sync of user context, roles, and organizations
  const syncUserContext = (userId: string, userEmail?: string, metadata?: any, force = false): Promise<void> => {
    const state = syncStateRef.current;
    if (!force && state.userId === userId) {
      // Já carregado (ou carregando) para este usuário: reaproveita
      return state.inFlight || Promise.resolve();
    }
    const run = runSyncUserContext(userId, userEmail, metadata).finally(() => {
      if (syncStateRef.current.inFlight === run) syncStateRef.current.inFlight = null;
    });
    syncStateRef.current = { userId, inFlight: run };
    return run;
  };

  const runSyncUserContext = async (userId: string, userEmail?: string, metadata?: any) => {
    try {
      // Consultas independentes em paralelo (antes eram 3 idas ao servidor em sequência)
      const [profile, isGlobalAdmin] = await Promise.all([
        loadUserProfile(userId, userEmail, metadata),
        isSystemAdmin(userId),
        userEmail ? claimPendingInvitations(userEmail, userId) : Promise.resolve(),
      ]);

      // Load permitted organizations
      const orgs = await loadUserOrganizations(userId, isGlobalAdmin);

      setCurrentUser(profile);
      setIsSysAdmin(isGlobalAdmin);
      setUserOrganizations(orgs);

      let targetOrgId = selectedCompanyId;
      if (!targetOrgId || !orgs.some((o) => o.id === targetOrgId)) {
        targetOrgId = orgs.length > 0 ? orgs[0].id : '';
      }
      setSelectedCompanyId(targetOrgId);

      if (targetOrgId) {
        const role = await getUserRoleInOrganization(userId, targetOrgId, isGlobalAdmin);
        setCurrentUserRole(role);
      } else if (isGlobalAdmin) {
        setCurrentUserRole('system_admin');
      } else {
        setCurrentUserRole('finance');
      }
    } catch (err) {
      console.error('Erro ao sincronizar contexto do usuário:', err);
    }
  };

  // Supabase Auth & Session Verification Lifecycle
  useEffect(() => {
    let isMounted = true;

    const initAuth = async () => {
      // Prioridade Absoluta: se for rota pública de confirmação ou OTP, NÃO abre dashboard
      if (
  currentRoute === '/__dev/preview' ||
  currentRoute === '/auth/verify-email' ||
  currentRoute === '/auth/confirmed' ||
  isEmailConfirmedScreen
  ) {
        if (isMounted) {
          setIsAuthLoading(false);
        }
        return;
      }

      try {
        // Sem limite de tempo, uma falha de rede deixava a tela de carregamento parada por ~30s
        // enquanto o Supabase repetia a renovação do login.
        const { data: { session }, error } = await withTimeout(
          supabase.auth.getSession(),
          AUTH_TIMEOUT_MS,
          'getSession'
        );
        if (error) {
          console.warn('Sessão Supabase não encontrada ou expirada:', error);
        }
        if (session?.user) {
          if (isMounted) {
            await withTimeout(
              syncUserContext(session.user.id, session.user.email, session.user.user_metadata),
              DATA_TIMEOUT_MS,
              'syncUserContext'
            );
          }
        } else {
          if (isMounted) {
            setCurrentUser(null);
            setIsSysAdmin(false);
            setUserOrganizations([]);
            setSelectedCompanyId('');
          }
        }
      } catch (err) {
        console.error('Erro ao verificar sessão Supabase:', err);
        if (isMounted && (err instanceof TimeoutError || isNetworkError(err))) {
          setConnectionError(
            'Não foi possível conectar ao servidor do NOX4. Verifique sua internet ou tente novamente em alguns minutos.'
          );
        }
      } finally {
        if (isMounted) {
          setIsAuthLoading(false);
        }
      }
    };

    initAuth();

    // Listen to real-time auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        // Se estiver na rota de confirmação ou OTP, encerra qualquer sessão residual e não carrega usuário
          if (
  currentRoute === '/__dev/preview' ||
  currentRoute === '/auth/verify-email' ||
  currentRoute === '/auth/confirmed' ||
  isEmailConfirmedScreen
  ) {
          if (isMounted) {
            setIsAuthLoading(false);
          }
          return;
        }

        if (session?.user) {
          if (isMounted) {
            // Recomendação do Supabase: não aguardar outras chamadas dentro deste callback
            // (pode travar a sessão). A sincronização roda logo em seguida, fora dele.
            const { id, email, user_metadata } = session.user;
            // Perfil alterado: recarrega mesmo sendo o mesmo usuário
            const force = event === 'USER_UPDATED';
            if (event === 'TOKEN_REFRESHED' && syncStateRef.current.userId === id) return;
            setTimeout(() => {
              syncUserContext(id, email, user_metadata, force)
                .finally(() => {
                  if (isMounted) {
                    setConnectionError(null);
                    setIsAuthLoading(false);
                  }
                });
            }, 0);
          }
        } else {
          syncStateRef.current = { userId: null, inFlight: null };
          if (isMounted) {
            setCurrentUser(null);
            setIsSysAdmin(false);
            setUserOrganizations([]);
            setSelectedCompanyId('');
            setIsAuthLoading(false);
          }
        }
      }
    );

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [currentRoute, isEmailConfirmedScreen]);

  // Update role when active company changes
  useEffect(() => {
    if (currentUser?.id && selectedCompanyId) {
      getUserRoleInOrganization(currentUser.id, selectedCompanyId, isSysAdmin).then((role) => {
        setCurrentUserRole(role);
      });
    }
  }, [currentUser?.id, selectedCompanyId, isSysAdmin]);

  // Sincronização de leitura do Supabase para clients, products e partners com proteção contra race conditions
  const latestLoadRequestIdRef = useRef<number>(0);
  const selectedCompanyIdRef = useRef<string>(selectedCompanyId);

  useEffect(() => {
    selectedCompanyIdRef.current = selectedCompanyId;
  }, [selectedCompanyId]);

  const loadCompanyManagementData = async (companyId: string) => {
    if (!companyId) return;

    const requestId = ++latestLoadRequestIdRef.current;

    try {
      const [clientsResult, productsResult, partnersResult] = await Promise.all([
        supabase.from('clients').select('*').eq('company_id', companyId),
        supabase.from('products').select('*').eq('company_id', companyId),
        supabase.from('partners').select('*').eq('company_id', companyId),
      ]);

      if (clientsResult.error) {
        console.error('Erro ao carregar clients do Supabase:', clientsResult.error);
      }
      if (productsResult.error) {
        console.error('Erro ao carregar products do Supabase:', productsResult.error);
      }
      if (partnersResult.error) {
        console.error('Erro ao carregar partners do Supabase:', partnersResult.error);
      }

      // Evita race condition se a empresa selecionada mudou ou se outra consulta mais recente já foi iniciada
      if (
        requestId !== latestLoadRequestIdRef.current ||
        selectedCompanyIdRef.current !== companyId
      ) {
        return;
      }

      // Plano de contas, centros, despesas, orçamento e contas bancárias
      setIsFinancialDataLoading(true);
      let fin = await loadCompanyFinancialData(companyId);
      if (fin.data && requestId === latestLoadRequestIdRef.current && selectedCompanyIdRef.current === companyId) {
        const mig = await migrateLegacyLocalData(companyId, fin.data);
        if (mig.migrated > 0) {
          setDataNotice(
            `${mig.migrated} lançamento(s) que estavam salvos só neste navegador foram enviados para o banco de dados da empresa.`
          );
          fin = await loadCompanyFinancialData(companyId);
        }
      }
      setIsFinancialDataLoading(false);
      if (fin.error) {
        setDataNotice('Não foi possível carregar todos os dados financeiros. Atualize a página; se continuar, verifique sua conexão.');
      }

      if (
        requestId !== latestLoadRequestIdRef.current ||
        selectedCompanyIdRef.current !== companyId
      ) {
        return;
      }

      const others = <T extends { company_id: string }>(arr: T[]) => arr.filter((item) => item.company_id !== companyId);

      setDb((prev) => ({
        ...prev,
        ...(fin.data
          ? {
              revenueCategories: [...others(prev.revenueCategories), ...fin.data.revenueCategories],
              expenseCategories: [...others(prev.expenseCategories), ...fin.data.expenseCategories],
              costCenters: [...others(prev.costCenters), ...fin.data.costCenters],
              expenses: [...others(prev.expenses), ...fin.data.expenses],
              budgets: [...others(prev.budgets), ...fin.data.budgets],
              bankAccounts: [...others(prev.bankAccounts), ...fin.data.bankAccounts],
            }
          : {}),
        clients: clientsResult.error
          ? prev.clients
          : [
              ...prev.clients.filter((item) => item.company_id !== companyId),
              ...((clientsResult.data as Client[]) || []),
            ],
        products: productsResult.error
          ? prev.products
          : [
              ...prev.products.filter((item) => item.company_id !== companyId),
              ...((productsResult.data as Product[]) || []),
            ],
        partners: partnersResult.error
          ? prev.partners
          : [
              ...prev.partners.filter((item) => item.company_id !== companyId),
              ...((partnersResult.data as Partner[]) || []),
            ],
      }));
    } catch (err) {
      console.error('Erro inesperado ao carregar dados da empresa:', err);
    }
  };

  useEffect(() => {
    if (!currentUser || !selectedCompanyId) return;

    loadCompanyManagementData(selectedCompanyId);

    return () => {
      // Invalida consultas em andamento para a empresa anterior
      latestLoadRequestIdRef.current++;
    };
  }, [selectedCompanyId, currentUser]);

  const loadCompanyRevenues = async (companyId: string) => {
    if (!companyId) return;

    try {
      // Paginado: o Supabase devolve no máximo 1.000 linhas por consulta.
      const { data, error } = await fetchAllRows<Revenue>((from, to) =>
        supabase.from('revenues').select('*').eq('company_id', companyId).order('id').range(from, to)
      );

      if (error) {
        console.error('Erro ao carregar receitas do Supabase:', error);
        return;
      }

      // Evita aplicar estado desatualizado caso o usuário já tenha trocado de empresa
      if (selectedCompanyIdRef.current !== companyId) {
        return;
      }

      setDb((prev) => ({
        ...prev,
        revenues: [
          ...prev.revenues.filter((r) => r.company_id !== companyId),
          ...((data as Revenue[]) || []),
        ],
      }));
    } catch (err) {
      console.error('Erro inesperado ao carregar receitas da empresa:', err);
    }
  };

  useEffect(() => {
    if (!currentUser || !selectedCompanyId) return;

    loadCompanyRevenues(selectedCompanyId);
  }, [selectedCompanyId, currentUser]);

  // Supabase Auth Handlers
  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.error('Erro ao encerrar sessão Supabase:', e);
    } finally {
      setCurrentUser(null);
      setIsSysAdmin(false);
      setUserOrganizations([]);
      setSelectedCompanyId('');
      setCurrentRoute('/login');
      if (typeof window !== 'undefined' && window.history?.pushState) {
        window.history.pushState(null, '', '/login');
      }
    }
  };

  const handleOrganizationCreated = async (newOrgId?: string, companyName?: string) => {
    if (!currentUser) return;
    setIsAuthLoading(true);
    try {
      let orgs = await loadUserOrganizations(currentUser.id, isSysAdmin);

      if (orgs.length === 0 && (newOrgId || companyName)) {
        const fallbackOrg: Company = {
          id: newOrgId || crypto.randomUUID(),
          name: companyName?.trim() || 'Minha Empresa',
          document: '',
          segment: 'Serviços / Consultoria',
          created_at: new Date().toISOString(),
        };
        orgs = [fallbackOrg];
      }

      setUserOrganizations(orgs);

      const targetOrgId = (newOrgId && orgs.some((o) => o.id === newOrgId))
        ? newOrgId
        : orgs.length > 0
        ? orgs[0].id
        : '';

      if (targetOrgId) {
        setSelectedCompanyId(targetOrgId);
        setCurrentUserRole('owner');

        const createdCompanyObj = orgs.find((o) => o.id === targetOrgId);
        if (createdCompanyObj) {
          setDb((prev) => ({
            ...prev,
            companies: [
              ...prev.companies.filter((c) => c.id !== createdCompanyObj.id),
              createdCompanyObj,
            ],
            currentCompanyId: createdCompanyObj.id,
          }));
        }
      }
      setIsCreateOrgModalOpen(false);
    } catch (e) {
      console.error('Erro ao sincronizar organizações após criação:', e);
    } finally {
      setIsAuthLoading(false);
    }
  };

  // Interactive DRE Filter States
  const [cashFlowViewMode, setCashFlowViewMode] = useState<'daily' | 'weekly' | 'monthly'>('monthly');

  // Transaction Modal State
  const [isNewTransactionModalOpen, setIsNewTransactionModalOpen] = useState<boolean>(false);
  const [newTransactionInitialType, setNewTransactionInitialType] = useState<'revenue' | 'expense'>('revenue');
  const [newTransactionDefaultStatus, setNewTransactionDefaultStatus] = useState<TransactionStatus | undefined>(undefined);
  const [newTransactionClientId, setNewTransactionClientId] = useState<string | undefined>(undefined);
  
  // Edit Transaction State
  const [editingRevenue, setEditingRevenue] = useState<Revenue | null>(null);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);

  const handleOpenNewTransactionModal = (type: 'revenue' | 'expense' = 'revenue', status?: TransactionStatus, clientId?: string) => {
    setNewTransactionInitialType(type);
    setNewTransactionDefaultStatus(status);
    setNewTransactionClientId(clientId);
    setIsNewTransactionModalOpen(true);
  };

  // Limpa do navegador a cópia antiga dos dados quando todas as empresas já foram migradas
  useEffect(() => {
    if (userOrganizations.length > 0) {
      clearLegacyLocalDataIfFullyMigrated(userOrganizations.map((o) => o.id));
    }
  }, [userOrganizations, db.expenses.length]);

  // Scoped Data by Company (Multi-Tenant Isolation)
  // Etapa 2: atraso de pagamento (aviso e bloqueio após 7 dias) e renovação do anual 12x.
  // System Admin nunca é bloqueado; empresas de teste também não (regra no banco).
  const accessGateEnabled = Boolean(currentUser && selectedCompanyId && !isSysAdmin);
  const { status: accessStatus, refresh: refreshAccessStatus } = useAccessStatus(selectedCompanyId, accessGateEnabled);
  const [isRenewalOpen, setIsRenewalOpen] = useState(false);
  const canRenewPlan = currentUserRole === 'owner';

  const currentCompany: Company = useMemo(() => {
    return (
      userOrganizations.find((c) => c.id === selectedCompanyId) ||
      db.companies.find((c) => c.id === selectedCompanyId) ||
      userOrganizations[0] ||
      db.companies[0] || {
        id: selectedCompanyId || 'comp_default',
        name: 'Minha Empresa',
        document: '',
        segment: 'Serviços',
        created_at: new Date().toISOString(),
      }
    );
  }, [userOrganizations, db.companies, selectedCompanyId]);

  const companyRevenues = useMemo(
    () => db.revenues.filter((r) => r.company_id === selectedCompanyId),
    [db.revenues, selectedCompanyId]
  );

  const companyExpenses = useMemo(
    () => db.expenses.filter((e) => e.company_id === selectedCompanyId),
    [db.expenses, selectedCompanyId]
  );

  const companyClients = useMemo(
    () => db.clients.filter((c) => c.company_id === selectedCompanyId),
    [db.clients, selectedCompanyId]
  );

  const companyCostCenters = useMemo(
    () => db.costCenters.filter((cc) => cc.company_id === selectedCompanyId),
    [db.costCenters, selectedCompanyId]
  );

  const companyProducts = useMemo(
    () => db.products.filter((p) => p.company_id === selectedCompanyId),
    [db.products, selectedCompanyId]
  );

  const companyPartners = useMemo(
    () => db.partners.filter((p) => p.company_id === selectedCompanyId),
    [db.partners, selectedCompanyId]
  );

  const companyReceivables = useMemo(
    () => db.accountsReceivable.filter((r) => r.company_id === selectedCompanyId),
    [db.accountsReceivable, selectedCompanyId]
  );

  const companyPayables = useMemo(
    () => db.accountsPayable.filter((p) => p.company_id === selectedCompanyId),
    [db.accountsPayable, selectedCompanyId]
  );

  const companyPartnerTransactions = useMemo(
    () => db.partnerTransactions.filter((pt) => pt.company_id === selectedCompanyId),
    [db.partnerTransactions, selectedCompanyId]
  );

  const companyRevenueCategories = useMemo(
    () => db.revenueCategories.filter((c) => c.company_id === selectedCompanyId),
    [db.revenueCategories, selectedCompanyId]
  );

  const companyExpenseCategories = useMemo(
    () => db.expenseCategories.filter((c) => c.company_id === selectedCompanyId),
    [db.expenseCategories, selectedCompanyId]
  );

  const companyBankAccounts = useMemo(
    () => db.bankAccounts.filter((b) => b.company_id === selectedCompanyId),
    [db.bankAccounts, selectedCompanyId]
  );

  const companyBudgets = useMemo(
    () => db.budgets.filter((b) => b.company_id === selectedCompanyId),
    [db.budgets, selectedCompanyId]
  );

  // Categories list unified
  const allCategories: Category[] = useMemo(() => {
    const revCats: Category[] = companyRevenueCategories.map((rc) => ({
      id: rc.id,
      company_id: rc.company_id,
      name: rc.name,
      type: 'REVENUE',
      code: 'REC',
      group: 'revenue',
      active: rc.active,
      rev_type: rc.type,
    } as Category));
    const expCats: Category[] = companyExpenseCategories.map((ec) => ({
      id: ec.id,
      company_id: ec.company_id,
      name: ec.name,
      type: ec.group.toUpperCase(),
      code: 'EXP',
      group: ec.group,
      active: ec.active,
      cost_type: ec.type,
    }));
    return [...revCats, ...expCats];
  }, [companyRevenueCategories, companyExpenseCategories]);

  // Deterministic Financial Calculations (Source of Truth)
  const currentDRE = useMemo(() => {
    return calculateDRE(
      companyRevenues,
      companyExpenses,
      companyRevenueCategories,
      companyExpenseCategories,
      selectedMonth,
      undefined,
      companyBudgets
    );
  }, [
    companyRevenues,
    companyExpenses,
    companyRevenueCategories,
    companyExpenseCategories,
    selectedMonth,
    companyBudgets,
  ]);

  // Previous Month DRE for comparison
  const previousMonthStr = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const prevDate = new Date(year, month - 2, 1);
    return `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  }, [selectedMonth]);

  const previousDRE = useMemo(() => {
    return calculateDRE(
      companyRevenues,
      companyExpenses,
      companyRevenueCategories,
      companyExpenseCategories,
      previousMonthStr,
      undefined,
      companyBudgets
    );
  }, [
    companyRevenues,
    companyExpenses,
    companyRevenueCategories,
    companyExpenseCategories,
    previousMonthStr,
    companyBudgets,
  ]);

  // Cash Flow Periods (Daily / Weekly / Monthly)
  const cashFlowPeriods = useMemo(() => {
    return calculateCashFlow(
      companyRevenues,
      companyExpenses,
      companyPartnerTransactions,
      companyBankAccounts,
      cashFlowViewMode,
      selectedMonth
    );
  }, [
    companyRevenues,
    companyExpenses,
    companyPartnerTransactions,
    companyBankAccounts,
    cashFlowViewMode,
    selectedMonth,
  ]);

  // KPI Indicators
  const indicators = useMemo(() => {
    return calculateIndicators(
      currentDRE,
      previousDRE,
      companyClients,
      companyRevenues,
      companyExpenses,
      companyReceivables,
      companyPayables,
      companyBankAccounts,
      companyExpenseCategories,
      getTodayISO()
    );
  }, [
    currentDRE,
    previousDRE,
    companyClients,
    companyRevenues,
    companyExpenses,
    companyReceivables,
    companyPayables,
    companyBankAccounts,
    companyExpenseCategories,
  ]);

  // Saldo em caixa hoje (mesma regra do card do Dashboard)
  const currentCashBalance = indicators.cash_balance;

  // Client Profitability Matrix
  const clientsProfitability = useMemo(() => {
    return calculateClientProfitability(companyClients, companyRevenues, companyExpenses, selectedMonth);
  }, [companyClients, companyRevenues, companyExpenses, selectedMonth]);

  // Proactive Alerts & Diagnostics
  const proactiveAlerts = useMemo(() => {
    return generateProactiveAlerts(currentDRE, previousDRE, indicators, clientsProfitability);
  }, [currentDRE, previousDRE, indicators, clientsProfitability]);

  // Tab Titles map
  const tabTitles: Record<NavTab, string> = {
    // Títulos curtos, iguais ao menu lateral, para não serem cortados no topo
    dashboard: 'Visão geral',
    assistant: 'Assistente',
    revenues: 'Receitas',
    expenses: 'Despesas',
    expense_breakdown: 'Gastos por categoria',
    receivables: 'A receber',
    payables: 'A pagar',
    cashflow: 'Fluxo de caixa',
    dre: 'DRE',
    clients: 'Clientes',
    products: 'Produtos e serviços',
    cost_centers: 'Centros de resultado',
    budget: 'Orçamento',
    partners: 'Sócios',
    team: 'Equipe',
    settings: 'Configurações',
    billing: 'Plano e cobrança',
    admin_panel: 'System Admin',
  };

  // Busca global (⌘K / Ctrl+K)
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // State Action Handlers
  const handleAddRevenue = async (
    newRev: Omit<Revenue, 'id' | 'created_at'>
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para criar receita.');
      alert('Nenhuma empresa selecionada para criar receita.');
      return false;
    }

    const categoryId = newRev.category_id?.trim();
    if (!categoryId) {
      console.error('A categoria da receita é obrigatória.');
      alert('A categoria da receita é obrigatória.');
      return false;
    }

    const normStatus = normalizeTransactionStatus(newRev.status);
    const payload = {
      ...newRev,
      company_id: selectedCompanyId,
      category_id: categoryId,
      client_id: newRev.client_id || null,
      product_id: newRev.product_id || null,
      cost_center_id: newRev.cost_center_id || null,
      received_date: newRev.received_date || null,
      payment_date: newRev.payment_date || null,
      status: normStatus,
    };

    const { data, error } = await supabase
      .from('revenues')
      .insert(payload)
      .select()
      .single();

    if (error) {
      console.error('Erro detalhado ao inserir receita no Supabase:', error);
      alert(`Erro ao salvar receita: ${error.message}`);
      return false;
    }

    const savedRev = data as Revenue;

    setDb((prev) => ({ ...prev, revenues: [savedRev, ...prev.revenues] }));
    return true;
  };

  const handleAddExpense = async (newExp: Omit<Expense, 'id' | 'created_at'>): Promise<boolean> => {
    if (!selectedCompanyId) {
      alert('Nenhuma empresa selecionada para criar despesa.');
      return false;
    }
    const res = await insertExpense({ ...newExp, company_id: selectedCompanyId }, selectedCompanyId);
    if (res.error || !res.data) {
      console.error('Erro ao salvar despesa no Supabase:', res.error);
      alert(`Erro ao salvar despesa: ${res.error}`);
      return false;
    }
    setDb((prev) => ({ ...prev, expenses: [res.data as Expense, ...prev.expenses] }));
    return true;
  };

  const handleMarkAsReceived = async (revenueId: string) => {
    const rev = db.revenues.find((r) => r.id === revenueId);
    if (!rev) return;
    const today = getTodayISO();
    await handleUpdateRevenue({
      ...rev,
      status: 'received',
      received_date: rev.received_date || today,
      payment_date: rev.payment_date || today,
    });
  };

  const handleMarkAsPaid = async (expenseId: string) => {
    const exp = db.expenses.find((e) => e.id === expenseId);
    if (!exp) return;
    const today = getTodayISO();
    await handleUpdateExpense({
      ...exp,
      status: 'paid',
      paid_date: exp.paid_date || today,
      payment_date: exp.payment_date || today,
    });
  };

  const handleUpdateRevenue = async (
    updatedRev: Revenue
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para atualizar receita.');
      alert('Nenhuma empresa selecionada para atualizar receita.');
      return false;
    }

    const categoryId = updatedRev.category_id?.trim();
    if (!categoryId) {
      console.error('A categoria da receita é obrigatória.');
      alert('A categoria da receita é obrigatória.');
      return false;
    }

    const { id, created_at, ...updateData } = updatedRev;

    const payload = {
      ...updateData,
      company_id: selectedCompanyId,
      category_id: categoryId,
      client_id: updatedRev.client_id || null,
      product_id: updatedRev.product_id || null,
      cost_center_id: updatedRev.cost_center_id || null,
      received_date: updatedRev.received_date || null,
      payment_date: updatedRev.payment_date || null,
    };

    const { data, error } = await supabase
      .from('revenues')
      .update(payload)
      .eq('id', updatedRev.id)
      .eq('company_id', selectedCompanyId)
      .select()
      .single();

    if (error) {
      console.error('Erro detalhado ao atualizar receita no Supabase:', error);
      alert(`Erro ao atualizar receita: ${error.message}`);
      return false;
    }

    const savedRev = (data as Revenue) || updatedRev;

    setDb((prev) => ({
      ...prev,
      revenues: prev.revenues.map((r) => (r.id === savedRev.id ? savedRev : r)),
    }));
    return true;
  };

  const handleUpdateExpense = async (updatedExp: Expense): Promise<boolean> => {
    if (!selectedCompanyId) return false;
    const res = await updateExpenseInDb(updatedExp, selectedCompanyId);
    if (res.error || !res.data) {
      console.error('Erro ao atualizar despesa no Supabase:', res.error);
      alert(`Erro ao atualizar despesa: ${res.error}`);
      return false;
    }
    setDb((prev) => ({
      ...prev,
      expenses: prev.expenses.map((e) => (e.id === updatedExp.id ? (res.data as Expense) : e)),
    }));
    return true;
  };

  const handleDeleteRevenue = async (
    id: string
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para excluir receita.');
      alert('Nenhuma empresa selecionada para excluir receita.');
      return false;
    }

    const { error } = await supabase
      .from('revenues')
      .delete()
      .eq('id', id)
      .eq('company_id', selectedCompanyId);

    if (error) {
      console.error('Erro detalhado ao excluir receita no Supabase:', error);
      alert(`Erro ao excluir receita: ${error.message}`);
      return false;
    }

    setDb((prev) => ({
      ...prev,
      revenues: prev.revenues.filter((r) => r.id !== id),
    }));
    return true;
  };

  const handleDeleteExpense = async (id: string): Promise<boolean> => {
    if (!selectedCompanyId) return false;
    const res = await deleteExpenseInDb(id, selectedCompanyId);
    if (res.error) {
      alert(`Erro ao excluir despesa: ${res.error}`);
      return false;
    }
    setDb((prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== id) }));
    return true;
  };

  // ---------------------------------------------------------------------------
  // Assistente de Lançamentos: gravação com confirmação do usuário
  // ---------------------------------------------------------------------------
  // O assistente usa nomes padronizados de forma de pagamento; o sistema grava estes:
  const handlePersistExpenseFromAssistant = async (
    newExp: Omit<Expense, 'id' | 'created_at'>
  ): Promise<Expense | null> => {
    if (!selectedCompanyId) throw new Error('Nenhuma empresa selecionada.');
    const res = await insertExpense(
      {
        ...newExp,
        company_id: selectedCompanyId,
        payment_method: toSystemPaymentMethod(newExp.payment_method),
        criado_por: newExp.criado_por || currentUser?.id || null,
      },
      selectedCompanyId
    );
    if (res.error || !res.data) throw new Error(res.error || 'Erro ao salvar despesa.');
    const saved = res.data as Expense;
    setDb((prev) => ({ ...prev, expenses: [saved, ...prev.expenses] }));
    return saved;
  };

  const handlePersistRevenueFromAssistant = async (
    newRev: Omit<Revenue, 'id' | 'created_at'>
  ): Promise<Revenue | null> => {
    if (!selectedCompanyId) throw new Error('Nenhuma empresa selecionada.');
    const categoryId = newRev.category_id?.trim();
    if (!categoryId) throw new Error('A categoria da receita é obrigatória.');
    const payload = {
      ...newRev,
      company_id: selectedCompanyId,
      category_id: categoryId,
      client_id: newRev.client_id || null,
      product_id: newRev.product_id || null,
      cost_center_id: newRev.cost_center_id || null,
      received_date: newRev.received_date || null,
      payment_date: newRev.payment_date || null,
      payment_method: toSystemPaymentMethod(newRev.payment_method) || null,
      status: normalizeTransactionStatus(newRev.status),
      criado_por: newRev.criado_por || currentUser?.id || null,
    };
    const { data, error } = await supabase.from('revenues').insert(payload).select().single();
    if (error) throw new Error(`Erro ao salvar receita: ${error.message}`);
    const saved = data as Revenue;
    setDb((prev) => ({ ...prev, revenues: [saved, ...prev.revenues] }));
    return saved;
  };

  const handleUndoAssistantTransaction = async (
    id: string,
    kind: 'expense' | 'revenue'
  ): Promise<boolean> => {
    const ok = kind === 'expense' ? await handleDeleteExpense(id) : await handleDeleteRevenue(id);
    return ok !== false;
  };

  const handleAssistantBankAccountCreated = (account: BankAccount) => {
    setDb((prev) => ({
      ...prev,
      bankAccounts: [...prev.bankAccounts.filter((b) => b.id !== account.id), account],
    }));
  };

  const handleAssistantNavigate = (
    tab: 'expenses' | 'revenues' | 'settings',
    options?: { competenceDate?: string; settingsSubTab?: 'assistant_rules' | 'categories' }
  ) => {
    if (options?.competenceDate && /^\d{4}-\d{2}/.test(options.competenceDate)) {
      setSelectedMonth(options.competenceDate.slice(0, 7));
    }
    if (tab === 'settings') {
      setSettingsInitialSubTab(options?.settingsSubTab);
    }
    setCurrentTab(tab);
  };

  const handleStatementBatchCommitted = (result: {
    insertedExpenses: Expense[];
    insertedRevenues: Revenue[];
    settledExpenseIds: string[];
    settledRevenueIds: string[];
    bankAccountId: string;
    totalOutflows: number;
    totalInflows: number;
  }) => {
    const today = getTodayISO();
    setDb((prev) => ({
      ...prev,
      expenses: [
        ...result.insertedExpenses,
        ...prev.expenses.map((e) =>
          result.settledExpenseIds.includes(e.id)
            ? { ...e, status: 'paid' as TransactionStatus, paid_date: e.paid_date || today }
            : e
        ),
      ],
      revenues: [
        ...result.insertedRevenues,
        ...prev.revenues.map((r) =>
          result.settledRevenueIds.includes(r.id)
            ? { ...r, status: 'received' as TransactionStatus, received_date: r.received_date || today }
            : r
        ),
      ],
    }));
  };

  const handleAddClient = async (
  clientData: Omit<Client, 'id' | 'created_at'>
) => {
  const { data, error } = await supabase
    .from('clients')
    .insert({
  ...clientData,
  status: 'active',
  company_id: selectedCompanyId,
})
    .select()
    .single();

  if (error) {
    console.error('Erro ao criar cliente:', error);
    alert(error.message);
    return;
  }

  setDb((prev) => ({
    ...prev,
    clients: [...prev.clients, data],
  }));
};

  const handleImportClients = async (list: Array<Omit<Client, 'id' | 'created_at' | 'company_id'>>): Promise<number> => {
    if (!selectedCompanyId) throw new Error('Selecione uma empresa antes de importar.');
    const res = await insertClientsInDb(list, selectedCompanyId);
    if (res.inserted.length) {
      setDb((prev) => ({ ...prev, clients: [...prev.clients, ...res.inserted] }));
    }
    if (res.error) {
      throw new Error(
        res.inserted.length
          ? `${res.inserted.length} cliente(s) foram gravados, mas o restante falhou: ${res.error}. Importe a planilha de novo: os já gravados serão pulados.`
          : `Nenhum cliente foi gravado: ${res.error}`
      );
    }
    return res.inserted.length;
  };

  const handleUpdateClient = async (updatedClient: Client) => {
    if (!selectedCompanyId) return;
    const res = await updateClientInDb(updatedClient, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao atualizar cliente: ${res.error}`);
      return;
    }
    setDb((prev) => ({
      ...prev,
      clients: prev.clients.map((c) => (c.id === updatedClient.id ? (res.data as Client) : c)),
    }));
  };

  const handleDeleteClient = async (id: string) => {
    if (!selectedCompanyId) return;
    const res = await deleteClientInDb(id, selectedCompanyId);
    if (res.error) {
      alert(
        res.error.toLowerCase().includes('foreign key')
          ? 'Este cliente tem receitas vinculadas. Altere o status para "Cancelado" em vez de excluir.'
          : `Erro ao excluir cliente: ${res.error}`
      );
      return;
    }
    setDb((prev) => ({ ...prev, clients: prev.clients.filter((c) => c.id !== id) }));
  };

  const handleAddProduct = async (
    prodData: Omit<Product, 'id' | 'created_at'>
  ) => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para criar produto.');
      alert('Nenhuma empresa selecionada para criar produto.');
      return;
    }

    const { data, error } = await supabase
      .from('products')
      .insert({
        ...prodData,
        company_id: selectedCompanyId,
      })
      .select()
      .single();

    if (error) {
      console.error('Erro ao criar produto:', error);
      alert(error.message);
      return;
    }

    setDb((prev) => ({
      ...prev,
      products: [...prev.products, data],
    }));
  };

  const handleUpdateProduct = async (prod: Product) => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para atualizar produto.');
      alert('Nenhuma empresa selecionada para atualizar produto.');
      return;
    }

    const { id, created_at, ...updateData } = prod;

    const { data, error } = await supabase
      .from('products')
      .update({
        ...updateData,
        company_id: selectedCompanyId,
      })
      .eq('id', prod.id)
      .eq('company_id', selectedCompanyId)
      .select()
      .single();

    if (error) {
      console.error('Erro ao atualizar produto:', error);
      alert(error.message);
      return;
    }

    setDb((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.id === data.id ? data : p)),
    }));
  };

  const handleDeleteProduct = async (id: string) => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para excluir produto.');
      alert('Nenhuma empresa selecionada para excluir produto.');
      return;
    }

    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', id)
      .eq('company_id', selectedCompanyId);

    if (error) {
      console.error('Erro ao excluir produto:', error);
      alert(error.message);
      return;
    }

    setDb((prev) => ({
      ...prev,
      products: prev.products.filter((p) => p.id !== id),
    }));
  };

  const handleAddCostCenter = async (ccData: Omit<CostCenter, 'id'>) => {
    if (!selectedCompanyId) return;
    const res = await insertCostCenter(ccData, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao criar centro de resultado: ${res.error}`);
      return;
    }
    setDb((prev) => ({ ...prev, costCenters: [...prev.costCenters, res.data as CostCenter] }));
  };

  const handleUpdateCostCenter = async (cc: CostCenter) => {
    if (!selectedCompanyId) return;
    const res = await updateCostCenterInDb(cc, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao atualizar centro de resultado: ${res.error}`);
      return;
    }
    setDb((prev) => ({
      ...prev,
      costCenters: prev.costCenters.map((c) => (c.id === cc.id ? (res.data as CostCenter) : c)),
    }));
  };

  const handleDeleteCostCenter = async (id: string) => {
    if (!selectedCompanyId) return;
    const inUse =
      db.revenues.some((r) => r.cost_center_id === id) || db.expenses.some((e) => e.cost_center_id === id);
    if (inUse) {
      alert('Este centro de resultado tem lançamentos vinculados. Desative-o em vez de excluir.');
      return;
    }
    const res = await deleteCostCenterInDb(id, selectedCompanyId);
    if (res.error) {
      alert(`Erro ao excluir centro de resultado: ${res.error}`);
      return;
    }
    setDb((prev) => ({ ...prev, costCenters: prev.costCenters.filter((c) => c.id !== id) }));
  };

  const handleAddPartner = async (
    partnerData: Omit<Partner, 'id' | 'company_id' | 'created_at'>
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para adicionar sócio.');
      alert('Nenhuma empresa selecionada para adicionar sócio.');
      return false;
    }

    const { data, error } = await supabase
      .from('partners')
      .insert({
        company_id: selectedCompanyId,
        name: partnerData.name,
        equity_percentage: partnerData.equity_percentage,
        prolabore_amount: partnerData.prolabore_amount,
        role: partnerData.role,
        document: partnerData.document,
      })
      .select()
      .single();

    if (error) {
      console.error('Erro ao adicionar sócio:', error);
      alert(error.message);
      return false;
    }

    setDb((prev) => ({
      ...prev,
      partners: [...prev.partners, data],
    }));
    return true;
  };

  const handleUpdatePartner = async (
    updatedPartner: Partner
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para atualizar sócio.');
      alert('Nenhuma empresa selecionada para atualizar sócio.');
      return false;
    }

    const { data, error } = await supabase
      .from('partners')
      .update({
        name: updatedPartner.name,
        equity_percentage: updatedPartner.equity_percentage,
        prolabore_amount: updatedPartner.prolabore_amount,
        role: updatedPartner.role,
        document: updatedPartner.document,
      })
      .eq('id', updatedPartner.id)
      .eq('company_id', selectedCompanyId)
      .select()
      .single();

    if (error) {
      console.error('Erro ao atualizar sócio:', error);
      alert(error.message);
      return false;
    }

    setDb((prev) => ({
      ...prev,
      partners: prev.partners.map((p) => (p.id === data.id ? data : p)),
    }));
    return true;
  };

  const handleDeletePartner = async (
    partnerId: string
  ): Promise<boolean | void> => {
    if (!selectedCompanyId) {
      console.error('Nenhuma empresa selecionada para excluir sócio.');
      alert('Nenhuma empresa selecionada para excluir sócio.');
      return false;
    }

    const { error } = await supabase
      .from('partners')
      .delete()
      .eq('id', partnerId)
      .eq('company_id', selectedCompanyId);

    if (error) {
      console.error('Erro ao excluir sócio:', error);
      alert(error.message);
      return false;
    }

    setDb((prev) => ({
      ...prev,
      partners: prev.partners.filter((p) => p.id !== partnerId),
    }));
    return true;
  };

  const isRevenueCategoryData = (cat: { group?: string; type?: string }) =>
    cat.group === 'revenue' || cat.type === 'REVENUE';

  const handleAddCategory = async (catData: Omit<Category, 'id'>) => {
    const companyId = selectedCompanyId;
    if (!companyId) return;
    if (isRevenueCategoryData(catData)) {
      const res = await insertRevenueCategory({ name: catData.name, type: 'services', active: catData.active }, companyId);
      if (res.error || !res.data) return alert(`Erro ao criar conta: ${res.error}`);
      setDb((prev) => ({ ...prev, revenueCategories: [...prev.revenueCategories, res.data as RevenueCategory] }));
      return;
    }
    const res = await insertExpenseCategory(
      {
        name: catData.name,
        group: (catData.group as ExpenseGroup) || 'operational',
        type: (catData as any).cost_type || 'fixed',
        active: catData.active,
      },
      companyId
    );
    if (res.error || !res.data) return alert(`Erro ao criar conta: ${res.error}`);
    setDb((prev) => ({ ...prev, expenseCategories: [...prev.expenseCategories, res.data as ExpenseCategory] }));
  };

  const handleUpdateCategory = async (updatedCat: Category) => {
    const companyId = selectedCompanyId;
    if (!companyId) return;
    const wasRevenue = db.revenueCategories.some((c) => c.id === updatedCat.id);
    if (wasRevenue !== isRevenueCategoryData(updatedCat)) {
      alert('Não é possível transformar uma conta de receita em despesa (ou o contrário). Crie uma nova conta.');
      return;
    }
    if (wasRevenue) {
      const current = db.revenueCategories.find((c) => c.id === updatedCat.id)!;
      const next: RevenueCategory = { ...current, name: updatedCat.name, active: updatedCat.active ?? true };
      const res = await updateRevenueCategory(next, companyId);
      if (res.error) return alert(`Erro ao atualizar conta: ${res.error}`);
      setDb((prev) => ({
        ...prev,
        revenueCategories: prev.revenueCategories.map((c) => (c.id === next.id ? next : c)),
      }));
      return;
    }
    const current = db.expenseCategories.find((c) => c.id === updatedCat.id);
    if (!current) return;
    const next: ExpenseCategory = {
      ...current,
      name: updatedCat.name,
      group: ((updatedCat.group as ExpenseGroup) || current.group) as ExpenseGroup,
      active: updatedCat.active ?? true,
    };
    const res = await updateExpenseCategory(next, companyId);
    if (res.error) return alert(`Erro ao atualizar conta: ${res.error}`);
    setDb((prev) => ({
      ...prev,
      expenseCategories: prev.expenseCategories.map((c) => (c.id === next.id ? next : c)),
    }));
  };

  const handleDeleteCategory = async (catId: string) => {
    const companyId = selectedCompanyId;
    if (!companyId) return;
    const kind = db.revenueCategories.some((c) => c.id === catId) ? 'revenue' : 'expense';
    const res = await deleteCategoryInDb(catId, kind, companyId);
    if (!res.data) return alert(`Erro ao excluir conta: ${res.error}`);
    if (res.error) {
      // Desativada porque tinha lançamentos
      alert(res.error);
      setDb((prev) => ({
        ...prev,
        revenueCategories: prev.revenueCategories.map((c) => (c.id === catId ? { ...c, active: false } : c)),
        expenseCategories: prev.expenseCategories.map((c) => (c.id === catId ? { ...c, active: false } : c)),
      }));
      return;
    }
    setDb((prev) => ({
      ...prev,
      revenueCategories: prev.revenueCategories.filter((c) => c.id !== catId),
      expenseCategories: prev.expenseCategories.filter((c) => c.id !== catId),
    }));
  };

  const handleRecordProfitDistribution = async (partnerId: string, amount: number, date: string) => {
    const partner = db.partners.find((p) => p.id === partnerId);
    const equityCategory =
      companyExpenseCategories.find((c) => c.group === 'equity' && /distribui/i.test(c.name)) ||
      companyExpenseCategories.find((c) => c.group === 'equity');
    if (!equityCategory) {
      alert('Crie uma conta do grupo "Movimentação de Sócios" no Plano de Contas para registrar a distribuição.');
      return;
    }
    await handleAddExpense({
      company_id: selectedCompanyId,
      category_id: equityCategory.id,
      cost_center_id: undefined,
      supplier: partner ? partner.name : 'Sócio',
      description: `Distribuição de Lucros / Dividendos - ${partner ? partner.name : 'Sócio'}`,
      amount,
      cost_nature: 'VARIABLE',
      competence_date: date,
      due_date: date,
      paid_date: date,
      payment_date: date,
      status: 'paid',
      is_equity_movement: true, // fora da DRE operacional
    });
  };

  const handleSaveBudget = async (budget: Budget) => {
    if (!selectedCompanyId) return;
    const res = await upsertBudget(budget, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao salvar meta de orçamento: ${res.error}`);
      return;
    }
    const saved = res.data;
    setDb((prev) => ({
      ...prev,
      budgets: [
        ...prev.budgets.filter(
          (b) => !(b.company_id === saved.company_id && b.category_id === saved.category_id && (b.year_month || b.reference_month) === saved.year_month)
        ),
        saved,
      ],
    }));
  };

  // Contas bancárias (saldo inicial do caixa)
  const handleAddBankAccount = async (acc: { name: string; bank?: string; opening_balance: number }) => {
    if (!selectedCompanyId) return false;
    const res = await insertBankAccount(acc, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao salvar conta bancária: ${res.error}`);
      return false;
    }
    setDb((prev) => ({ ...prev, bankAccounts: [...prev.bankAccounts, res.data as BankAccount] }));
    return true;
  };

  const handleUpdateBankAccount = async (acc: BankAccount) => {
    if (!selectedCompanyId) return false;
    const res = await updateBankAccountInDb(acc, selectedCompanyId);
    if (res.error || !res.data) {
      alert(`Erro ao atualizar conta bancária: ${res.error}`);
      return false;
    }
    setDb((prev) => ({
      ...prev,
      bankAccounts: prev.bankAccounts.map((b) => (b.id === acc.id ? (res.data as BankAccount) : b)),
    }));
    return true;
  };

  const handleDeleteBankAccount = async (id: string) => {
    if (!selectedCompanyId) return false;
    const res = await deleteBankAccountInDb(id, selectedCompanyId);
    if (res.error) {
      alert(`Erro ao excluir conta bancária: ${res.error}`);
      return false;
    }
    setDb((prev) => ({ ...prev, bankAccounts: prev.bankAccounts.filter((b) => b.id !== id) }));
    return true;
  };

  // Company Management Handlers
  const handleAddCompany = async (c: Omit<Company, 'id' | 'created_at'>) => {
    try {
      const createdOrgId = await createOrganizationRPC(c.name, {
        document: c.document || (c as any).cnpj || '',
        segment: c.segment || 'Serviços & Consultoria',
        userId: currentUser?.id,
      });

      const newComp: Company = {
        ...c,
        id: createdOrgId || `comp_${Date.now()}`,
        document: c.document || (c as any).cnpj || '',
        currency: c.currency || 'BRL',
        created_at: new Date().toISOString(),
      };

      // Update user organizations list immediately
      setUserOrganizations((prev) => {
        if (prev.some((item) => item.id === newComp.id)) return prev;
        return [...prev, newComp];
      });

      // Update local db state
      setDb((prev) => ({
        ...prev,
        companies: [...prev.companies.filter((x) => x.id !== newComp.id), newComp],
        currentCompanyId: newComp.id,
      }));

      // Select newly created company
      setSelectedCompanyId(newComp.id);
      setCurrentUserRole('owner');

      // Refresh in background if user is online
      if (currentUser) {
        loadUserOrganizations(currentUser.id, isSysAdmin).then((refreshed) => {
          if (refreshed && refreshed.length > 0) {
            setUserOrganizations((curr) => {
              const merged = [...refreshed];
              for (const item of curr) {
                if (!merged.some((m) => m.id === item.id)) {
                  merged.push(item);
                }
              }
              return merged;
            });
          }
        });
      }

      return newComp;
    } catch (err) {
      console.error('Erro ao adicionar empresa:', err);
      if (err instanceof OrganizationCreationDeniedError) {
        setDataNotice(err.message);
        return null as unknown as Company;
      }
      const fallbackComp: Company = {
        ...c,
        id: `comp_${Date.now()}`,
        currency: c.currency || 'BRL',
        created_at: new Date().toISOString(),
      };
      setUserOrganizations((prev) => [...prev, fallbackComp]);
      setDb((prev) => ({
        ...prev,
        companies: [...prev.companies, fallbackComp],
        currentCompanyId: fallbackComp.id,
      }));
      setSelectedCompanyId(fallbackComp.id);
      setCurrentUserRole('owner');
      return fallbackComp;
    }
  };

  const handleUpdateCompany = async (updatedCompany: Company) => {
    try {
      await supabase
        .from('organizations')
        .update({
          name: updatedCompany.name,
          document: updatedCompany.document || (updatedCompany as any).cnpj || '',
          segment: updatedCompany.segment,
        })
        .eq('id', updatedCompany.id);
    } catch (err) {
      console.warn('Erro ao atualizar empresa no Supabase:', err);
    }

    setUserOrganizations((prev) =>
      prev.map((c) => (c.id === updatedCompany.id ? updatedCompany : c))
    );
    setDb((prev) => ({
      ...prev,
      companies: prev.companies.map((c) => (c.id === updatedCompany.id ? updatedCompany : c)),
    }));
  };

  const handleDeleteCompany = async (companyId: string) => {
    if (userOrganizations.length <= 1 && db.companies.length <= 1) {
      console.warn('Operação cancelada: não é permitido apagar a única empresa cadastrada no sistema.');
      return;
    }

    try {
      await supabase.from('organizations').delete().eq('id', companyId);
    } catch (err) {
      console.warn('Erro ao excluir empresa no Supabase:', err);
    }

    const remaining = userOrganizations.filter((c) => c.id !== companyId);
    setUserOrganizations(remaining);

    setDb((prev) => {
      const remainingCompanies = prev.companies.filter((c) => c.id !== companyId);
      const nextCompId =
        prev.currentCompanyId === companyId
          ? remainingCompanies[0]?.id || ''
          : prev.currentCompanyId;

      return {
        ...prev,
        companies: remainingCompanies,
        currentCompanyId: nextCompId,
      };
    });

    if (selectedCompanyId === companyId) {
      const nextSelected = remaining[0]?.id || '';
      setSelectedCompanyId(nextSelected);
    }
  };

  // User Management Handlers (Per-Company & Global)
  const handleAddUser = (userData: Omit<User, 'id' | 'created_at'>) => {
    const newUser: User = {
      ...userData,
      id: `usr_${Date.now()}`,
      created_at: new Date().toISOString(),
    };

    setDb((prev) => ({
      ...prev,
      users: [...(prev.users || []), newUser],
    }));
  };

  const handleDeleteUser = (userId: string) => {
    if ((db.users || []).length <= 1) {
      console.warn('Operação cancelada: não é permitido apagar o único usuário do sistema.');
      return;
    }

    setDb((prev) => ({
      ...prev,
      users: (prev.users || []).filter((u) => u.id !== userId),
    }));
  };

  const handleAddUserToCompany = (
    companyId: string,
    userData: Omit<User, 'id' | 'created_at'>
  ) => {
    const newUser: User = {
      ...userData,
      id: `usr_${Date.now()}`,
      company_id: companyId,
      company_ids: [companyId],
      created_at: new Date().toISOString(),
    };

    setDb((prev) => ({
      ...prev,
      users: [...(prev.users || []), newUser],
    }));
  };

  const handleUpdateUser = (updatedUser: User) => {
    setDb((prev) => {
      const nextDb: DatabaseState = {
        ...prev,
        users: (prev.users || []).some((u) => u.id === updatedUser.id)
          ? (prev.users || []).map((u) => (u.id === updatedUser.id ? updatedUser : u))
          : [...(prev.users || []), updatedUser],
        currentUser: prev.currentUser?.id === updatedUser.id ? updatedUser : prev.currentUser,
      };
      return nextDb;
    });

    if (currentUser?.id === updatedUser.id || currentUser?.email === updatedUser.email) {
      setCurrentUser(updatedUser);
      try {
        localStorage.setItem('nox4_auth_session', JSON.stringify(updatedUser));
      } catch (e) {
        console.error('Error updating current user session:', e);
      }
    }
  };


  const handleRemoveUserFromCompany = (companyId: string, userId: string) => {
    setDb((prev) => ({
      ...prev,
      users: (prev.users || []).map((u) => {
        if (u.id === userId) {
          const currentIds = u.company_ids || (u.company_id ? [u.company_id] : []);
          const nextIds = currentIds.filter((id) => id !== companyId);
          return {
            ...u,
            company_ids: nextIds,
            company_id: u.company_id === companyId ? nextIds[0] || '' : u.company_id,
          };
        }
        return u;
      }),
    }));
  };

  const handleLinkExistingUser = (companyId: string, userId: string, role?: CompanyRole) => {
    setDb((prev) => ({
      ...prev,
      users: (prev.users || []).map((u) => {
        if (u.id === userId) {
          const currentIds = u.company_ids || (u.company_id ? [u.company_id] : []);
          const nextIds = currentIds.includes(companyId) ? currentIds : [...currentIds, companyId];
          return {
            ...u,
            company_ids: nextIds,
            role: role || u.role,
          };
        }
        return u;
      }),
    }));
  };

  // Recarrega do banco os dados da empresa selecionada
  const handleReloadCompanyData = () => {
    if (selectedCompanyId) {
      loadCompanyManagementData(selectedCompanyId);
      loadCompanyRevenues(selectedCompanyId);
    }
  };

  const handleImportCSV = async (type: 'revenues' | 'expenses', csvContent: string): Promise<string> => {
    const lines = csvContent.split(/\r?\n/).filter((l) => l.trim());
    const defaultRevCat =
      companyRevenueCategories.find((c) => c.active !== false && c.type === 'services') ||
      companyRevenueCategories.find((c) => c.active !== false);
    const defaultExpCat =
      companyExpenseCategories.find((c) => c.active !== false && c.group === 'operational') ||
      companyExpenseCategories.find((c) => c.active !== false && c.group !== 'equity');
    const defaultCC = companyCostCenters.find((c) => c.active !== false);
    // Aceita 1.500,00 / 1500,00 / 1500.00 / R$ 1.500
    const parseBRL = (v: string) => {
      const raw = (v || '').replace(/R\$|\s/g, '');
      if (!/\d/.test(raw)) return NaN;
      const n = parseDecimalInput(raw);
      return isFinite(n) ? n : NaN;
    };
    const parseDate = (v: string | undefined, fallback: string) => {
      if (!v) return fallback;
      const t = v.trim();
      const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (br) return `${br[3]}-${br[2]}-${br[1]}`;
      return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : fallback;
    };

    // Coluna opcional de categoria: busca pelo nome no Plano de Contas (sem diferenciar maiúsculas/acentos)
    const norm = (t: string) =>
      (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const findRevCat = (name?: string) => {
      if (!name) return undefined;
      const n = norm(name);
      return companyRevenueCategories.find((c) => c.active !== false && (norm(c.name) === n || norm(c.name).includes(n)));
    };
    const findExpCat = (name?: string) => {
      if (!name) return undefined;
      const n = norm(name);
      return companyExpenseCategories.find(
        (c) => c.active !== false && c.group !== 'equity' && (norm(c.name) === n || norm(c.name).includes(n))
      );
    };
    // Coluna opcional de status: pago/recebido/liquidado → liquidado; qualquer outro → pendente
    const parseSettled = (v?: string) => /^(pago|paga|recebido|recebida|liquidado|quitado)$/i.test(norm(v || ''));

    let ok = 0;
    let skipped = 0;
    let categoryFallbacks = 0;
    for (const line of lines) {
      // Aceita ";" ou tabulação (colar direto do Excel/Google Sheets)
      const parts = line.split(line.includes(';') ? ';' : '\t').map((p) => p.trim());
      if (parts.length < 2) {
        skipped++;
        continue;
      }
      const description = parts[0];
      const amount = parseBRL(parts[1]);
      if (!description || !isFinite(amount) || amount <= 0) {
        skipped++; // linha de cabeçalho ou valor inválido
        continue;
      }
      const compDate = parseDate(parts[2], `${selectedMonth}-01`);
      const dueDate = parseDate(parts[3], compDate);

      const settled = parseSettled(parts[5]);

      if (type === 'revenues') {
        const matchedCat = findRevCat(parts[4]);
        if (parts[4] && !matchedCat) categoryFallbacks++;
        const cat = matchedCat || defaultRevCat;
        if (!cat) break;
        const saved = await handleAddRevenue({
          company_id: selectedCompanyId,
          description,
          cost_center_id: defaultCC?.id,
          category_id: cat.id,
          gross_amount: amount,
          tax_amount: 0,
          commission_amount: 0,
          other_deductions: 0,
          net_amount: amount,
          competence_date: compDate,
          due_date: dueDate,
          received_date: settled ? dueDate : undefined,
          payment_date: settled ? dueDate : undefined,
          status: settled ? 'received' : 'pending',
        });
        if (saved) ok++;
        else skipped++;
      } else {
        const matchedCat = findExpCat(parts[4]);
        if (parts[4] && !matchedCat) categoryFallbacks++;
        const cat = matchedCat || defaultExpCat;
        if (!cat) break;
        const saved = await handleAddExpense({
          company_id: selectedCompanyId,
          description,
          supplier: '',
          cost_center_id: defaultCC?.id,
          category_id: cat.id,
          amount,
          cost_nature: cat.type === 'variable' ? 'VARIABLE' : 'FIXED',
          competence_date: compDate,
          due_date: dueDate,
          paid_date: settled ? dueDate : undefined,
          payment_date: settled ? dueDate : undefined,
          status: settled ? 'paid' : 'pending',
          is_equity_movement: false,
        });
        if (saved) ok++;
        else skipped++;
      }
    }
    return (
      `Importação concluída: ${ok} lançamento(s) importado(s)${skipped ? `, ${skipped} linha(s) ignorada(s)` : ''}.` +
      (categoryFallbacks
        ? ` ${categoryFallbacks} linha(s) com categoria não encontrada foram para a categoria padrão: revise-as.`
        : '') +
      ' Linhas sem status entram como pendentes.'
    );
  };

  // 0. Modo de Pré-Visualização Interna (/ __dev/preview)
  if (currentRoute === '/__dev/preview') {
    // Se o preview não estiver estritamente habilitado (DEV === true && VITE_ENABLE_INTERNAL_PREVIEW === 'true')
    // ou se estiver em produção (PROD === true), bloqueia imediatamente e redireciona para o login normal
    if (!isInternalPreviewEnabled()) {
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState(null, '', '/login');
      }
      return (
        <LoginView
          initialMode="login"
          onAuthSuccess={() => setCurrentRoute('/dashboard')}
          onNavigateToVerifyEmail={(email) => {
            setTempVerifyEmail(email);
            setCurrentRoute('/auth/verify-email');
          }}
        />
      );
    }

    return (
      <InternalPreviewApp
        onExitPreview={() => {
          setCurrentRoute('/login');
          if (typeof window !== 'undefined' && window.history?.pushState) {
            window.history.pushState(null, '', '/login');
          }
        }}
      />
    );
  }

  // 1. Verify Email OTP Page - Prioridade máxima sobre qualquer AuthGuard
  if (currentRoute === '/auth/verify-email') {
    return (
      <VerifyEmailView
        email={tempVerifyEmail}
        onSuccessGoToLogin={() => {
          setTempVerifyEmail('');
          setCurrentRoute('/login');
          if (typeof window !== 'undefined' && window.history?.pushState) {
            window.history.pushState(null, '', '/login');
          }
        }}
        onChangeEmail={() => {
          setTempVerifyEmail('');
          setCurrentRoute('/auth/register');
          if (typeof window !== 'undefined' && window.history?.pushState) {
            window.history.pushState(null, '', '/auth/register');
          }
        }}
        onClearSessionAndState={async () => {
          setCurrentUser(null);
          setIsSysAdmin(false);
          setUserOrganizations([]);
          setSelectedCompanyId('');
        }}
      />
    );
  }

  // 2. Email confirmation link page - Compatibilidade legado
  if (currentRoute === '/auth/confirmed' || isEmailConfirmedScreen) {
    return (
      <EmailConfirmedView
        onGoToLogin={() => {
          setIsEmailConfirmedScreen(false);
          setCurrentRoute('/login');
          setCurrentUser(null);
          setIsSysAdmin(false);
          setUserOrganizations([]);
          setSelectedCompanyId('');
          if (typeof window !== 'undefined' && window.history?.pushState) {
            window.history.pushState(null, '', '/login');
          }
        }}
      />
    );
  }

  // 3. Loading state during auth verification
  if (!isAuthLoading && connectionError && !currentUser) {
    return (
      <div className="min-h-screen w-full bg-slate-950 flex flex-col items-center justify-center text-slate-200 px-6 text-center">
        <NoxLogo size="md" layout="vertical" theme="dark" showSubtitle={true} />
        <p className="mt-8 text-sm font-semibold text-white">Servidor indisponível no momento</p>
        <p className="mt-2 text-xs text-slate-400 max-w-sm">{connectionError}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold cursor-pointer"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (isAuthLoading) {
    return (
      <div className="min-h-screen w-full bg-slate-950 flex flex-col items-center justify-center text-slate-200">
        <NoxLogo size="md" layout="vertical" theme="dark" showSubtitle={true} />
        <div className="mt-8 flex items-center gap-2.5 text-xs text-slate-400">
          <div className="w-4 h-4 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          <span>Carregando suas informações com segurança...</span>
        </div>
      </div>
    );
  }

  // 4. Public Auth Routes (/login, /auth/register) or Unauthenticated: render Supabase LoginView
  if (!currentUser || currentRoute === '/login' || currentRoute === '/auth/register') {
    return (
      <LoginView
        initialMode={currentRoute === '/auth/register' ? 'register' : 'login'}
        onAuthSuccess={() => {
          setCurrentRoute('/dashboard');
        }}
        onNavigateToVerifyEmail={(email) => {
          setTempVerifyEmail(email);
          setCurrentRoute('/auth/verify-email');
          if (typeof window !== 'undefined' && window.history?.pushState) {
            window.history.pushState(null, '', '/auth/verify-email');
          }
        }}
      />
    );
  }

  // 5. Authenticated Billing Onboarding Routes (/plans, /checkout, /subscription/processing)
  // Essas rotas exigem usuário autenticado, mas NÃO exigem que o usuário já possua organização.
  if (currentRoute === '/plans') {
    return (
      <PlansView
        currentUser={currentUser}
        onSelectPlan={(plan) => {
          setSelectedPlanId(plan.id);
          try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
              sessionStorage.setItem('nox4_selected_plan_id', plan.id);
            }
          } catch {
            // ignore
          }
          navigateTo('/checkout');
        }}
        onBack={() => navigateTo('/')}
        onLogout={handleLogout}
      />
    );
  }

  if (currentRoute === '/checkout') {
    return (
      <CheckoutView
        currentUser={currentUser}
        selectedPlanId={selectedPlanId}
        onNavigateToPlans={() => navigateTo('/plans')}
        onNavigateToProcessing={() => navigateTo('/subscription/processing')}
        onNavigateToLogin={() => navigateTo('/login')}
        onLogout={handleLogout}
      />
    );
  }

  if (currentRoute === '/subscription/processing') {
    return (
      <SubscriptionProcessingView
        onBackToAccount={() => navigateTo('/')}
        onLogout={handleLogout}
      />
    );
  }

  // 6. Authenticated without organization and NOT system_admin:
  // Strict rule: NO mock data, NO dashboard, NO fake company.
  if (!isSysAdmin && userOrganizations.length === 0) {
    if (isCreateOrgModalOpen) {
      return (
        <CreateOrganizationOnboarding
          currentUser={currentUser}
          onOrganizationCreated={handleOrganizationCreated}
          onLogout={handleLogout}
          onCancel={() => setIsCreateOrgModalOpen(false)}
        />
      );
    }

    return (
      <WaitingOrganizationView
        userEmail={currentUser.email}
        userName={currentUser.name}
        onRefresh={() => syncUserContext(currentUser.id, currentUser.email, undefined, true)}
        onLogout={handleLogout}
        onNavigateToPlans={() => navigateTo('/plans')}
      />
    );
  }

  // Telas do sistema (usadas no layout de computador e abertas pelo menu "Mais" no celular)
  const viewRouter = (
    <>

          {currentTab === 'dashboard' && (
            <ExecutiveDashboard
              currentDRE={currentDRE}
              previousDRE={previousDRE}
              indicators={indicators}
              cashFlowPeriods={cashFlowPeriods}
              alerts={proactiveAlerts}
              clientsProfitability={clientsProfitability}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onNavigateToTab={(tab) => setCurrentTab(tab)}
            />
          )}

          {currentTab === 'dre' && (
            <DREView
              currentDRE={currentDRE}
              previousDRE={previousDRE}
              revenues={companyRevenues}
              expenses={companyExpenses}
              revenueCategories={companyRevenueCategories}
              expenseCategories={companyExpenseCategories}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
            />
          )}

          {currentTab === 'assistant' && selectedCompanyId && currentUser && (
            <AssistantWorkspace
              companyId={selectedCompanyId}
              companyName={currentCompany.name}
              currentUser={currentUser}
              currentUserRole={currentUserRole}
              expenseCategories={db.expenseCategories.filter((c) => c.company_id === selectedCompanyId)}
              revenueCategories={db.revenueCategories.filter((c) => c.company_id === selectedCompanyId)}
              costCenters={companyCostCenters}
              clients={companyClients}
              products={companyProducts}
              bankAccounts={companyBankAccounts}
              existingExpenses={companyExpenses}
              existingRevenues={companyRevenues}
              onPersistExpense={handlePersistExpenseFromAssistant}
              onPersistRevenue={handlePersistRevenueFromAssistant}
              onUndoTransaction={handleUndoAssistantTransaction}
              onBankAccountCreated={handleAssistantBankAccountCreated}
              onStatementBatchCommitted={handleStatementBatchCommitted}
              onNavigateTab={handleAssistantNavigate}
              onPreviewAttachment={(path, title) => setPreviewAttachment({ path, title })}
            />
          )}

          {currentTab === 'cashflow' && (
            <CashFlowView
              cashFlowPeriods={cashFlowPeriods}
              bankAccounts={companyBankAccounts}
              viewMode={cashFlowViewMode}
              onChangeViewMode={(mode) => setCashFlowViewMode(mode)}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              currentCashBalance={currentCashBalance}
              canEdit={currentUserRole !== 'viewer'}
              onAddBankAccount={handleAddBankAccount}
              onUpdateBankAccount={handleUpdateBankAccount}
              onDeleteBankAccount={handleDeleteBankAccount}
            />
          )}

          {currentTab === 'revenues' && (
            <RevenuesView
              revenues={companyRevenues}
              clients={companyClients}
              products={companyProducts}
              costCenters={companyCostCenters}
              categories={allCategories}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onOpenNewRevenueModal={() => handleOpenNewTransactionModal('revenue')}
              onEditRevenue={(rev) => setEditingRevenue(rev)}
              onDeleteRevenue={handleDeleteRevenue}
              onMarkAsReceived={handleMarkAsReceived}
              onPreviewAttachment={(path, title) => setPreviewAttachment({ path, title })}
            />
          )}

          {currentTab === 'expenses' && (
            <ExpensesView
              expenses={companyExpenses}
              costCenters={companyCostCenters}
              categories={allCategories}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onOpenNewExpenseModal={() => handleOpenNewTransactionModal('expense')}
              onEditExpense={(exp) => setEditingExpense(exp)}
              onDeleteExpense={handleDeleteExpense}
              onMarkAsPaid={handleMarkAsPaid}
              onPreviewAttachment={(path, title) => setPreviewAttachment({ path, title })}
            />
          )}

          {currentTab === 'expense_breakdown' && (
            <ExpenseBreakdownView
              expenses={companyExpenses}
              categories={allCategories}
              costCenters={companyCostCenters}
              selectedMonth={selectedMonth}
              onEditExpense={(exp) => setEditingExpense(exp)}
            />
          )}

          {currentTab === 'receivables' && (
            <ReceivablesPayablesView
              type="receivables"
              revenues={companyRevenues}
              expenses={companyExpenses}
              clients={companyClients}
              costCenters={companyCostCenters}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onMarkAsReceived={handleMarkAsReceived}
              onMarkAsPaid={handleMarkAsPaid}
              onOpenNewTransaction={() => handleOpenNewTransactionModal('revenue', 'pending')}
              onEditReceivable={(rev) => setEditingRevenue(rev)}
              onEditPayable={(exp) => setEditingExpense(exp)}
              onDeleteReceivable={handleDeleteRevenue}
              onDeletePayable={handleDeleteExpense}
            />
          )}

          {currentTab === 'payables' && (
            <ReceivablesPayablesView
              type="payables"
              revenues={companyRevenues}
              expenses={companyExpenses}
              clients={companyClients}
              costCenters={companyCostCenters}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onMarkAsReceived={handleMarkAsReceived}
              onMarkAsPaid={handleMarkAsPaid}
              onOpenNewTransaction={() => handleOpenNewTransactionModal('expense', 'pending')}
              onEditReceivable={(rev) => setEditingRevenue(rev)}
              onEditPayable={(exp) => setEditingExpense(exp)}
              onDeleteReceivable={handleDeleteRevenue}
              onDeletePayable={handleDeleteExpense}
            />
          )}

          {currentTab === 'clients' && (
            <ClientsView
              clients={companyClients}
              revenues={companyRevenues}
              onAddClient={handleAddClient}
              onUpdateClient={handleUpdateClient}
              onDeleteClient={handleDeleteClient}
              onImportClients={handleImportClients}
            />
          )}

          {currentTab === 'products' && (
            <ProductsView
              products={companyProducts}
              onAddProduct={handleAddProduct}
              onUpdateProduct={handleUpdateProduct}
              onDeleteProduct={handleDeleteProduct}
            />
          )}

          {currentTab === 'cost_centers' && (
            <CostCentersView
              costCenters={companyCostCenters}
              revenues={companyRevenues}
              expenses={companyExpenses}
              onAddCostCenter={handleAddCostCenter}
              onUpdateCostCenter={handleUpdateCostCenter}
              onDeleteCostCenter={handleDeleteCostCenter}
            />
          )}

          {currentTab === 'budget' && (
            <BudgetView
              budgets={companyBudgets}
              categories={allCategories}
              costCenters={companyCostCenters}
              expenses={companyExpenses}
              revenues={companyRevenues}
              selectedMonth={selectedMonth}
              onSelectMonth={(m) => setSelectedMonth(m)}
              onSaveBudget={handleSaveBudget}
            />
          )}

          {currentTab === 'partners' && (
            <PartnersView
              partners={companyPartners}
              expenses={companyExpenses}
              onAddPartner={handleAddPartner}
              onUpdatePartner={handleUpdatePartner}
              onDeletePartner={handleDeletePartner}
              onRecordProfitDistribution={handleRecordProfitDistribution}
            />
          )}

          {currentTab === 'team' && (
            <TeamView
              currentCompany={currentCompany}
              currentUserRole={currentUserRole}
              currentUserId={currentUser.id}
              currentUserAvatar={currentUser.avatar}
              currentUserEmail={currentUser.email}
            />
          )}

          {currentTab === 'settings' && (
            <SettingsView
              companies={userOrganizations}
              categories={allCategories}
              costCenters={companyCostCenters}
              currentCompanyId={selectedCompanyId}
              users={db.users || []}
              currentUserRole={currentUserRole}
              currentUserId={currentUser.id}
              onSelectCompany={(compId) => setSelectedCompanyId(compId)}
              onAddCompany={handleAddCompany}
              onUpdateCompany={handleUpdateCompany}
              onDeleteCompany={handleDeleteCompany}
              onAddUser={handleAddUser}
              onAddUserToCompany={handleAddUserToCompany}
              onUpdateUser={handleUpdateUser}
              onDeleteUser={handleDeleteUser}
              onRemoveUserFromCompany={handleRemoveUserFromCompany}
              onLinkExistingUser={handleLinkExistingUser}
              onAddCategory={handleAddCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={handleDeleteCategory}
              onResetDatabase={handleReloadCompanyData}
              onImportCSV={handleImportCSV}
              initialSubTab={settingsInitialSubTab}
            />
          )}

          {currentTab === 'billing' && (
            <PlanAndBillingView
              activeOrganizationId={selectedCompanyId}
              currentUserRole={currentUserRole}
            />
          )}
    </>
  );

  // Janelas compartilhadas pelos dois layouts (novo lançamento, edição e anexos)
  const sharedModals = (
    <>
      {/* Global New Transaction Modal */}
      <NewTransactionModal
        isOpen={isNewTransactionModalOpen}
        onClose={() => setIsNewTransactionModalOpen(false)}
        clients={companyClients}
        products={companyProducts}
        costCenters={companyCostCenters}
        categories={allCategories}
        currentCompanyId={selectedCompanyId}
        selectedCompanyId={selectedCompanyId}
        initialType={newTransactionInitialType}
        defaultStatus={newTransactionDefaultStatus}
        initialClientId={newTransactionClientId}
        onAddRevenue={handleAddRevenue}
        onAddExpense={handleAddExpense}
        onManageCategories={() => setCurrentTab('settings')}
        knownSuppliers={(
          Array.from(
            new Set(companyExpenses.map((e: Expense) => String(e.supplier || '').trim()).filter(Boolean))
          ) as string[]
        ).sort((a, b) => a.localeCompare(b, 'pt-BR'))}
      />

      {/* Global Edit Transaction Modal */}
      <EditTransactionModal
        isOpen={Boolean(editingRevenue || editingExpense)}
        onClose={() => {
          setEditingRevenue(null);
          setEditingExpense(null);
        }}
        revenue={editingRevenue}
        expense={editingExpense}
        clients={companyClients}
        products={companyProducts}
        costCenters={companyCostCenters}
        categories={allCategories}
        currentCompanyId={selectedCompanyId}
        onSaveRevenue={handleUpdateRevenue}
        onSaveExpense={handleUpdateExpense}
      />

      {/* Visualização segura de comprovantes anexados (bucket privado) */}
      <AttachmentPreviewModal
        isOpen={Boolean(previewAttachment)}
        storagePath={previewAttachment?.path || null}
        title={previewAttachment?.title}
        onClose={() => setPreviewAttachment(null)}
      />
    </>
  );

  const renewalModal = (
    <AnnualRenewalModal
      isOpen={isRenewalOpen}
      organizationId={selectedCompanyId}
      onClose={() => setIsRenewalOpen(false)}
      onPaid={() => {
        setIsRenewalOpen(false);
        refreshAccessStatus();
      }}
    />
  );

  // Empresa bloqueada por falta de pagamento: só a tela de regularização.
  if (accessGateEnabled && accessStatus?.bloqueado) {
    return (
      <>
        <AccessBlockedView
          status={accessStatus}
          company={userOrganizations.find((c) => c.id === selectedCompanyId) || null}
          companies={userOrganizations}
          canRenew={canRenewPlan}
          onRenew={() => setIsRenewalOpen(true)}
          onSelectCompany={(id) => {
            setSelectedCompanyId(id);
            setDb((prev) => ({ ...prev, currentCompanyId: id }));
          }}
          onRefresh={refreshAccessStatus}
          onLogout={handleLogout}
        />
        {renewalModal}
      </>
    );
  }

  // Interface de app no celular (tela < 768 px), com os mesmos dados e ações
  if (isMobile && selectedCompanyId && currentUser) {
    return (
      <>
        <AccessNoticeBanner status={accessStatus} canRenew={canRenewPlan} onRenew={() => setIsRenewalOpen(true)} floating />
        {renewalModal}
        <MobileApp
          currentUser={currentUser}
          currentUserRole={currentUserRole}
          isSystemAdmin={isSysAdmin}
          companies={userOrganizations}
          selectedCompanyId={selectedCompanyId}
          onSelectCompany={(id) => {
            setSelectedCompanyId(id);
            setDb((prev) => ({ ...prev, currentCompanyId: id }));
          }}
          dre={currentDRE}
          indicators={indicators}
          alerts={proactiveAlerts}
          revenues={companyRevenues}
          expenses={companyExpenses}
          revenueCategories={companyRevenueCategories}
          expenseCategories={companyExpenseCategories}
          clients={companyClients}
          selectedMonth={selectedMonth}
          onSelectMonth={(m) => setSelectedMonth(m)}
          isLoading={isFinancialDataLoading}
          onMarkReceived={handleMarkAsReceived}
          onMarkPaid={handleMarkAsPaid}
          onNewTransaction={(type, clientId) => handleOpenNewTransactionModal(type, undefined, clientId)}
          onEditRevenue={(r) => setEditingRevenue(r)}
          onEditExpense={(e) => setEditingExpense(e)}
          assistant={
            <AssistantWorkspace
              compact
              hideHeader
              companyId={selectedCompanyId}
              companyName={currentCompany.name}
              currentUser={currentUser}
              currentUserRole={currentUserRole}
              expenseCategories={db.expenseCategories.filter((c) => c.company_id === selectedCompanyId)}
              revenueCategories={db.revenueCategories.filter((c) => c.company_id === selectedCompanyId)}
              costCenters={companyCostCenters}
              clients={companyClients}
              products={companyProducts}
              bankAccounts={companyBankAccounts}
              existingExpenses={companyExpenses}
              existingRevenues={companyRevenues}
              onPersistExpense={handlePersistExpenseFromAssistant}
              onPersistRevenue={handlePersistRevenueFromAssistant}
              onUndoTransaction={handleUndoAssistantTransaction}
              onBankAccountCreated={handleAssistantBankAccountCreated}
              onStatementBatchCommitted={handleStatementBatchCommitted}
              onPreviewAttachment={(path, title) => setPreviewAttachment({ path, title })}
            />
          }
          legacyContent={viewRouter}
          legacyTitle={tabTitles[currentTab]}
          onOpenLegacyTab={(tab) => setCurrentTab(tab)}
          previousDre={previousDRE}
          cashFlowPeriods={cashFlowPeriods}
          cashFlowMode={cashFlowViewMode}
          onChangeCashFlowMode={(m) => setCashFlowViewMode(m)}
          bankAccounts={companyBankAccounts}
          budgets={companyBudgets}
          onSaveBudget={handleSaveBudget}
          products={companyProducts}
          onAddProduct={handleAddProduct}
          onUpdateProduct={handleUpdateProduct}
          partners={companyPartners}
          onAddPartner={handleAddPartner}
          onUpdatePartner={handleUpdatePartner}
          onAddClient={handleAddClient}
          onUpdateClient={handleUpdateClient}
          onUpdateUser={handleUpdateUser}
          onLogout={handleLogout}
          onUseDesktop={() => setLayoutPref('desktop')}
        />
        {sharedModals}
      </>
    );
  }

  const navIcons: Partial<Record<NavTab, any>> = {
    dashboard: LayoutDashboard, assistant: Sparkles, revenues: TrendingUp, expenses: TrendingDown,
    receivables: ArrowDownLeft, payables: ArrowUpRight, cashflow: Calculator, dre: FileSpreadsheet,
    expense_breakdown: PieChart, clients: Users, products: Package, cost_centers: Layers, budget: PiggyBank,
    partners: UserCheck, team: UserPlus, settings: SettingsIcon, billing: CreditCard,
  };
  const searchItems: CommandItem[] = [
    { id: 'act-receita', group: 'Ações', label: 'Nova receita', icon: Plus, keywords: 'lançamento entrada venda', run: () => handleOpenNewTransactionModal('revenue') },
    { id: 'act-despesa', group: 'Ações', label: 'Nova despesa', icon: Plus, keywords: 'lançamento saída gasto conta', run: () => handleOpenNewTransactionModal('expense') },
    { id: 'act-assistente', group: 'Ações', label: 'Lançar pelo assistente', icon: Sparkles, keywords: 'comprovante foto extrato chat ia', run: () => setCurrentTab('assistant') },
    { id: 'act-importar-clientes', group: 'Ações', label: 'Importar clientes de uma planilha', icon: Users, keywords: 'excel xlsx csv', run: () => setCurrentTab('clients') },
    ...(Object.keys(tabTitles) as NavTab[])
      .filter((t) => t !== 'admin_panel' && (t !== 'billing' || currentUserRole === 'owner'))
      .map((t) => ({ id: `nav-${t}`, group: 'Ir para', label: tabTitles[t], icon: navIcons[t], run: () => setCurrentTab(t) })),
    ...companyClients.map((c) => ({
      id: `cli-${c.id}`,
      group: 'Clientes',
      label: c.name,
      hint: c.document || c.email || undefined,
      icon: Users,
      keywords: `${c.document || ''} ${c.email || ''}`,
      run: () => setCurrentTab('clients'),
    })),
  ];

  return (
    <div className="flex h-screen bg-[var(--nox-canvas)] text-slate-900 overflow-hidden font-sans antialiased">
      {/* Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={(tab) => setCurrentTab(tab)}
        currentUser={currentUser}
        isSystemAdmin={isSysAdmin}
        currentUserRole={currentUserRole}
        userOrganizations={userOrganizations}
        activeOrganizationId={selectedCompanyId}
        onSelectCompany={(id) => {
          setSelectedCompanyId(id);
          setDb((prev) => ({ ...prev, currentCompanyId: id }));
        }}
        onLogout={handleLogout}
        isMobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        onOpenSearch={() => setIsSearchOpen(true)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top Header */}
        <Header
          companies={userOrganizations}
          currentCompanyId={selectedCompanyId}
          onSelectCompany={(id) => setSelectedCompanyId(id)}
          selectedMonth={selectedMonth}
          onSelectMonth={(m) => setSelectedMonth(m)}
          onOpenNewTransactionModal={() => handleOpenNewTransactionModal('revenue')}
          activeTabTitle={tabTitles[currentTab]}
          currentUser={currentUser}
          onLogout={handleLogout}
          onNavigateSettings={() => setCurrentTab('settings')}
          onUpdateUser={handleUpdateUser}
          onOpenMobileNav={() => setIsMobileNavOpen(true)}
          currentUserRole={currentUserRole}
          isSystemAdmin={isSysAdmin}
          // As telas que dependem de período já têm filtro próprio (sincronizado com o mesmo estado);
          // as demais não dependem de mês. Desligado para não duplicar o filtro.
          showPeriodFilter={false}
        />

        {/* View Router */}
        <main className="flex-1 overflow-y-auto px-3 py-4 sm:px-8 sm:py-6">
          <AccessNoticeBanner status={accessStatus} canRenew={canRenewPlan} onRenew={() => setIsRenewalOpen(true)} />
          {dataNotice && (
            <div className="mb-4 flex items-start justify-between gap-3 p-3 bg-blue-50 border border-blue-200 text-blue-800 rounded-xl text-xs" role="status">
              <span>{dataNotice}</span>
              <button type="button" onClick={() => setDataNotice(null)} className="font-bold text-blue-600 shrink-0" aria-label="Fechar aviso">
                ✕
              </button>
            </div>
          )}
          {isFinancialDataLoading && (
            <div className="mb-4 flex items-center gap-2 text-xs text-slate-500" role="status">
              <div className="w-3.5 h-3.5 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
              Carregando dados da empresa...
            </div>
          )}

          <div key={currentTab} className="nox-enter mx-auto max-w-[1400px]">
            {viewRouter}
          </div>
        </main>
      </div>

      {sharedModals}
      {renewalModal}
      <CommandPalette open={isSearchOpen} onClose={() => setIsSearchOpen(false)} items={searchItems} />

      {/* Assistente de Lançamentos: botão flutuante "Lançar pelo chat" em todas as telas */}
      {selectedCompanyId && currentUser && (
        <AssistantDrawer
          companyId={selectedCompanyId}
          companyName={currentCompany.name}
          currentUser={currentUser}
          currentUserRole={currentUserRole}
          expenseCategories={db.expenseCategories.filter((c) => c.company_id === selectedCompanyId)}
          revenueCategories={db.revenueCategories.filter((c) => c.company_id === selectedCompanyId)}
          costCenters={companyCostCenters}
          clients={companyClients}
          products={companyProducts}
          bankAccounts={companyBankAccounts}
          existingExpenses={companyExpenses}
          existingRevenues={companyRevenues}
          hideFab={currentTab === 'assistant'}
          onPersistExpense={handlePersistExpenseFromAssistant}
          onPersistRevenue={handlePersistRevenueFromAssistant}
          onUndoTransaction={handleUndoAssistantTransaction}
          onBankAccountCreated={handleAssistantBankAccountCreated}
          onStatementBatchCommitted={handleStatementBatchCommitted}
          onNavigateTab={handleAssistantNavigate}
          onPreviewAttachment={(path, title) => setPreviewAttachment({ path, title })}
        />
      )}

      {isSmallScreen && layoutPref === 'desktop' && (
        <button
          type="button"
          onClick={() => setLayoutPref('auto')}
          className="fixed left-3 bottom-3 z-50 px-4 min-h-11 rounded-full bg-slate-900 text-white text-xs font-bold shadow-lg"
        >
          Voltar para a versão app
        </button>
      )}
    </div>
  );
}
