import React, { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import { AssistantUsageSummary, fetchAssistantUsageSummary } from '../../lib/assistantClient';

interface AssistantUsageBarProps {
  companyId: string;
  /** Muda a cada nova mensagem para recarregar o consumo. */
  refreshKey?: number;
  compact?: boolean;
}

const fmtUsd = (v: number) =>
  `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtInt = (v: number) => v.toLocaleString('pt-BR');
const fmtTokens = (v: number) =>
  v >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` :
  v >= 1_000 ? `${(v / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : fmtInt(v);
const fmtDate = (iso: string, timeZone = 'America/Sao_Paulo') => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone });
};

const barColorFor = (remainingPct: number) =>
  remainingPct <= 10 ? 'bg-rose-500' : remainingPct <= 30 ? 'bg-amber-500' : 'bg-emerald-500';

const Bar: React.FC<{ remainingPct: number }> = ({ remainingPct }) => (
  <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
    <div
      className={`h-full ${barColorFor(remainingPct)} transition-all`}
      style={{ width: `${Math.min(Math.max(remainingPct, 0), 100)}%` }}
    />
  </div>
);

/**
 * Consumo de IA do Assistente.
 * - Todos veem a franquia mensal de leituras da empresa (definida pelo plano).
 * - Só o System Admin vê também o crédito global de IA (estimado a partir dos
 *   tokens de cada chamada; o saldo oficial fica no Console do Claude).
 */
export const AssistantUsageBar: React.FC<AssistantUsageBarProps> = ({ companyId, refreshKey, compact }) => {
  const [summary, setSummary] = useState<AssistantUsageSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    // Pequeno atraso para o consumo da última chamada já estar gravado.
    const timer = setTimeout(() => {
      fetchAssistantUsageSummary(companyId)
        .then((data) => {
          if (!cancelled) {
            setSummary(data);
            setFailed(false);
          }
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyId, refreshKey]);

  if (failed || !summary) return null;

  const limit = summary.franchiseLimit;
  const used = summary.franchiseUsed || 0;
  const showCredit = summary.isSystemAdmin && summary.provider === 'claude';
  const isTrial = summary.franchisePlan === 'teste';
  // Aviso discreto a partir de 80% da franquia.
  const nearLimit = limit !== null && limit !== undefined && limit > 0 && used < limit && used >= limit * 0.8;

  const franchiseBlock =
    limit !== null && limit !== undefined ? (
      <div aria-label="Franquia de leituras com IA do ciclo">
        <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5 min-w-0">
            <Gauge className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="font-semibold text-slate-700 truncate">
              Leituras com IA: {fmtInt(Math.min(used, limit))} de {fmtInt(limit)} neste ciclo
            </span>
          </div>
          <span className="shrink-0 text-slate-500">renova em {fmtDate(summary.franchiseResetsAt)}</span>
        </div>
        <Bar remainingPct={limit > 0 ? ((limit - used) / limit) * 100 : 0} />
        {used >= limit ? (
          <p className="mt-1 text-[10px] text-rose-600">
            {isTrial
              ? 'Seu limite de leituras do período de teste acabou. Os lançamentos manuais continuam liberados.'
              : 'Franquia do mês esgotada. Use "Novo Lançamento" ou importe uma planilha até a renovação.'}
          </p>
        ) : nearLimit ? (
          <p className="mt-1 text-[10px] text-amber-700" role="status">
            {limit - used === 1 ? 'Resta 1 leitura' : `Restam ${fmtInt(limit - used)} leituras`} com IA até{' '}
            {fmtDate(summary.franchiseResetsAt)}. Os lançamentos manuais não contam.
          </p>
        ) : null}
      </div>
    ) : !showCredit ? (
      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <Gauge className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span>Leituras com IA neste ciclo: {fmtInt(used)} (sem limite)</span>
      </div>
    ) : null;

  const creditBlock = showCredit ? (
    <div
      className={franchiseBlock ? 'mt-2 pt-2 border-t border-slate-100' : ''}
      title={
        `Crédito global de IA (todas as empresas). Estimado a partir dos tokens de cada chamada; ` +
        `saldo oficial no Console do Claude.\n` +
        `Tokens no ciclo: ${fmtInt(summary.inputTokens)} de entrada, ${fmtInt(summary.outputTokens)} de saída.\n` +
        `Leituras: ${fmtInt(summary.claudeRequests)} pelo Claude, ${fmtInt(summary.geminiRequests)} pelo Gemini (reserva).\n` +
        `Esta empresa: ${fmtUsd(summary.companyUsedUsd)}. Modelo: ${summary.model}.`
      }
      aria-label="Crédito global de IA"
    >
      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
        <div className="flex items-center gap-1.5 min-w-0">
          <Gauge className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="font-semibold text-slate-700 truncate">
            Crédito de IA (admin): {fmtUsd(summary.remainingUsd)} restantes de {fmtUsd(summary.budgetUsd)}
          </span>
        </div>
        <span className="shrink-0 text-slate-500">renova em {fmtDate(summary.resetsAt, 'UTC')}</span>
      </div>
      <Bar remainingPct={100 - summary.percentUsed} />
      {!compact && (
        <div className="mt-1 flex items-center justify-between gap-3 text-[10px] text-slate-500">
          <span className="truncate">
            {fmtTokens(summary.inputTokens + summary.outputTokens)} tokens usados · {fmtInt(summary.claudeRequests)} leituras
          </span>
          {summary.estimatedRemainingRequests !== null && (
            <span className="shrink-0">≈ {fmtInt(summary.estimatedRemainingRequests)} leituras restantes</span>
          )}
        </div>
      )}
    </div>
  ) : null;

  if (!franchiseBlock && !creditBlock) return null;

  return (
    <div className="px-4 py-2 border-b border-slate-200 bg-white shrink-0">
      {franchiseBlock}
      {creditBlock}
    </div>
  );
};
