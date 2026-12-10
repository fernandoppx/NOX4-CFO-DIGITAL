import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { HeartPulse } from 'lucide-react';
import { AdminHealthRow, adminService, downloadCsv, fmtBRL, fmtDate, fmtInt } from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, KpiCard, StatusBadge, TableShell, Th, ToolbarButton } from './AdminUi';

const DAY = 24 * 60 * 60 * 1000;
const fmtUSD = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Dias sem acesso -> sinal de risco de cancelamento. */
function riskOf(h: AdminHealthRow, now: number): { label: string; tone: string } {
  const days = h.ultimo_acesso ? Math.floor((now - new Date(h.ultimo_acesso).getTime()) / DAY) : null;
  if (days === null) return { label: 'nunca acessou', tone: 'text-rose-300' };
  if (days > 14) return { label: `${days} dias sem acesso`, tone: 'text-rose-300' };
  if (days > 7 || h.lancamentos_30d === 0) return { label: days > 7 ? `${days} dias sem acesso` : 'sem lançamentos em 30 dias', tone: 'text-amber-300' };
  return { label: 'ativo', tone: 'text-emerald-300' };
}

/** Saúde de cada cliente: quanto paga, quanto custa de IA e se está usando. */
export const AdminHealth: React.FC = () => {
  const [rows, setRows] = useState<AdminHealthRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rateInput, setRateInput] = useState('');
  const [hideTests, setHideTests] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.health();
    setError(r.error);
    setRows(r.data || []);
    const rate = r.data?.[0]?.cotacao_usd_brl;
    if (rate) setRateInput(String(rate).replace('.', ','));
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rate = rows[0]?.cotacao_usd_brl ?? null;
  const now = Date.now();
  const list = useMemo(() => rows.filter((r) => !hideTests || !r.teste), [rows, hideTests]);
  const totalUsd = list.reduce((s, r) => s + r.ia_custo_usd_mes, 0);
  const revenue = list.reduce((s, r) => s + (r.status === 'active' || r.status === 'trialing' ? r.mensal_equivalente || 0 : 0), 0);
  const atRisk = list.filter((r) => riskOf(r, now).tone !== 'text-emerald-300').length;

  const saveRate = async () => {
    const v = Number(rateInput.replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0) return setError('Informe a cotação do dólar, por exemplo 5,40.');
    const r = await adminService.setUsdRate(v);
    if (r.error) return setError(r.error);
    load();
  };

  const brl = (usd: number) => (rate ? fmtBRL(usd * rate) : fmtUSD(usd));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label="Custo de IA no mês" value={brl(totalUsd)} hint={rate ? `${fmtUSD(totalUsd)} · cotação ${String(rate).replace('.', ',')}` : 'Informe a cotação para ver em R$'} />
        <KpiCard label="Receita mensal (ativos)" value={fmtBRL(revenue)} />
        <KpiCard
          label="IA sobre a receita"
          value={rate && revenue ? `${((totalUsd * rate * 100) / revenue).toFixed(1).replace('.', ',')}%` : '—'}
          tone={rate && revenue && (totalUsd * rate) / revenue > 0.2 ? 'warn' : 'default'}
        />
        <KpiCard label="Clientes em risco" value={fmtInt(atRisk)} hint="sem acesso há 7+ dias ou sem lançamentos" tone={atRisk ? 'warn' : 'good'} />
      </div>

      <AdminCard id="admin-health">
        <AdminCardHeader
          icon={<HeartPulse className="w-4 h-4 text-slate-300" />}
          title="Saúde dos clientes"
          subtitle="Custo de IA do mês atual (leituras de comprovante e lançamentos, inclusive WhatsApp), último acesso de qualquer membro e lançamentos nos últimos 30 dias."
          actions={
            <>
              <label className="flex items-center gap-1 text-xs text-slate-400">
                US$ 1 = R$
                <input
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  placeholder="5,40"
                  className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </label>
              <ToolbarButton onClick={saveRate}>Salvar cotação</ToolbarButton>
              <label className="flex items-center gap-1 text-xs text-slate-400">
                <input type="checkbox" checked={hideTests} onChange={(e) => setHideTests(e.target.checked)} /> ocultar testes
              </label>
              <ToolbarButton
                icon="download"
                disabled={!list.length}
                onClick={() =>
                  downloadCsv(
                    `nox4-saude-clientes-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['Empresa', 'Plano', 'Status', 'Mensal (R$)', 'IA no mês (US$)', 'IA no mês (R$)', 'Leituras', 'Último acesso', 'Lançamentos 30d', 'WhatsApp 30d', 'Membros'],
                    list.map((r) => [r.empresa, r.plano, r.status, r.mensal_equivalente, r.ia_custo_usd_mes, rate ? r.ia_custo_usd_mes * rate : '', r.ia_leituras_mes, fmtDate(r.ultimo_acesso), r.lancamentos_30d, r.whatsapp_lancamentos_30d, r.membros])
                  )
                }
              >
                CSV
              </ToolbarButton>
              <ToolbarButton icon="refresh" onClick={load} disabled={loading}>
                Atualizar
              </ToolbarButton>
            </>
          }
        />
        {error && <ErrorNote text={error} />}
        <TableShell
          head={
            <>
              <Th>Empresa</Th>
              <Th>Plano</Th>
              <Th right>Paga/mês</Th>
              <Th right>IA no mês</Th>
              <Th right>Margem após IA</Th>
              <Th right>Leituras</Th>
              <Th>Último acesso</Th>
              <Th right>Lanç. 30d</Th>
              <Th right>WhatsApp 30d</Th>
              <Th>Sinal</Th>
            </>
          }
        >
          {!loading && !list.length && <EmptyRow colSpan={10} text="Nenhuma empresa." />}
          {list.map((r) => {
            const risk = riskOf(r, now);
            const pays = r.status === 'active' || r.status === 'trialing' ? r.mensal_equivalente || 0 : 0;
            return (
              <tr key={r.organization_id}>
                <td className="px-3 py-2 text-slate-100">
                  {r.empresa}
                  {r.teste && <span className="ml-1 text-[10px] text-slate-500">(teste)</span>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1">
                    {r.plano || '—'} <StatusBadge status={r.status} />
                  </div>
                </td>
                <td className="px-3 py-2 text-right">{pays ? fmtBRL(pays) : '—'}</td>
                <td className="px-3 py-2 text-right">{brl(r.ia_custo_usd_mes)}</td>
                <td className="px-3 py-2 text-right">{rate && pays ? fmtBRL(pays - r.ia_custo_usd_mes * rate) : '—'}</td>
                <td className="px-3 py-2 text-right">{fmtInt(r.ia_leituras_mes)}</td>
                <td className="px-3 py-2">{r.ultimo_acesso ? fmtDate(r.ultimo_acesso) : '—'}</td>
                <td className="px-3 py-2 text-right">{fmtInt(r.lancamentos_30d)}</td>
                <td className="px-3 py-2 text-right">{fmtInt(r.whatsapp_lancamentos_30d)}</td>
                <td className={`px-3 py-2 whitespace-nowrap ${risk.tone}`}>{risk.label}</td>
              </tr>
            );
          })}
        </TableShell>
      </AdminCard>
    </div>
  );
};
