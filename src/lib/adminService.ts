// Painel de administração (System Admin): chamadas às funções admin_* do banco.
// Todas conferem System Admin no Supabase; o front não lê as tabelas direto.
import { supabase } from './supabase';

export interface AdminOverview {
  empresas_total: number;
  empresas_teste: number;
  empresas_novas_30d: number;
  empresas_pagantes: number;
  usuarios_total: number;
  usuarios_novos_30d: number;
  membros_total: number;
  convites_pendentes: number;
  system_admins: number;
  mrr: number;
  mrr_em_atraso: number;
  assinaturas_ativas: number;
  assinaturas_em_atraso: number;
  assinaturas_a_cancelar: number;
  cancelamentos_30d: number;
  mrr_por_plano: Array<{ plano: string; assinaturas: number; mrr: number }>;
  por_forma_pagamento: Record<string, number>;
  empresas_por_mes: Array<{ mes: string; novas: number }>;
  checkouts_30d: Record<string, number>;
  ia_custo_usd_mes: number;
  ia_leituras_mes: number;
  whatsapp_empresas: number;
  whatsapp_numeros: number;
  whatsapp_lancamentos_30d: number;
}

export interface AdminCompanyRow {
  organization_id: string;
  empresa: string;
  documento: string | null;
  segmento: string | null;
  criada_em: string;
  teste: boolean;
  whatsapp: boolean;
  limite_ia_proprio: number | null;
  membros: number;
  dono_nome: string | null;
  dono_email: string | null;
  plano: string | null;
  status: string | null;
  ciclo: string | null;
  forma_pagamento: string | null;
  mensal_equivalente: number | null;
  periodo_fim: string | null;
  atraso_desde: string | null;
  cancela_no_fim: boolean;
  link_fatura: string | null;
  ultimo_lancamento: string | null;
}

export interface AdminMemberRow {
  user_id: string;
  nome: string | null;
  email: string | null;
  papel: string;
  desde: string;
  numeros_whatsapp: number;
}

export interface AdminUserRow {
  user_id: string;
  nome: string | null;
  email: string | null;
  criado_em: string;
  system_admin: boolean;
  empresas: Array<{ empresa: string; papel: string }>;
  numeros_whatsapp: number;
}

export interface AdminSubscriptionRow {
  subscription_id: string;
  organization_id: string;
  empresa: string | null;
  teste: boolean;
  plano: string | null;
  status: string;
  ciclo: string | null;
  forma_pagamento: string | null;
  renovacao: string | null;
  valor_recorrente: number | null;
  mensal_equivalente: number | null;
  inicio_periodo: string | null;
  fim_periodo: string | null;
  atraso_desde: string | null;
  cancela_no_fim: boolean;
  cancelada_em: string | null;
  link_fatura: string | null;
  contrato_versao: string | null;
  contrato_aceito_em: string | null;
  promo: string | null;
  criada_em: string;
}

export interface AdminCheckoutRow {
  checkout_id: string;
  criado_em: string;
  empresa: string | null;
  email: string | null;
  plano: string | null;
  ciclo: string | null;
  forma_pagamento: string | null;
  valor: number | null;
  status: string;
  tipo: string | null;
  promo: string | null;
  link_fatura: string | null;
  empresa_criada: string | null;
}

export interface AdminPlanRow {
  plan_id: string;
  nome: string;
  tier: string | null;
  ciclo: string | null;
  ativo: boolean;
  preco_mensal: number | null;
  preco_anual_pix: number | null;
  preco_anual_cartao: number | null;
  parcelas_cartao: number | null;
  usuarios_ilimitados: boolean;
  usuarios_inclusos: number | null;
  max_empresas: number | null;
  leituras_ia: number | null;
  promo: string | null;
  promo_preco: number | null;
  promo_fim: string | null;
  assinaturas_ativas: number;
}

export interface AdminAuditRow {
  quando: string;
  admin_nome: string;
  acao: string;
  alvo_tipo: string;
  alvo: string;
  detalhes: Record<string, unknown> | null;
}

type Res<T> = { data: T | null; error: string | null };

const MIGRATION_HINT =
  'As funções do painel ainda não existem no banco. Rode a migração 20261215120000_painel_admin.sql no Supabase.';

function friendly(error: any): string {
  const msg = String(error?.message || '');
  if (/admin_[a-z_]+|schema cache|does not exist|Could not find the function/i.test(msg)) return MIGRATION_HINT;
  return msg || 'Não foi possível carregar os dados.';
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<Res<T>> {
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { data: null, error: friendly(error) };
    return { data: data as T, error: null };
  } catch (e) {
    return { data: null, error: friendly(e) };
  }
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export interface AdminHealthRow {
  organization_id: string;
  empresa: string;
  teste: boolean;
  plano: string | null;
  status: string | null;
  mensal_equivalente: number | null;
  ia_custo_usd_mes: number;
  ia_leituras_mes: number;
  cotacao_usd_brl: number | null;
  ultimo_acesso: string | null;
  lancamentos_30d: number;
  whatsapp_lancamentos_30d: number;
  numeros_whatsapp: number;
  membros: number;
  criada_em: string;
}

export interface AdminFunnelRow {
  etapa: 'cadastro_sem_empresa' | 'empresa_sem_assinatura' | 'checkout_nao_pago' | string;
  quando: string;
  nome: string | null;
  email: string | null;
  empresa: string | null;
  detalhe: string | null;
}

export const adminService = {
  overview: () => call<AdminOverview>('admin_painel_resumo'),
  companies: async (): Promise<Res<AdminCompanyRow[]>> => {
    const r = await call<AdminCompanyRow[]>('admin_empresas_lista');
    return { ...r, data: r.data ? r.data.map((c) => ({ ...c, mensal_equivalente: num(c.mensal_equivalente) })) : null };
  },
  members: (organizationId: string) => call<AdminMemberRow[]>('admin_empresa_membros', { p_organization_id: organizationId }),
  users: () => call<AdminUserRow[]>('admin_usuarios_lista'),
  subscriptions: async (): Promise<Res<AdminSubscriptionRow[]>> => {
    const r = await call<AdminSubscriptionRow[]>('admin_assinaturas_lista');
    return {
      ...r,
      data: r.data
        ? r.data.map((s) => ({ ...s, valor_recorrente: num(s.valor_recorrente), mensal_equivalente: num(s.mensal_equivalente) }))
        : null,
    };
  },
  checkouts: async (days = 90): Promise<Res<AdminCheckoutRow[]>> => {
    const r = await call<AdminCheckoutRow[]>('admin_checkouts_lista', { p_dias: days });
    return { ...r, data: r.data ? r.data.map((c) => ({ ...c, valor: num(c.valor) })) : null };
  },
  plans: () => call<AdminPlanRow[]>('admin_planos_lista'),
  audit: (limit = 200) => call<AdminAuditRow[]>('admin_auditoria_lista', { p_limite: limit }),
  setTestAccount: (organizationId: string, test: boolean) =>
    call<null>('admin_definir_conta_teste', { p_organization_id: organizationId, p_teste: test }),
  setWhatsapp: (organizationId: string, enabled: boolean) =>
    call<null>('admin_definir_whatsapp', { p_organization_id: organizationId, p_habilitado: enabled }),
  setPlanActive: (planId: string, active: boolean) =>
    call<null>('admin_definir_plano_ativo', { p_plan_id: planId, p_ativo: active }),
  health: async (): Promise<Res<AdminHealthRow[]>> => {
    const r = await call<AdminHealthRow[]>('admin_clientes_saude');
    return {
      ...r,
      data: r.data
        ? r.data.map((h) => ({
            ...h,
            mensal_equivalente: num(h.mensal_equivalente),
            ia_custo_usd_mes: Number(h.ia_custo_usd_mes || 0),
            cotacao_usd_brl: num(h.cotacao_usd_brl),
          }))
        : null,
    };
  },
  funnel: (days = 90) => call<AdminFunnelRow[]>('admin_funil', { p_dias: days }),
  setUsdRate: (rate: number) => call<null>('admin_definir_cotacao_usd', { p_cotacao: rate }),
  setSystemAdmin: (userId: string, admin: boolean) =>
    call<null>('admin_definir_system_admin', { p_user_id: userId, p_admin: admin }),
};

// ---------------------------------------------------------------------------
// Formatação e exportação
// ---------------------------------------------------------------------------
export const fmtBRL = (v: number | null | undefined) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const fmtInt = (v: number | null | undefined) => Number(v || 0).toLocaleString('pt-BR');

export const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });
};

export const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
};

export const STATUS_LABEL: Record<string, string> = {
  active: 'Ativa',
  trialing: 'Em teste',
  past_due: 'Em atraso',
  suspended: 'Suspensa',
  cancelled: 'Cancelada',
  canceled: 'Cancelada',
  pending: 'Pendente',
  customer_created: 'Cliente criado',
  provisioned: 'Concluído',
  paid: 'Pago',
  failed: 'Falhou',
  expired: 'Expirado',
};

export const PAYMENT_LABEL: Record<string, string> = {
  card_monthly: 'Cartão mensal',
  pix_yearly: 'Pix anual',
  card_12x: 'Cartão 12x',
  monthly: 'Mensal',
  yearly: 'Anual',
};

export const ROLE_LABEL: Record<string, string> = { owner: 'Proprietário', finance: 'Financeiro', viewer: 'Visualizador' };

/** Gera e baixa um CSV (separador ;, compatível com Excel em pt-BR). */
export function downloadCsv(fileName: string, header: string[], rows: Array<Array<string | number | null | undefined>>) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [header, ...rows].map((r) => r.map(esc).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
