import React, { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface RenewalRow {
  organization_id: string;
  empresa: string;
  plano: string;
  vence_em: string;
  status: string;
  billing_email: string | null;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });

/** Anual no cartão em 12x: renovações que vencem nos próximos 30 dias (ou já venceram). */
export const AdminRenewalsSection: React.FC = () => {
  const [rows, setRows] = useState<RenewalRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.rpc('admin_renovacoes_proximas').then(({ data, error: rpcError }) => {
      if (rpcError) {
        setError(
          rpcError.message.includes('admin_renovacoes_proximas')
            ? 'Rode a migração 20261209120000_etapa2_planos_cobranca.sql no Supabase.'
            : rpcError.message
        );
        return;
      }
      setRows((data || []) as RenewalRow[]);
    });
  }, []);

  return (
    <div id="admin-renewals" className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
      <div className="flex items-start gap-2">
        <CalendarClock className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" />
        <div>
          <h3 className="text-sm font-bold text-white">Renovações do anual no cartão (12x)</h3>
          <p className="text-xs text-slate-400">
            Planos que vencem nos próximos 30 dias. O cliente vê o aviso e o botão Renovar no app; vale um contato antes do vencimento.
          </p>
        </div>
      </div>
      {error ? (
        <p className="text-xs text-rose-400">{error}</p>
      ) : rows === null ? (
        <p className="text-xs text-slate-500">Carregando...</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500">Nenhuma renovação nos próximos 30 dias.</p>
      ) : (
        <table className="w-full text-xs">
          <tbody className="divide-y divide-slate-800">
            {rows.map((r) => {
              const vencido = new Date(r.vence_em) < new Date();
              return (
                <tr key={r.organization_id} className="text-slate-300">
                  <td className="py-1.5 font-semibold text-slate-200">{r.empresa}</td>
                  <td className="py-1.5">{r.plano}</td>
                  <td className={`py-1.5 ${vencido ? 'text-rose-400 font-semibold' : ''}`}>
                    {vencido ? 'venceu em ' : 'vence em '}
                    {fmtDate(r.vence_em)}
                  </td>
                  <td className="py-1.5 text-slate-500">{r.billing_email || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};
