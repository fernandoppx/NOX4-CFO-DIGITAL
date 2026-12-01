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
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });

/**
 * Barra de consumo da IA no ciclo de crédito atual. O valor é uma estimativa
 * calculada a partir dos tokens de cada chamada; o saldo oficial fica no Console do Claude.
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

  if (summary.provider !== 'claude') {
    return (
      <div className="px-4 py-1.5 border-b border-slate-200 bg-white text-[11px] text-slate-500 flex items-center gap-2 shrink-0">
        <Gauge className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span>IA: Gemini (plano gratuito, limite diário renova às 5h).</span>
      </div>
    );
  }

  const remainingPct = Math.max(100 - summary.percentUsed, 0);
  const barColor =
    remainingPct <= 10 ? 'bg-rose-500' : remainingPct <= 30 ? 'bg-amber-500' : 'bg-emerald-500';
  const title =
    `Consumo estimado a partir dos tokens de cada chamada. Saldo oficial no Console do Claude.\n` +
    `Tokens no ciclo: ${fmtInt(summary.inputTokens)} de entrada, ${fmtInt(summary.outputTokens)} de saída.\n` +
    `Leituras: ${fmtInt(summary.claudeRequests)} pelo Claude, ${fmtInt(summary.geminiRequests)} pelo Gemini (reserva).\n` +
    `Esta empresa: ${fmtUsd(summary.companyUsedUsd)}. Modelo: ${summary.model}.`;

  return (
    <div
      className="px-4 py-2 border-b border-slate-200 bg-white shrink-0"
      title={title}
      aria-label="Consumo de IA no ciclo atual"
    >
      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-600">
        <div className="flex items-center gap-1.5 min-w-0">
          <Gauge className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="font-semibold text-slate-700 truncate">
            Crédito de IA: {fmtUsd(summary.remainingUsd)} restantes de {fmtUsd(summary.budgetUsd)}
          </span>
        </div>
        <span className="shrink-0 text-slate-500">renova em {fmtDate(summary.resetsAt)}</span>
      </div>
      <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full ${barColor} transition-all`} style={{ width: `${remainingPct}%` }} />
      </div>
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
  );
};
