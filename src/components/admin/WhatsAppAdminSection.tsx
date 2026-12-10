import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';

/**
 * WhatsApp por empresa (somente System Admin): liberar ou bloquear o assistente no
 * WhatsApp e ver quantos números estão vinculados. Dados de admin_whatsapp_empresas
 * e admin_definir_whatsapp (checam System Admin no banco).
 */
interface Row {
  organization_id: string;
  empresa: string;
  habilitado: boolean;
  numeros_ativos: number;
  ultima_mensagem: string | null;
}

const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
    : '—';

export const WhatsAppAdminSection: React.FC = () => {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('admin_whatsapp_empresas');
    if (rpcError) {
      setError(
        rpcError.message.includes('admin_whatsapp_empresas')
          ? 'A função ainda não existe no banco. Rode a migração 20261214120000_whatsapp_liberacao_empresas.sql no Supabase.'
          : rpcError.message
      );
    } else {
      setRows(((data || []) as Row[]).map((r) => ({ ...r, numeros_ativos: Number(r.numeros_ativos || 0) })));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (row: Row) => {
    const next = !row.habilitado;
    if (!next && row.numeros_ativos > 0) {
      const ok = window.confirm(
        `Bloquear o WhatsApp para ${row.empresa}? Os ${row.numeros_ativos} número(s) vinculado(s) param de receber respostas até você liberar de novo.`
      );
      if (!ok) return;
    }
    setSavingId(row.organization_id);
    const { error: rpcError } = await supabase.rpc('admin_definir_whatsapp', {
      p_organization_id: row.organization_id,
      p_habilitado: next,
    });
    setSavingId(null);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setRows((rs) => rs.map((r) => (r.organization_id === row.organization_id ? { ...r, habilitado: next } : r)));
  };

  const visible = rows.filter((r) => r.empresa.toLowerCase().includes(filter.trim().toLowerCase()));
  const enabledCount = rows.filter((r) => r.habilitado).length;

  return (
    <div id="admin-whatsapp" className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <MessageCircle className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-white">WhatsApp por empresa</h3>
            <p className="text-xs text-slate-400">
              Só empresas liberadas geram código de vinculação e recebem respostas. {enabledCount} liberada(s).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Buscar empresa"
            className="w-40 px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
          />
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
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs">
            <thead className="bg-slate-950/60 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="text-left px-4 py-2 font-semibold">Empresa</th>
                <th className="text-right px-3 py-2 font-semibold">Números vinculados</th>
                <th className="text-left px-3 py-2 font-semibold">Última mensagem</th>
                <th className="text-left px-3 py-2 font-semibold">WhatsApp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-4 text-slate-500">
                    Carregando...
                  </td>
                </tr>
              ) : (
                visible.map((r) => (
                  <tr key={r.organization_id} className="text-slate-300">
                    <td className="px-4 py-2 font-semibold text-slate-200">{r.empresa}</td>
                    <td className="px-3 py-2 text-right">{r.numeros_ativos}</td>
                    <td className="px-3 py-2">{fmtDateTime(r.ultima_mensagem)}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={r.habilitado}
                        aria-label={`${r.habilitado ? 'Bloquear' : 'Liberar'} WhatsApp para ${r.empresa}`}
                        onClick={() => toggle(r)}
                        disabled={savingId === r.organization_id}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-60 ${
                          r.habilitado
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
                        }`}
                      >
                        {savingId === r.organization_id ? 'Salvando…' : r.habilitado ? 'Liberado' : 'Bloqueado'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
