import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CreditCard, ExternalLink, ShoppingCart } from 'lucide-react';
import {
  AdminCheckoutRow,
  AdminSubscriptionRow,
  PAYMENT_LABEL,
  adminService,
  downloadCsv,
  fmtBRL,
  fmtDate,
  fmtDateTime,
} from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, SearchBox, SelectFilter, StatusBadge, TableShell, Th, ToolbarButton } from './AdminUi';

const money = (v: number | null) => (v === null || v === undefined ? '—' : fmtBRL(v));

/** Assinaturas (Asaas) e checkouts: situação, valores, faturas e contrato. Somente leitura. */
export const AdminBilling: React.FC = () => {
  const [tab, setTab] = useState<'subs' | 'checkouts'>('subs');
  const [subs, setSubs] = useState<AdminSubscriptionRow[]>([]);
  const [checkouts, setCheckouts] = useState<AdminCheckoutRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [hideTest, setHideTest] = useState(true);
  const [days, setDays] = useState('90');

  const load = useCallback(async () => {
    setLoading(true);
    const [s, c] = await Promise.all([adminService.subscriptions(), adminService.checkouts(Number(days) || 90)]);
    setError(s.error || c.error);
    setSubs(s.data || []);
    setCheckouts(c.data || []);
    setLoading(false);
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const q = search.trim().toLowerCase();
  const subsVisible = useMemo(
    () =>
      subs.filter(
        (s) =>
          (!hideTest || !s.teste) &&
          (status === 'all' || s.status === status || (status === 'cancelling' && s.cancela_no_fim && s.status === 'active')) &&
          (!q || [s.empresa, s.plano, s.promo].join(' ').toLowerCase().includes(q))
      ),
    [subs, hideTest, status, q]
  );
  const checkoutsVisible = useMemo(
    () =>
      checkouts.filter(
        (c) => (status === 'all' || c.status === status) && (!q || [c.empresa, c.email, c.plano, c.empresa_criada].join(' ').toLowerCase().includes(q))
      ),
    [checkouts, status, q]
  );

  const statusOptions =
    tab === 'subs'
      ? [
          { value: 'all', label: 'Todas as situações' },
          { value: 'active', label: 'Ativas' },
          { value: 'cancelling', label: 'Cancelando no fim' },
          { value: 'past_due', label: 'Em atraso' },
          { value: 'suspended', label: 'Suspensas' },
          { value: 'cancelled', label: 'Canceladas' },
        ]
      : [
          { value: 'all', label: 'Todas as situações' },
          { value: 'pending', label: 'Pendentes' },
          { value: 'customer_created', label: 'Cliente criado' },
          { value: 'provisioned', label: 'Concluídos' },
        ];

  const exportCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (tab === 'subs') {
      downloadCsv(
        `nox4-assinaturas-${today}.csv`,
        ['Empresa', 'Teste', 'Plano', 'Situação', 'Ciclo', 'Forma de pagamento', 'Renovação', 'Valor recorrente', 'Mensal equivalente', 'Início do período', 'Fim do período', 'Atraso desde', 'Cancela no fim', 'Cancelada em', 'Contrato', 'Aceite', 'Promoção', 'Criada em'],
        subsVisible.map((s) => [
          s.empresa, s.teste ? 'sim' : 'não', s.plano, s.status, s.ciclo, s.forma_pagamento, s.renovacao,
          s.valor_recorrente, s.mensal_equivalente === null ? '' : Number(s.mensal_equivalente).toFixed(2), fmtDate(s.inicio_periodo),
          fmtDate(s.fim_periodo), fmtDate(s.atraso_desde), s.cancela_no_fim ? 'sim' : 'não', fmtDate(s.cancelada_em),
          s.contrato_versao, fmtDateTime(s.contrato_aceito_em), s.promo, fmtDate(s.criada_em),
        ])
      );
    } else {
      downloadCsv(
        `nox4-checkouts-${today}.csv`,
        ['Data', 'Empresa informada', 'E-mail', 'Plano', 'Ciclo', 'Forma de pagamento', 'Valor', 'Situação', 'Tipo', 'Promoção', 'Empresa criada'],
        checkoutsVisible.map((c) => [
          fmtDateTime(c.criado_em), c.empresa, c.email, c.plano, c.ciclo, c.forma_pagamento, c.valor, c.status, c.tipo, c.promo, c.empresa_criada,
        ])
      );
    }
  };

  return (
    <AdminCard id="admin-billing">
      <AdminCardHeader
        icon={tab === 'subs' ? <CreditCard className="w-4 h-4 text-blue-400" /> : <ShoppingCart className="w-4 h-4 text-blue-400" />}
        title={tab === 'subs' ? `Assinaturas (${subsVisible.length})` : `Checkouts (${checkoutsVisible.length})`}
        subtitle="Cobranças e cancelamentos são feitos no Asaas; aqui é o espelho do que o NOX4 registrou."
        actions={
          <>
            <div className="flex rounded-lg border border-slate-700 overflow-hidden text-xs">
              {(['subs', 'checkouts'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTab(t);
                    setStatus('all');
                  }}
                  className={`px-3 py-1.5 cursor-pointer ${tab === t ? 'bg-purple-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
                >
                  {t === 'subs' ? 'Assinaturas' : 'Checkouts'}
                </button>
              ))}
            </div>
            <SearchBox value={search} onChange={setSearch} placeholder={tab === 'subs' ? 'Empresa ou plano' : 'Empresa, e-mail ou plano'} />
            <SelectFilter value={status} onChange={setStatus} options={statusOptions} label="Filtrar por situação" />
            {tab === 'subs' ? (
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                <input type="checkbox" checked={hideTest} onChange={(e) => setHideTest(e.target.checked)} />
                Ocultar contas de teste
              </label>
            ) : (
              <SelectFilter
                value={days}
                onChange={setDays}
                label="Período"
                options={[
                  { value: '30', label: 'Últimos 30 dias' },
                  { value: '90', label: 'Últimos 90 dias' },
                  { value: '365', label: 'Últimos 12 meses' },
                ]}
              />
            )}
            <ToolbarButton onClick={exportCsv} icon="download">
              CSV
            </ToolbarButton>
            <ToolbarButton onClick={load} icon="refresh" spinning={loading} disabled={loading}>
              Atualizar
            </ToolbarButton>
          </>
        }
      />
      {error ? (
        <ErrorNote text={error} />
      ) : tab === 'subs' ? (
        <TableShell
          head={
            <>
              <Th>Empresa</Th>
              <Th>Plano</Th>
              <Th>Situação</Th>
              <Th>Pagamento</Th>
              <Th right>Valor</Th>
              <Th right>Mensal</Th>
              <Th>Período</Th>
              <Th>Contrato</Th>
              <Th>Fatura</Th>
            </>
          }
        >
          {loading && subs.length === 0 ? (
            <EmptyRow colSpan={9} text="Carregando..." />
          ) : subsVisible.length === 0 ? (
            <EmptyRow colSpan={9} text="Nenhuma assinatura com esses filtros." />
          ) : (
            subsVisible.map((s) => (
              <tr key={s.subscription_id} className="hover:bg-slate-800/40">
                <td className="px-3 py-2">
                  <p className="font-semibold text-slate-100">{s.empresa || '—'}</p>
                  <p className="text-[10px] text-slate-500">
                    criada {fmtDate(s.criada_em)}
                    {s.teste ? ' · teste' : ''}
                  </p>
                </td>
                <td className="px-3 py-2 capitalize">
                  {s.plano || '—'}
                  {s.promo && <p className="text-[10px] text-purple-300 normal-case">{s.promo}</p>}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge status={s.status} />
                  {s.cancela_no_fim && s.status === 'active' && <p className="text-[10px] text-rose-300 mt-0.5">cancela no fim</p>}
                  {s.atraso_desde && <p className="text-[10px] text-amber-300 mt-0.5">atraso desde {fmtDate(s.atraso_desde)}</p>}
                  {s.cancelada_em && <p className="text-[10px] text-slate-500 mt-0.5">cancelada {fmtDate(s.cancelada_em)}</p>}
                </td>
                <td className="px-3 py-2">
                  {s.forma_pagamento ? PAYMENT_LABEL[s.forma_pagamento] || s.forma_pagamento : PAYMENT_LABEL[s.ciclo || ''] || s.ciclo || '—'}
                  {s.renovacao === 'manual' && <p className="text-[10px] text-slate-500">renovação manual</p>}
                </td>
                <td className="px-3 py-2 text-right">{money(s.valor_recorrente)}</td>
                <td className="px-3 py-2 text-right">{money(s.mensal_equivalente)}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {fmtDate(s.inicio_periodo)} → {fmtDate(s.fim_periodo)}
                </td>
                <td className="px-3 py-2">
                  {s.contrato_versao ? (
                    <>
                      <p>v{s.contrato_versao}</p>
                      <p className="text-[10px] text-slate-500">{fmtDateTime(s.contrato_aceito_em)}</p>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-3 py-2">
                  {s.link_fatura ? (
                    <a href={s.link_fatura} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-purple-300 underline">
                      Abrir <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))
          )}
        </TableShell>
      ) : (
        <TableShell
          head={
            <>
              <Th>Data</Th>
              <Th>Empresa / e-mail</Th>
              <Th>Plano</Th>
              <Th>Pagamento</Th>
              <Th right>Valor</Th>
              <Th>Situação</Th>
              <Th>Empresa criada</Th>
              <Th>Fatura</Th>
            </>
          }
        >
          {loading && checkouts.length === 0 ? (
            <EmptyRow colSpan={8} text="Carregando..." />
          ) : checkoutsVisible.length === 0 ? (
            <EmptyRow colSpan={8} text="Nenhum checkout no período." />
          ) : (
            checkoutsVisible.map((c) => (
              <tr key={c.checkout_id} className="hover:bg-slate-800/40">
                <td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(c.criado_em)}</td>
                <td className="px-3 py-2">
                  <p className="font-semibold text-slate-100">{c.empresa || '—'}</p>
                  <p className="text-[10px] text-slate-500">{c.email || ''}</p>
                </td>
                <td className="px-3 py-2 capitalize">
                  {c.plano || '—'}
                  {c.tipo && c.tipo !== 'new' && <p className="text-[10px] text-slate-500 normal-case">{c.tipo === 'renewal' ? 'renovação' : c.tipo}</p>}
                  {c.promo && <p className="text-[10px] text-purple-300 normal-case">{c.promo}</p>}
                </td>
                <td className="px-3 py-2">{c.forma_pagamento ? PAYMENT_LABEL[c.forma_pagamento] || c.forma_pagamento : PAYMENT_LABEL[c.ciclo || ''] || c.ciclo || '—'}</td>
                <td className="px-3 py-2 text-right">{money(c.valor)}</td>
                <td className="px-3 py-2">
                  <StatusBadge status={c.status} />
                </td>
                <td className="px-3 py-2">{c.empresa_criada || '—'}</td>
                <td className="px-3 py-2">
                  {c.link_fatura ? (
                    <a href={c.link_fatura} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-purple-300 underline">
                      Abrir <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))
          )}
        </TableShell>
      )}
    </AdminCard>
  );
};
