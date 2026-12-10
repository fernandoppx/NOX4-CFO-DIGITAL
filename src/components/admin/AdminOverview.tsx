import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle,
  Bot,
  Building2,
  CreditCard,
  MessageCircle,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AdminCompanyRow,
  AdminOverview as Overview,
  PAYMENT_LABEL,
  STATUS_LABEL,
  adminService,
  fmtBRL,
  fmtDate,
  fmtInt,
} from '../../lib/adminService';
import { AdminCard, AdminCardHeader, ErrorNote, KpiCard, ToolbarButton } from './AdminUi';
import { AdminRenewalsSection } from './AdminRenewalsSection';

export type AdminSectionId =
  | 'overview'
  | 'health'
  | 'funnel'
  | 'companies'
  | 'users'
  | 'billing'
  | 'plans'
  | 'ai'
  | 'whatsapp'
  | 'trial'
  | 'audit';

const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
};

const chartTooltip = {
  contentStyle: { background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 11, color: '#e2e8f0' },
  labelStyle: { color: '#94a3b8' },
};

/** Visão geral: indicadores de receita e uso, gráficos e fila de ações. */
export const AdminOverview: React.FC<{ onNavigate: (s: AdminSectionId) => void }> = ({ onNavigate }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [companies, setCompanies] = useState<AdminCompanyRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [o, c] = await Promise.all([adminService.overview(), adminService.companies()]);
    setError(o.error || c.error);
    setData(o.data);
    setCompanies(c.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const overdue = useMemo(
    () => companies.filter((c) => !c.teste && (c.status === 'past_due' || c.status === 'suspended')),
    [companies]
  );
  const cancelling = useMemo(() => companies.filter((c) => !c.teste && c.status === 'active' && c.cancela_no_fim), [companies]);
  const inactive = useMemo(() => {
    const limit = Date.now() - 30 * 86400000;
    return companies.filter(
      (c) => !c.teste && c.status === 'active' && (!c.ultimo_lancamento || Date.parse(c.ultimo_lancamento) < limit)
    );
  }, [companies]);

  if (error && !data) {
    return (
      <AdminCard>
        <ErrorNote text={error} />
      </AdminCard>
    );
  }

  const d = data;
  const churnBase = d ? d.assinaturas_ativas + d.cancelamentos_30d : 0;
  const churn = d && churnBase > 0 ? (d.cancelamentos_30d / churnBase) * 100 : 0;
  const pending = d ? (d.checkouts_30d['pending'] || 0) + (d.checkouts_30d['customer_created'] || 0) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          Números reais do banco. Empresas marcadas como teste ficam fora de receita, MRR e churn.
        </p>
        <ToolbarButton onClick={load} disabled={loading} icon="refresh" spinning={loading}>
          Atualizar
        </ToolbarButton>
      </div>

      {/* Receita */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="MRR (receita recorrente mensal)"
          value={d ? fmtBRL(d.mrr) : '—'}
          hint={d ? `ARR ${fmtBRL(d.mrr * 12)} · anual conta 1/12 por mês` : undefined}
          icon={<TrendingUp className="w-4 h-4 text-emerald-400" />}
          tone="good"
          onClick={() => onNavigate('billing')}
        />
        <KpiCard
          label="Clientes pagantes"
          value={d ? fmtInt(d.empresas_pagantes) : '—'}
          hint={d ? `${fmtInt(d.assinaturas_ativas)} assinaturas ativas` : undefined}
          icon={<CreditCard className="w-4 h-4 text-blue-400" />}
          onClick={() => onNavigate('companies')}
        />
        <KpiCard
          label="Em atraso"
          value={d ? fmtInt(d.assinaturas_em_atraso) : '—'}
          hint={d ? `${fmtBRL(d.mrr_em_atraso)}/mês em risco` : undefined}
          icon={<AlertTriangle className="w-4 h-4 text-amber-400" />}
          tone={d && d.assinaturas_em_atraso > 0 ? 'warn' : 'default'}
          onClick={() => onNavigate('billing')}
        />
        <KpiCard
          label="Churn (30 dias)"
          value={d ? `${churn.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}
          hint={d ? `${fmtInt(d.cancelamentos_30d)} cancelamento(s) · ${fmtInt(d.assinaturas_a_cancelar)} a cancelar no fim do período` : undefined}
          icon={<TrendingDown className="w-4 h-4 text-rose-400" />}
          tone={churn > 5 ? 'bad' : 'default'}
        />
      </div>

      {/* Base e uso */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Empresas"
          value={d ? fmtInt(d.empresas_total) : '—'}
          hint={d ? `${fmtInt(d.empresas_novas_30d)} novas em 30 dias · ${fmtInt(d.empresas_teste)} de teste` : undefined}
          icon={<Building2 className="w-4 h-4 text-blue-400" />}
          onClick={() => onNavigate('companies')}
        />
        <KpiCard
          label="Usuários"
          value={d ? fmtInt(d.usuarios_total) : '—'}
          hint={d ? `${fmtInt(d.usuarios_novos_30d)} novos em 30 dias · ${fmtInt(d.convites_pendentes)} convite(s) pendente(s)` : undefined}
          icon={<Users className="w-4 h-4 text-emerald-400" />}
          onClick={() => onNavigate('users')}
        />
        <KpiCard
          label="IA no mês"
          value={d ? `US$ ${Number(d.ia_custo_usd_mes).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}` : '—'}
          hint={d ? `${fmtInt(d.ia_leituras_mes)} leituras (custo estimado)` : undefined}
          icon={<Bot className="w-4 h-4 text-purple-400" />}
          onClick={() => onNavigate('ai')}
        />
        <KpiCard
          label="WhatsApp"
          value={d ? fmtInt(d.whatsapp_numeros) : '—'}
          hint={d ? `números vinculados · ${fmtInt(d.whatsapp_empresas)} empresa(s) · ${fmtInt(d.whatsapp_lancamentos_30d)} lançamento(s) em 30 dias` : undefined}
          icon={<MessageCircle className="w-4 h-4 text-emerald-400" />}
          onClick={() => onNavigate('whatsapp')}
        />
      </div>

      {/* Gráficos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AdminCard>
          <AdminCardHeader icon={<UserPlus className="w-4 h-4 text-blue-400" />} title="Novas empresas por mês" subtitle="Últimos 6 meses" />
          <div className="h-56 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(d?.empresas_por_mes || []).map((m) => ({ ...m, label: monthLabel(m.mes) }))}>
                <CartesianGrid stroke="#1e293b" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} width={28} />
                <Tooltip {...chartTooltip} formatter={(v: any) => [v, 'Novas empresas']} />
                <Bar dataKey="novas" fill="#60a5fa" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </AdminCard>
        <AdminCard>
          <AdminCardHeader icon={<TrendingUp className="w-4 h-4 text-emerald-400" />} title="MRR por plano" subtitle="Assinaturas ativas, sem empresas de teste" />
          <div className="h-56 p-3">
            {d && d.mrr_por_plano.length === 0 ? (
              <p className="text-xs text-slate-500 p-4">Nenhuma assinatura ativa ainda.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(d?.mrr_por_plano || []).map((p) => ({ ...p, mrr: Number(p.mrr) }))} layout="vertical">
                  <CartesianGrid stroke="#1e293b" horizontal={false} />
                  <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtBRL(v).replace(',00', '')} />
                  <YAxis type="category" dataKey="plano" tick={{ fill: '#cbd5e1', fontSize: 11 }} axisLine={false} tickLine={false} width={90} />
                  <Tooltip {...chartTooltip} formatter={(v: any, _n: any, item: any) => [`${fmtBRL(v)} · ${item?.payload?.assinaturas} assinatura(s)`, 'MRR']} />
                  <Bar dataKey="mrr" fill="#34d399" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </AdminCard>
      </div>

      {/* Fila de ação */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <AdminCard>
          <AdminCardHeader
            icon={<AlertTriangle className="w-4 h-4 text-amber-400" />}
            title={`Pagamentos em atraso (${overdue.length})`}
            subtitle="Acesso bloqueia 7 dias após o atraso"
          />
          <ul className="divide-y divide-slate-800 text-xs max-h-64 overflow-auto">
            {overdue.length === 0 ? (
              <li className="p-4 text-slate-500">Nenhum atraso.</li>
            ) : (
              overdue.map((c) => (
                <li key={c.organization_id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-200 truncate">{c.empresa}</p>
                    <p className="text-slate-500">
                      {STATUS_LABEL[c.status || ''] || c.status} desde {fmtDate(c.atraso_desde)} · {fmtBRL(c.mensal_equivalente)}/mês
                    </p>
                  </div>
                  {c.link_fatura && (
                    <a href={c.link_fatura} target="_blank" rel="noreferrer" className="text-purple-300 underline shrink-0">
                      Fatura
                    </a>
                  )}
                </li>
              ))
            )}
          </ul>
        </AdminCard>
        <AdminCard>
          <AdminCardHeader
            icon={<TrendingDown className="w-4 h-4 text-rose-400" />}
            title={`Cancelam no fim do período (${cancelling.length})`}
            subtitle="Oportunidade de retenção"
          />
          <ul className="divide-y divide-slate-800 text-xs max-h-64 overflow-auto">
            {cancelling.length === 0 ? (
              <li className="p-4 text-slate-500">Nenhum cancelamento agendado.</li>
            ) : (
              cancelling.map((c) => (
                <li key={c.organization_id} className="p-3">
                  <p className="font-semibold text-slate-200 truncate">{c.empresa}</p>
                  <p className="text-slate-500">
                    Termina em {fmtDate(c.periodo_fim)} · {c.dono_email || c.dono_nome || 'sem contato'}
                  </p>
                </li>
              ))
            )}
          </ul>
        </AdminCard>
        <AdminCard>
          <AdminCardHeader
            icon={<Users className="w-4 h-4 text-slate-400" />}
            title={`Pagantes sem lançar há 30 dias (${inactive.length})`}
            subtitle="Risco de cancelamento por falta de uso"
          />
          <ul className="divide-y divide-slate-800 text-xs max-h-64 overflow-auto">
            {inactive.length === 0 ? (
              <li className="p-4 text-slate-500">Todos os pagantes lançaram nos últimos 30 dias.</li>
            ) : (
              inactive.map((c) => (
                <li key={c.organization_id} className="p-3">
                  <p className="font-semibold text-slate-200 truncate">{c.empresa}</p>
                  <p className="text-slate-500">
                    Último lançamento: {fmtDate(c.ultimo_lancamento)} · {c.dono_email || c.dono_nome || 'sem contato'}
                  </p>
                </li>
              ))
            )}
          </ul>
        </AdminCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AdminCard>
          <AdminCardHeader icon={<CreditCard className="w-4 h-4 text-blue-400" />} title="Checkouts nos últimos 30 dias" />
          <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {d && Object.keys(d.checkouts_30d).length === 0 && <p className="text-slate-500">Nenhum checkout.</p>}
            {d &&
              Object.entries(d.checkouts_30d).map(([k, v]) => (
                <div key={k} className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <p className="text-slate-400">{STATUS_LABEL[k] || k}</p>
                  <p className="text-lg font-bold text-white">{fmtInt(Number(v))}</p>
                </div>
              ))}
          </div>
          {pending > 0 && (
            <p className="px-4 pb-4 text-[11px] text-amber-300">
              {pending} checkout(s) iniciados e não pagos: vale contato comercial.{' '}
              <button type="button" className="underline cursor-pointer" onClick={() => onNavigate('billing')}>
                Ver lista
              </button>
            </p>
          )}
        </AdminCard>
        <AdminCard>
          <AdminCardHeader icon={<CreditCard className="w-4 h-4 text-emerald-400" />} title="Pagantes por forma de pagamento" />
          <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {d && Object.keys(d.por_forma_pagamento).length === 0 && <p className="text-slate-500">Nenhum pagante.</p>}
            {d &&
              Object.entries(d.por_forma_pagamento).map(([k, v]) => (
                <div key={k} className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                  <p className="text-slate-400">{PAYMENT_LABEL[k] || k}</p>
                  <p className="text-lg font-bold text-white">{fmtInt(Number(v))}</p>
                </div>
              ))}
          </div>
        </AdminCard>
      </div>

      <AdminRenewalsSection />
    </div>
  );
};
