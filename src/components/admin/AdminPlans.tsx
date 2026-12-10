import React, { useCallback, useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { AdminPlanRow, adminService, fmtBRL, fmtDate, fmtInt } from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, TableShell, Th, Toggle, ToolbarButton } from './AdminUi';

const money = (v: number | null) => (v === null || v === undefined ? '—' : fmtBRL(v));

/** Planos: preços e limites (consulta) e ativar/desativar a venda. */
export const AdminPlans: React.FC = () => {
  const [rows, setRows] = useState<AdminPlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.plans();
    setError(r.error);
    setRows(
      (r.data || []).map((p) => ({
        ...p,
        preco_mensal: p.preco_mensal === null ? null : Number(p.preco_mensal),
        preco_anual_pix: p.preco_anual_pix === null ? null : Number(p.preco_anual_pix),
        preco_anual_cartao: p.preco_anual_cartao === null ? null : Number(p.preco_anual_cartao),
        promo_preco: p.promo_preco === null ? null : Number(p.promo_preco),
      }))
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (p: AdminPlanRow) => {
    const next = !p.ativo;
    const ok = window.confirm(
      next
        ? `Voltar a vender o plano ${p.nome}? Ele aparece de novo na página de planos e no checkout.`
        : `Parar de vender o plano ${p.nome}? Ele some da página de planos e do checkout. ${p.assinaturas_ativas} assinatura(s) atual(is) continuam normalmente.`
    );
    if (!ok) return;
    setSavingId(p.plan_id);
    const r = await adminService.setPlanActive(p.plan_id, next);
    setSavingId(null);
    if (r.error) {
      setError(r.error);
      return;
    }
    setRows((rs) => rs.map((x) => (x.plan_id === p.plan_id ? { ...x, ativo: next } : x)));
  };

  return (
    <AdminCard id="admin-plans">
      <AdminCardHeader
        icon={<Layers className="w-4 h-4 text-purple-400" />}
        title="Planos"
        subtitle="Preços e limites ficam travados aqui para não alterar cobranças em andamento; mudanças de preço são feitas por migração revisada."
        actions={
          <ToolbarButton onClick={load} icon="refresh" spinning={loading} disabled={loading}>
            Atualizar
          </ToolbarButton>
        }
      />
      {error && <ErrorNote text={error} />}
      <TableShell
        head={
          <>
            <Th>Plano</Th>
            <Th>Ciclo</Th>
            <Th right>Mensal</Th>
            <Th right>Anual Pix</Th>
            <Th right>Anual cartão</Th>
            <Th>Usuários</Th>
            <Th right>Empresas</Th>
            <Th right>Leituras IA</Th>
            <Th>Promoção</Th>
            <Th right>Assinaturas</Th>
            <Th>Venda</Th>
          </>
        }
      >
        {loading && rows.length === 0 ? (
          <EmptyRow colSpan={11} text="Carregando..." />
        ) : rows.length === 0 ? (
          <EmptyRow colSpan={11} text="Nenhum plano." />
        ) : (
          rows.map((p) => (
            <tr key={p.plan_id} className={`hover:bg-slate-800/40 ${p.ativo ? '' : 'opacity-60'}`}>
              <td className="px-3 py-2">
                <p className="font-semibold text-slate-100">{p.nome}</p>
                <p className="text-[10px] text-slate-500 capitalize">{p.tier || ''}</p>
              </td>
              <td className="px-3 py-2">{p.ciclo === 'yearly' ? 'Anual' : p.ciclo === 'monthly' ? 'Mensal' : p.ciclo || '—'}</td>
              <td className="px-3 py-2 text-right">{money(p.preco_mensal)}</td>
              <td className="px-3 py-2 text-right">{money(p.preco_anual_pix)}</td>
              <td className="px-3 py-2 text-right">
                {money(p.preco_anual_cartao)}
                {p.parcelas_cartao ? <p className="text-[10px] text-slate-500">{p.parcelas_cartao}x</p> : null}
              </td>
              <td className="px-3 py-2">{p.usuarios_ilimitados ? 'Ilimitados' : fmtInt(p.usuarios_inclusos)}</td>
              <td className="px-3 py-2 text-right">{p.max_empresas ?? '—'}</td>
              <td className="px-3 py-2 text-right">{p.leituras_ia === null ? 'sem limite' : fmtInt(p.leituras_ia)}</td>
              <td className="px-3 py-2">
                {p.promo ? (
                  <>
                    <p className="text-purple-300">{p.promo}</p>
                    <p className="text-[10px] text-slate-500">
                      {money(p.promo_preco)} · até {fmtDate(p.promo_fim)}
                    </p>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="px-3 py-2 text-right">{p.assinaturas_ativas}</td>
              <td className="px-3 py-2">
                <Toggle
                  on={p.ativo}
                  onClick={() => toggle(p)}
                  disabled={savingId === p.plan_id}
                  onLabel="À venda"
                  offLabel="Fora de venda"
                  ariaLabel={`Venda do plano ${p.nome}`}
                />
              </td>
            </tr>
          ))
        )}
      </TableShell>
    </AdminCard>
  );
};
