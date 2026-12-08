import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gauge, RefreshCw, Save, RotateCcw } from 'lucide-react';
import { supabase } from '../../lib/supabase';

/**
 * Consumo de IA por empresa (somente System Admin).
 * - Ciclo atual: leituras usadas, limite, renovação, custo estimado e limite próprio editável.
 * - Por mês: leituras, chamadas de reserva e custo estimado, para acompanhar a margem.
 * Os dados vêm das funções admin_ia_franquias e admin_ia_uso_mensal (checam System Admin no banco).
 */

interface FranchiseRow {
  organization_id: string;
  empresa: string;
  teste: boolean;
  limite_proprio: number | null;
  limite: number | null;
  usadas: number;
  plano: string;
  inicio_ciclo: string;
  proximo_ciclo: string;
  custo_usd_ciclo: number;
}

interface MonthlyRow {
  organization_id: string;
  empresa: string;
  mes: string;
  leituras: number;
  chamadas: number;
  chamadas_reserva: number;
  custo_usd: number;
}

const FX_STORAGE_KEY = 'nox4.admin.usdBrl';
const DEFAULT_FX = 5.5;

const fmtInt = (v: number) => Number(v || 0).toLocaleString('pt-BR');
const fmtUsd = (v: number) =>
  `US$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const fmtBrl = (v: number) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
};
const fmtMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

const PLAN_LABEL: Record<string, string> = {
  essencial: 'Essencial',
  profissional: 'Profissional',
  grupo: 'Grupo',
  teste: 'Teste',
  interno: 'Interno',
};

function readFx(): number {
  try {
    const v = Number(localStorage.getItem(FX_STORAGE_KEY));
    return v > 0 ? v : DEFAULT_FX;
  } catch {
    return DEFAULT_FX;
  }
}

export const AiUsageAdminSection: React.FC = () => {
  const [franchises, setFranchises] = useState<FranchiseRow[]>([]);
  const [monthly, setMonthly] = useState<MonthlyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fx, setFx] = useState<number>(readFx);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rowMessage, setRowMessage] = useState<{ id: string; type: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [fRes, mRes] = await Promise.all([
      supabase.rpc('admin_ia_franquias'),
      supabase.rpc('admin_ia_uso_mensal', { p_meses: 6 }),
    ]);
    if (fRes.error || mRes.error) {
      const msg = (fRes.error || mRes.error)?.message || '';
      setError(
        msg.includes('admin_ia_')
          ? 'As funções de consumo ainda não existem no banco. Rode a migração 20261208120000_franquia_ia_ciclo_e_limite.sql no Supabase.'
          : msg || 'Não foi possível carregar o consumo de IA.'
      );
      setLoading(false);
      return;
    }
    setFranchises(((fRes.data || []) as FranchiseRow[]).map((r) => ({ ...r, custo_usd_ciclo: Number(r.custo_usd_ciclo || 0) })));
    setMonthly(((mRes.data || []) as MonthlyRow[]).map((r) => ({ ...r, custo_usd: Number(r.custo_usd || 0) })));
    setDrafts({});
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateFx = (raw: string) => {
    const v = Number(raw.replace(',', '.'));
    if (!(v > 0)) return;
    setFx(v);
    try {
      localStorage.setItem(FX_STORAGE_KEY, String(v));
    } catch {
      // preferência local; sem problema se não salvar
    }
  };

  const saveLimit = async (orgId: string, value: number | null) => {
    setSavingId(orgId);
    setRowMessage(null);
    const { error: rpcError } = await supabase.rpc('admin_definir_limite_ia', {
      p_organization_id: orgId,
      p_limite: value,
    });
    setSavingId(null);
    if (rpcError) {
      setRowMessage({ id: orgId, type: 'error', text: rpcError.message });
      return;
    }
    setRowMessage({ id: orgId, type: 'ok', text: value === null ? 'Voltou ao limite do plano.' : 'Limite salvo.' });
    await load();
  };

  const monthTotals = useMemo(() => {
    const map = new Map<string, { leituras: number; custo: number }>();
    for (const r of monthly) {
      const t = map.get(r.mes) || { leituras: 0, custo: 0 };
      t.leituras += r.leituras;
      t.custo += r.custo_usd;
      map.set(r.mes, t);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [monthly]);

  return (
    <div id="admin-ai-usage" className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <Gauge className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-white">Consumo de IA por empresa</h3>
            <p className="text-xs text-slate-400">
              Leituras e custo estimado do Assistente. O custo vem dos tokens de cada chamada; o valor oficial fica no Console
              do Claude.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <span>Câmbio US$ → R$</span>
            <input
              type="number"
              step="0.01"
              min={0.01}
              defaultValue={fx}
              onBlur={(e) => updateFx(e.target.value)}
              className="w-20 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-purple-500"
              title="Ajuste para o câmbio do dia. Usado só para a estimativa em reais."
            />
          </label>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {error ? (
        <p className="p-4 text-xs text-rose-400" role="alert">
          {error}
        </p>
      ) : (
        <>
          {/* Ciclo atual */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="text-left px-4 py-2 font-semibold">Empresa</th>
                  <th className="text-left px-3 py-2 font-semibold">Plano</th>
                  <th className="text-right px-3 py-2 font-semibold">Leituras no ciclo</th>
                  <th className="text-left px-3 py-2 font-semibold">Renova em</th>
                  <th className="text-right px-3 py-2 font-semibold">Custo no ciclo</th>
                  <th className="text-left px-3 py-2 font-semibold">Limite próprio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {loading && franchises.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-4 text-slate-500">
                      Carregando...
                    </td>
                  </tr>
                ) : (
                  franchises.map((r) => {
                    const pct = r.limite && r.limite > 0 ? r.usadas / r.limite : 0;
                    const tone = r.limite === null ? 'text-slate-300' : pct >= 1 ? 'text-rose-400' : pct >= 0.8 ? 'text-amber-400' : 'text-slate-200';
                    const draft = drafts[r.organization_id] ?? (r.limite_proprio !== null ? String(r.limite_proprio) : '');
                    return (
                      <tr key={r.organization_id} className="text-slate-300">
                        <td className="px-4 py-2">
                          <div className="font-semibold text-slate-200">{r.empresa}</div>
                          {r.teste && <div className="text-[10px] text-purple-400">empresa de teste</div>}
                        </td>
                        <td className="px-3 py-2">{PLAN_LABEL[r.plano] || r.plano || '—'}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${tone}`}>
                          {fmtInt(r.usadas)} / {r.limite === null ? 'sem limite' : fmtInt(r.limite)}
                        </td>
                        <td className="px-3 py-2">{fmtDate(r.proximo_ciclo)}</td>
                        <td className="px-3 py-2 text-right">
                          <div>{fmtBrl(r.custo_usd_ciclo * fx)}</div>
                          <div className="text-[10px] text-slate-500">{fmtUsd(r.custo_usd_ciclo)}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              aria-label={`Limite próprio de leituras para ${r.empresa}`}
                              placeholder="do plano"
                              value={draft}
                              onChange={(e) => setDrafts((d) => ({ ...d, [r.organization_id]: e.target.value }))}
                              className="w-20 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-purple-500"
                            />
                            <button
                              type="button"
                              title="Salvar limite próprio"
                              disabled={savingId === r.organization_id || draft.trim() === '' || Number(draft) < 0}
                              onClick={() => saveLimit(r.organization_id, Math.floor(Number(draft)))}
                              className="p-1 rounded-md text-purple-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5" />
                            </button>
                            {r.limite_proprio !== null && (
                              <button
                                type="button"
                                title="Voltar ao limite do plano"
                                disabled={savingId === r.organization_id}
                                onClick={() => saveLimit(r.organization_id, null)}
                                className="p-1 rounded-md text-slate-400 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {rowMessage?.id === r.organization_id && (
                            <div className={`mt-1 text-[10px] ${rowMessage.type === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {rowMessage.text}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Por mês */}
          <div className="border-t border-slate-800 p-4 space-y-3">
            <div>
              <h4 className="text-xs font-bold text-white">Custo por mês (últimos 6 meses)</h4>
              <p className="text-[11px] text-slate-500">
                Mês civil. "Fora do Haiku" são chamadas que caíram no Sonnet de reserva ou no Gemini.
              </p>
            </div>
            {monthTotals.length === 0 ? (
              <p className="text-xs text-slate-500">{loading ? 'Carregando...' : 'Nenhuma leitura com IA no período.'}</p>
            ) : (
              monthTotals.map(([mes, total]) => (
                <div key={mes} className="rounded-xl border border-slate-800 overflow-hidden">
                  <div className="flex items-center justify-between gap-3 px-3 py-2 bg-slate-950/60 text-xs">
                    <span className="font-semibold text-slate-200 capitalize">{fmtMonth(mes)}</span>
                    <span className="text-slate-400">
                      {fmtInt(total.leituras)} leituras · {fmtBrl(total.custo * fx)} ({fmtUsd(total.custo)}) ·{' '}
                      {total.leituras > 0 ? `${fmtBrl((total.custo * fx) / total.leituras)} por leitura` : '—'}
                    </span>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-slate-800">
                      {monthly
                        .filter((r) => r.mes === mes)
                        .map((r) => (
                          <tr key={`${mes}-${r.organization_id}`} className="text-slate-300">
                            <td className="px-3 py-1.5">{r.empresa}</td>
                            <td className="px-3 py-1.5 text-right">{fmtInt(r.leituras)} leituras</td>
                            <td className="px-3 py-1.5 text-right text-slate-500">
                              {fmtInt(r.chamadas_reserva)} fora do Haiku
                            </td>
                            <td className="px-3 py-1.5 text-right">{fmtBrl(r.custo_usd * fx)}</td>
                            <td className="px-3 py-1.5 text-right text-slate-500">
                              {r.leituras > 0 ? `${fmtBrl((r.custo_usd * fx) / r.leituras)}/leitura` : '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};
