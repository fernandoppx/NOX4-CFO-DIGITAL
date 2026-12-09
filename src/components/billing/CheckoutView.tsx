import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CreditCard,
  CheckCircle2,
  ShieldCheck,
  AlertCircle,
  Users,
  RefreshCw,
  Lock,
  QrCode,
  Copy,
  ExternalLink,
  Clock,
} from 'lucide-react';
import { NoxLogo } from '../brand/NoxLogo';
import { Plan, User } from '../../types';
import { supabase } from '../../lib/supabase';
import {
  fetchPlanById,
  formatCurrencyBRL,
  AsaasStartCheckoutResponse,
  CheckoutPaymentOption,
  planUsersLabel,
  planCheckoutAmounts,
} from '../../lib/billingService';
import { formatBillingErrorMessage } from '../../lib/billingErrorMessages';

// Conexão à Edge Function asaas-start-checkout
// Não utilizar asaas-create-customer porque ela exige
// organizationId e owner já existente.

interface CheckoutViewProps {
  currentUser?: User | null;
  selectedPlanId?: string;
  onNavigateToPlans: () => void;
  onNavigateToProcessing?: () => void;
  onNavigateToLogin?: () => void;
  onLogout?: () => void;
}

/** Contrato de licença vigente (página pública em /contrato.html) */
const CONTRACT_VERSION = '1.1';
const CONTRACT_URL = '/contrato.html';

// Utilitários de máscara
const formatCNPJ = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 14);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
};

const formatPhone = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 2) return digits.length ? `(${digits}` : '';
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
};

const formatDateBR = (dateStr?: string | null): string => {
  if (!dateStr) return '';
  const clean = String(dateStr).trim();
  const datePart = clean.includes('T') ? clean.split('T')[0] : clean;
  const parts = datePart.split('-');
  if (parts.length === 3) {
    const [year, month, day] = parts;
    return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
  }
  try {
    const d = new Date(clean);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('pt-BR');
    }
  } catch {
    // fallback
  }
  return clean;
};

/** Confere os dígitos verificadores do CNPJ (evita recusa do Asaas por CNPJ inexistente). */
export function isValidCnpj(value: string): boolean {
  const n = String(value || '').replace(/\D/g, '');
  if (n.length !== 14 || /^(\d)\1{13}$/.test(n)) return false;
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(n[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(n[12]) && calc(13) === Number(n[13]);
}

/** Lê a mensagem de erro que a Edge Function devolveu no corpo (ex.: "Sua conta já possui acesso a uma empresa."). */
async function readFunctionErrorMessage(error: unknown): Promise<string | null> {
  try {
    const response = (error as { context?: Response })?.context;
    if (!response || typeof response.clone !== 'function') return null;
    const body = await response.clone().json();
    const message = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
    return message.trim() || null;
  } catch {
    return null;
  }
}

export const CheckoutView: React.FC<CheckoutViewProps> = ({
  currentUser,
  selectedPlanId: propPlanId,
  onNavigateToPlans,
  onNavigateToLogin,
  onLogout,
}) => {
  // Identifica o ID do plano (via prop ou sessionStorage temporário)
  const [effectivePlanId] = useState<string>(() => {
    if (propPlanId) return propPlanId;
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return sessionStorage.getItem('nox4_selected_plan_id') || '';
    }
    return '';
  });

  const [plan, setPlan] = useState<Plan | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Forma de pagamento: mensal só cartão; anual Pix à vista ou cartão em 12x
  const [paymentOption, setPaymentOption] = useState<CheckoutPaymentOption>('card_monthly');

  // Formulário - Coluna Esquerda: "DADOS DA EMPRESA"
  const [companyName, setCompanyName] = useState<string>('');
  const [cnpjDisplay, setCnpjDisplay] = useState<string>('');
  const [billingEmail, setBillingEmail] = useState<string>(currentUser?.email || '');
  const [phoneDisplay, setPhoneDisplay] = useState<string>('');

  // Estados de submissão e resposta do checkout
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [checkoutErrorMessage, setCheckoutErrorMessage] = useState<string | null>(null);
  const [formValidationWarning, setFormValidationWarning] = useState<string | null>(null);
  const [checkoutResult, setCheckoutResult] = useState<AsaasStartCheckoutResponse | null>(null);
  const [isPixCopied, setIsPixCopied] = useState<boolean>(false);
  // Aceite do contrato de licença (obrigatório para contratar)
  const [contractAccepted, setContractAccepted] = useState<boolean>(false);

  // Valores limpos para integração com a Edge Function
  const cleanCnpj = cnpjDisplay.replace(/\D/g, '');
  const cleanPhone = phoneDisplay.replace(/\D/g, '');

  // Busca o plano exclusivamente no Supabase para nunca confiar em preço do client
  const loadPlanFromDatabase = async (planId: string) => {
    if (!planId) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const { data, error } = await fetchPlanById(planId);
      if (error) {
        setErrorMessage(formatBillingErrorMessage(error, 'load'));
        setPlan(null);
      } else if (!data) {
        setErrorMessage('O plano selecionado não foi encontrado ou não está mais ativo.');
        setPlan(null);
      } else {
        setPlan(data);
        setPaymentOption(data.billing_cycle === 'yearly' ? 'pix_yearly' : 'card_monthly');
      }
    } catch (err: any) {
      setErrorMessage(formatBillingErrorMessage(err, 'load'));
      setPlan(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!effectivePlanId) {
      // Se não houver ID de plano selecionado, redireciona para a lista de planos
      onNavigateToPlans();
      return;
    }
    loadPlanFromDatabase(effectivePlanId);
  }, [effectivePlanId]);

  // Atualiza email caso o usuário logado mude
  useEffect(() => {
    if (currentUser?.email && !billingEmail) {
      setBillingEmail(currentUser.email);
    }
  }, [currentUser?.email]);

  /**
   * Tratamento amigável de erros da Edge Function
   * Não expõe stack trace, API Key ou dados sensíveis
   */
  const getFriendlyErrorMessage = (rawError: any, responseData?: any): string => {
    const candidate = responseData || rawError;
    return formatBillingErrorMessage(candidate, 'checkout');
  };

  /**
   * CONTINUAR PARA PAGAMENTO:
   * Conecta à Edge Function asaas-start-checkout
   * 
   * Não envia:
   * - preço
   * - base_price
   * - extra_user_price
   * - amount
   * - userId
   * - organizationId
   */
  const handleContinueToPayment = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFormValidationWarning(null);
    setCheckoutErrorMessage(null);

    if (!companyName.trim()) {
      setFormValidationWarning('Por favor, informe a Razão Social ou Nome da Empresa.');
      return;
    }

    if (!billingEmail.trim()) {
      setFormValidationWarning('Por favor, informe o e-mail de cobrança.');
      return;
    }

    if (!isValidCnpj(cleanCnpj)) {
      setFormValidationWarning('Informe um CNPJ válido (14 dígitos). Confira os números: o CNPJ digitado não existe.');
      return;
    }

    if (!contractAccepted) {
      setFormValidationWarning('Para continuar, leia e aceite o Contrato de Licença de Uso do NOX4.');
      return;
    }

    if (isSubmitting) return;

    // 2. AUTENTICAÇÃO
    // A chamada deve usar a sessão Supabase atual do usuário.
    // Se o usuário não estiver autenticado, redirecionar para /login.
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session && !currentUser) {
      if (onNavigateToLogin) {
        onNavigateToLogin();
      } else if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
      return;
    }

    // 3. ESTADO DE PROCESSAMENTO
    setIsSubmitting(true);

    try {
      const planId = plan?.id || effectivePlanId;
      const cpfCnpj = cleanCnpj || cnpjDisplay.trim();
      const phone = cleanPhone || phoneDisplay.trim();

      // 1. CHAMADA DA EDGE FUNCTION
      // O preço e ciclo são determinados exclusivamente pela Edge Function na tabela plans.
      const { data, error } = await supabase.functions.invoke(
        'asaas-start-checkout',
        {
          body: {
            planId,
            companyName: companyName.trim(),
            cpfCnpj,
            billingEmail: billingEmail.trim(),
            phone,
            // Versão do contrato aceita: a Edge Function registra data/hora do aceite
            // e envia o contrato por e-mail quando o pagamento é confirmado.
            acceptedContractVersion: CONTRACT_VERSION,
            // Só a forma de pagamento; o valor sai do banco na Edge Function.
            paymentOption,
          },
        }
      );

      if (error) {
        // Em respostas 4xx/5xx o supabase-js não preenche `data`: o motivo vem no corpo da resposta.
        const serverMessage = await readFunctionErrorMessage(error);
        setCheckoutErrorMessage(serverMessage || getFriendlyErrorMessage(error, data));
        return;
      }

      if (data && data.success === false) {
        setCheckoutErrorMessage(getFriendlyErrorMessage(null, data));
        return;
      }

      if (data && data.success === true) {
        // NÃO criar CIA
        // NÃO entrar no dashboard
        // NÃO marcar assinatura como paga
        setCheckoutResult(data as AsaasStartCheckoutResponse);
      } else {
        setCheckoutErrorMessage('Não foi possível iniciar o pagamento.');
      }
    } catch (err: any) {
      setCheckoutErrorMessage(getFriendlyErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Copia o payload do Pix Copia e Cola para a área de transferência
   */
  const handleCopyPix = async (pixPayload: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pixPayload);
      } else if (typeof document !== 'undefined') {
        const textArea = document.createElement('textarea');
        textArea.value = pixPayload;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setIsPixCopied(true);
      setTimeout(() => {
        setIsPixCopied(false);
      }, 3000);
    } catch (err) {
      console.error('Falha ao copiar código PIX', err);
    }
  };

  // Identificação do ciclo do plano a partir do banco de dados
  const isYearly = plan?.billing_cycle === 'yearly';
  const amounts = planCheckoutAmounts(plan);
  const annualPixPrice = amounts.annualPix;
  const annualCardPrice = amounts.annualCard;
  const installments = amounts.installments;
  const installmentValue = amounts.installmentValue;
  const chargeAmount =
    paymentOption === 'card_monthly' ? amounts.monthly : paymentOption === 'pix_yearly' ? annualPixPrice : annualCardPrice;
  const planLabel = (plan?.name || '').replace(/\s+(Mensal|Anual)$/i, '');
  const isPixResult = checkoutResult?.paymentOption
    ? checkoutResult.paymentOption === 'pix_yearly'
    : Boolean(checkoutResult?.pix?.payload);

  // Depois de gerar a cobrança, confere a cada 5 s se a empresa já foi liberada.
  useEffect(() => {
    if (!checkoutResult?.success || !currentUser?.id) return;
    let stopped = false;
    const timer = setInterval(async () => {
      if (stopped) return;
      try {
        const { data } = await supabase
          .from('organization_members')
          .select('organization_id')
          .eq('user_id', currentUser.id)
          .limit(1);
        if (data && data.length > 0 && typeof window !== 'undefined') {
          stopped = true;
          window.location.href = '/';
        }
      } catch {
        // tenta de novo no próximo ciclo
      }
    }, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [checkoutResult?.success, currentUser?.id]);

  return (
    <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col justify-between relative overflow-x-hidden font-sans">
      {/* Background Glow */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-blue-900/20 via-slate-950 to-slate-950 pointer-events-none" />
      <div className="absolute -top-40 -left-40 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-40 right-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-3xl pointer-events-none" />

      {/* Header */}
      <header className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between border-b border-slate-800/80">
        <div className="flex items-center gap-4">
          <button
            id="btn-checkout-back-to-plans"
            type="button"
            onClick={onNavigateToPlans}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white hover:border-slate-700 transition-all cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Mudar plano</span>
          </button>
          <NoxLogo size="sm" layout="horizontal" theme="dark" showSubtitle={true} />
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400">
            <Lock className="w-3.5 h-3.5 text-emerald-400" />
            <span>Ambiente Seguro</span>
          </div>
          {onLogout && (
            <button
              id="btn-checkout-logout"
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-rose-400 hover:border-rose-500/30 transition-all cursor-pointer"
            >
              Sair
            </button>
          )}
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12 flex-1 flex flex-col justify-center">
        {/* Loading State */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-20 text-slate-400 space-y-3">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-xs">Consultando plano selecionado...</p>
          </div>
        )}

        {/* Error State */}
        {!isLoading && (errorMessage || !plan) && (
          <div className="w-full max-w-md mx-auto bg-slate-900/90 border border-slate-800 rounded-2xl p-8 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-rose-500/20 flex items-center justify-center text-rose-400 mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">Plano indisponível</h3>
              <p className="text-xs text-slate-400">
                {errorMessage || 'O plano selecionado não foi encontrado.'}
              </p>
            </div>
            <button
              id="btn-return-to-plans"
              type="button"
              onClick={onNavigateToPlans}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white transition-all cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Ver todos os planos</span>
            </button>
          </div>
        )}

        {/* Loaded Checkout: Two Columns in Desktop, One in Mobile */}
        {!isLoading && plan && (
          <div className="space-y-6">
            {/* Title */}
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight font-heading">
                Finalizar Contratação
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {checkoutResult?.success
                  ? isPixResult
                    ? 'Pague o Pix para concluir a assinatura.'
                    : 'Pague com o cartão na página segura do Asaas para concluir a assinatura.'
                  : 'Informe os dados da sua empresa e a forma de pagamento.'}
              </p>
            </div>

            {/* Error Message from Edge Function */}
            {checkoutErrorMessage && (
              <div
                id="checkout-error-banner"
                className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-3 shadow-lg"
              >
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-white">Atenção</p>
                  <p className="leading-relaxed">{checkoutErrorMessage}</p>
                </div>
              </div>
            )}

            {/* Validation Warning */}
            {formValidationWarning && (
              <div
                id="checkout-form-warning"
                className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{formValidationWarning}</span>
              </div>
            )}

            {/* Two Column Layout */}
            <form onSubmit={handleContinueToPayment} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* COLUNA ESQUERDA: "DADOS DA EMPRESA" e "FORMA DE PAGAMENTO" (7 colunas em lg) */}
              <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800/90 rounded-2xl p-6 sm:p-7 shadow-xl space-y-5">
                <div className="flex items-center gap-2.5 pb-4 border-b border-slate-800">
                  <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-white tracking-tight">
                      DADOS DA EMPRESA
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Informações fiscais e de contato da sua organização
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {/* Razão Social / Nome da Empresa */}
                  <div>
                    <label htmlFor="company-name" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Razão Social / Nome da Empresa <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="company-name"
                      type="text"
                      required
                      disabled={isSubmitting || !!checkoutResult?.success}
                      placeholder="Ex: Minha Empresa Tecnologia Ltda"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-inner"
                    />
                  </div>

                  {/* CNPJ */}
                  <div>
                    <label htmlFor="company-cnpj" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      CNPJ
                    </label>
                    <input
                      id="company-cnpj"
                      type="text"
                      disabled={isSubmitting || !!checkoutResult?.success}
                      placeholder="00.000.000/0000-00"
                      maxLength={18}
                      value={cnpjDisplay}
                      onChange={(e) => setCnpjDisplay(formatCNPJ(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs font-mono focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-inner"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Apenas números. Formatação automática.
                    </span>
                  </div>

                  {/* E-mail de cobrança */}
                  <div>
                    <label htmlFor="billing-email" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      E-mail de cobrança <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="billing-email"
                      type="email"
                      required
                      disabled={isSubmitting || !!checkoutResult?.success}
                      placeholder="financeiro@empresa.com.br"
                      value={billingEmail}
                      onChange={(e) => setBillingEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-inner"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Iniciado com o seu e-mail de acesso. Você pode alterá-lo se preferir.
                    </span>
                  </div>

                  {/* Telefone */}
                  <div>
                    <label htmlFor="company-phone" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Telefone
                    </label>
                    <input
                      id="company-phone"
                      type="text"
                      disabled={isSubmitting || !!checkoutResult?.success}
                      placeholder="(00) 00000-0000"
                      maxLength={15}
                      value={phoneDisplay}
                      onChange={(e) => setPhoneDisplay(formatPhone(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs font-mono focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-inner"
                    />
                  </div>
                </div>

                {/* FORMA DE PAGAMENTO */}
                <div id="section-payment-method" className="pt-4 border-t border-slate-800 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-white tracking-wider uppercase">
                      FORMA DE PAGAMENTO
                    </label>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {isYearly
                        ? 'No plano anual, pague no Pix à vista ou no cartão em até 12x.'
                        : 'O plano mensal é cobrado todo mês no cartão de crédito.'}
                    </p>
                  </div>

                  {isYearly ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {([
                        {
                          id: 'pix_yearly' as const,
                          icon: <QrCode className="w-4 h-4 text-emerald-400" />,
                          title: 'Pix à vista',
                          price: formatCurrencyBRL(annualPixPrice),
                          note: '2 meses grátis · renova sozinho todo ano',
                        },
                        {
                          id: 'card_12x' as const,
                          icon: <CreditCard className="w-4 h-4 text-blue-400" />,
                          title: `Cartão em ${installments}x`,
                          price: `${installments}x de ${formatCurrencyBRL(installmentValue)}`,
                          note: `Total ${formatCurrencyBRL(annualCardPrice)} · 1 mês grátis`,
                        },
                      ]).map((opt) => (
                        <button
                          key={opt.id}
                          id={opt.id === 'pix_yearly' ? 'btn-payment-method-pix' : 'btn-payment-method-credit-card'}
                          type="button"
                          disabled={isSubmitting || !!checkoutResult?.success}
                          onClick={() => setPaymentOption(opt.id)}
                          aria-pressed={paymentOption === opt.id}
                          className={`flex items-start gap-3 p-3.5 rounded-xl border text-left cursor-pointer transition-all disabled:cursor-not-allowed ${
                            paymentOption === opt.id
                              ? 'bg-blue-950/40 border-blue-500/80 ring-1 ring-blue-500/50 shadow-md'
                              : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div
                            className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              paymentOption === opt.id ? 'border-blue-500' : 'border-slate-600'
                            }`}
                          >
                            {paymentOption === opt.id && <div className="w-2 h-2 rounded-full bg-blue-500" />}
                          </div>
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              {opt.icon}
                              <span className="text-xs font-bold text-white">{opt.title}</span>
                            </div>
                            <div className="text-sm font-extrabold text-white">{opt.price}</div>
                            <div className="text-[11px] text-slate-400">{opt.note}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 p-3.5 rounded-xl border bg-blue-950/40 border-blue-500/80">
                      <CreditCard className="w-4 h-4 text-blue-400 shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-white">Cartão de crédito, cobrança mensal</div>
                        <div className="text-[11px] text-slate-400">
                          Você digita o cartão na página segura do Asaas. As próximas mensalidades saem no mesmo cartão.
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-2 text-[11px] text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Os dados do cartão são digitados no Asaas. O NOX4 não recebe nem guarda o número do cartão.</span>
                </div>
              </div>

              {/* COLUNA DIREITA: resumo antes de gerar a cobrança; pagamento depois */}
              <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800/90 rounded-2xl p-6 sm:p-7 shadow-xl space-y-5">
                {checkoutResult?.success ? (
                  <div className="space-y-5">
                    <div className="flex items-center gap-2.5 pb-4 border-b border-slate-800">
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                        {isPixResult ? <QrCode className="w-4 h-4" /> : <CreditCard className="w-4 h-4" />}
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-white tracking-tight">
                          {isPixResult ? 'PAGAMENTO VIA PIX' : 'PAGAMENTO NO CARTÃO'}
                        </h2>
                        <p className="text-[11px] text-slate-400">Cobrança gerada com sucesso</p>
                      </div>
                    </div>

                    {/* Valor de hoje e próximas cobranças */}
                    <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2 text-xs">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-slate-400">Hoje</span>
                        <span className="text-xl font-extrabold text-white">
                          {checkoutResult.firstPayment?.installments && checkoutResult.firstPayment.installments > 1
                            ? `${checkoutResult.firstPayment.installments}x de ${formatCurrencyBRL(checkoutResult.firstPayment.amount)}`
                            : formatCurrencyBRL(checkoutResult.firstPayment?.amount ?? 0)}
                        </span>
                      </div>
                      {checkoutResult.firstPayment?.installments && checkoutResult.firstPayment.installments > 1 && (
                        <p className="text-[11px] text-slate-400 text-right">
                          Total de {formatCurrencyBRL(checkoutResult.firstPayment.totalAmount ?? 0)} no cartão
                        </p>
                      )}
                      {checkoutResult.firstPayment?.periodEnd && (
                        <p className="text-[11px] text-slate-400">
                          Acesso até {formatDateBR(checkoutResult.firstPayment.periodEnd)}.{' '}
                          {checkoutResult.recurring
                            ? `Depois, ${formatCurrencyBRL(checkoutResult.recurring.amount)} ${
                                checkoutResult.recurring.cycle === 'YEARLY' ? 'por ano' : 'por mês'
                              }, cobrados automaticamente.`
                            : 'Antes de terminar o ano, o NOX4 avisa para você renovar.'}
                        </p>
                      )}
                    </div>

                    {/* Aguardando pagamento */}
                    <div className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span id="checkout-waiting-payment">
                        Aguardando pagamento. Esta tela atualiza sozinha quando o pagamento for confirmado.
                      </span>
                    </div>

                    {/* PIX */}
                    {isPixResult && checkoutResult.pix?.encodedImage && (
                      <div className="flex justify-center">
                        <div className="p-3 bg-white rounded-xl">
                          <img
                            id="pix-qr-code-img"
                            src={`data:image/png;base64,${checkoutResult.pix.encodedImage}`}
                            alt="QR Code Pix"
                            className="w-48 h-48"
                          />
                        </div>
                      </div>
                    )}

                    {isPixResult && checkoutResult.pix?.payload && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label htmlFor="pix-payload-input" className="text-xs font-semibold text-slate-300">
                            Pix Copia e Cola
                          </label>
                          {isPixCopied && (
                            <span id="pix-copied-message" className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Copiado
                            </span>
                          )}
                        </div>
                        <input
                          id="pix-payload-input"
                          type="text"
                          readOnly
                          value={checkoutResult.pix.payload}
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 text-[11px] font-mono"
                        />
                        <button
                          id="btn-copy-pix"
                          type="button"
                          onClick={() => handleCopyPix(checkoutResult.pix!.payload!)}
                          className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Copy className="w-4 h-4" />
                          <span>Copiar código Pix</span>
                        </button>
                      </div>
                    )}

                    {/* CARTÃO: página segura do Asaas */}
                    {!isPixResult && (
                      <div className="space-y-2">
                        <button
                          id="btn-pay-with-card"
                          type="button"
                          disabled={!checkoutResult.invoiceUrl}
                          onClick={() => window.open(checkoutResult.invoiceUrl!, '_blank', 'noopener,noreferrer')}
                          className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <CreditCard className="w-4 h-4" />
                          <span>Pagar com cartão</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <p className="text-[11px] text-slate-400 text-center">
                          Abre a página de pagamento do Asaas numa nova aba. Depois de pagar, volte para esta tela.
                        </p>
                      </div>
                    )}

                    {isPixResult && checkoutResult.invoiceUrl && (
                      <button
                        id="btn-open-invoice"
                        type="button"
                        onClick={() => window.open(checkoutResult.invoiceUrl!, '_blank', 'noopener,noreferrer')}
                        className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>Abrir cobrança</span>
                      </button>
                    )}

                    <div className="pt-2 text-center">
                      <p id="checkout-pix-notice" className="text-[11px] text-slate-400 leading-relaxed">
                        Assim que o pagamento for confirmado, sua empresa é criada e o contrato chega no e-mail de cobrança.
                      </p>
                    </div>

                    <div className="text-center pt-2 border-t border-slate-800">
                      <button
                        id="btn-edit-checkout-data"
                        type="button"
                        onClick={() => {
                          setCheckoutResult(null);
                          setCheckoutErrorMessage(null);
                        }}
                        className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                      >
                        Editar dados ou forma de pagamento
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <div className="flex items-center gap-2.5 pb-4 border-b border-slate-800">
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                        <CreditCard className="w-4 h-4" />
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-white tracking-tight">RESUMO DA ASSINATURA</h2>
                        <p className="text-[11px] text-slate-400">Valores consultados diretamente na base oficial</p>
                      </div>
                    </div>

                    <div className="space-y-3.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Plano</span>
                        <span className="font-bold text-white text-sm">{planLabel}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Ciclo</span>
                        <span className="font-bold text-white">{isYearly ? 'Anual' : 'Mensal'}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Pagamento</span>
                        <span className="font-medium text-slate-200 text-right">
                          {paymentOption === 'card_monthly'
                            ? 'Cartão de crédito, todo mês'
                            : paymentOption === 'pix_yearly'
                              ? 'Pix à vista, uma vez por ano'
                              : `Cartão de crédito em ${installments}x`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Início</span>
                        <span className="font-medium text-slate-200">Hoje, assim que o pagamento for confirmado</span>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-slate-400 flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-blue-400" />
                          Empresas incluídas
                        </span>
                        <span className="font-semibold text-white">
                          {plan.max_organizations} {plan.max_organizations === 1 ? 'empresa' : 'empresas'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-emerald-400" />
                          Usuários
                        </span>
                        <span className="font-semibold text-white">{planUsersLabel(plan).replace('Usuários ilimitados', 'Ilimitados')}</span>
                      </div>
                      {plan.ai_monthly_readings ? (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Leituras com IA</span>
                          <span className="font-semibold text-white">
                            {plan.ai_monthly_readings.toLocaleString('pt-BR')} por mês
                          </span>
                        </div>
                      ) : null}
                      {plan.extra_company_price && plan.max_organizations > 1 ? (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Empresa adicional</span>
                          <span className="font-semibold text-slate-200">{formatCurrencyBRL(plan.extra_company_price)} / mês</span>
                        </div>
                      ) : null}
                    </div>

                    {/* TOTAL */}
                    <div className="pt-4 border-t border-slate-800 space-y-1">
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs uppercase font-bold text-slate-400 tracking-wider">Total hoje</span>
                        <div className="flex items-baseline gap-1">
                          <span id="checkout-total" className="text-2xl font-extrabold text-white">
                            {paymentOption === 'card_12x'
                              ? `${installments}x de ${formatCurrencyBRL(installmentValue)}`
                              : formatCurrencyBRL(chargeAmount)}
                          </span>
                          {paymentOption === 'card_monthly' && <span className="text-[11px] text-slate-400">/ mês</span>}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 text-right">
                        {paymentOption === 'card_monthly'
                          ? 'Cobrança automática todo mês no mesmo cartão.'
                          : paymentOption === 'pix_yearly'
                            ? 'Renova sozinho daqui a 1 ano, com um novo Pix.'
                            : `Total de ${formatCurrencyBRL(annualCardPrice)}. Daqui a 1 ano, o NOX4 avisa para renovar.`}
                      </p>
                    </div>

                    {/* Aceite do contrato */}
                    <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        id="chk-accept-contract"
                        type="checkbox"
                        checked={contractAccepted}
                        onChange={(e) => setContractAccepted(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-0 shrink-0"
                      />
                      <span>
                        Li e aceito o{' '}
                        <a
                          href={CONTRACT_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-400 underline hover:text-blue-300"
                        >
                          Contrato de Licença de Uso do NOX4 (v{CONTRACT_VERSION})
                        </a>
                        . O contrato em PDF sai em nome de{' '}
                        <strong className="text-slate-100">{companyName.trim() || 'sua empresa'}</strong>
                        {cnpjDisplay.trim() ? ` (${cnpjDisplay.trim()})` : ''}, com o plano escolhido, e é enviado para o e-mail de
                        cobrança após a confirmação do pagamento.
                      </span>
                    </label>

                    <div className="pt-2">
                      <button
                        id="btn-continue-to-payment"
                        type="submit"
                        disabled={isSubmitting || isLoading || !contractAccepted}
                        className="w-full py-3.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99] text-white font-bold text-xs uppercase tracking-wider transition-all shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {isSubmitting ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Gerando sua cobrança...</span>
                          </>
                        ) : paymentOption === 'pix_yearly' ? (
                          <>
                            <QrCode className="w-4 h-4" />
                            <span>Gerar Pix</span>
                          </>
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4" />
                            <span>Continuar para o pagamento no cartão</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="text-center pt-2">
                      <p className="text-xs text-slate-400">
                        Para trocar mensal por anual ou vice-versa,{' '}
                        <button
                          type="button"
                          onClick={onNavigateToPlans}
                          className="text-blue-400 hover:text-blue-300 underline font-medium cursor-pointer"
                        >
                          volte para os planos
                        </button>
                        .
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </form>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 text-center text-xs text-slate-500 border-t border-slate-800/80">
        NOX4 CFO • Segurança Financeira e Gestão Corporativa
      </footer>
    </div>
  );
};
