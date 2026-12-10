import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Building2, ChevronDown, ChevronRight, ExternalLink, Plus } from 'lucide-react';
import {
  AdminCompanyRow,
  AdminMemberRow,
  PAYMENT_LABEL,
  ROLE_LABEL,
  adminService,
  downloadCsv,
  fmtBRL,
  fmtDate,
} from '../../lib/adminService';
import {
  AdminCard,
  AdminCardHeader,
  EmptyRow,
  ErrorNote,
  SearchBox,
  SelectFilter,
  StatusBadge,
  TableShell,
  Th,
  Toggle,
  ToolbarButton,
} from './AdminUi';

interface Props {
  selectedCompanyId: string;
  /** Ausente no site de administração separado (não há empresa "em uso"). */
  onSelectCompany?: (companyId: string) => void;
  onOpenAppForCompany: (companyId: string) => void;
  onCreateCompany?: () => void;
}

const STATUS_FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'paying', label: 'Pagantes' },
  { value: 'overdue', label: 'Em atraso' },
  { value: 'cancelling', label: 'Cancelando' },
  { value: 'none', label: 'Sem assinatura' },
  { value: 'cancelled', label: 'Canceladas' },
  { value: 'test', label: 'Contas de teste' },
];

/** Empresas (tenants): lista com plano, situação, dono e ações de suporte. */
export const AdminCompanies: React.FC<Props> = ({ selectedCompanyId, onSelectCompany, onOpenAppForCompany, onCreateCompany }) => {
  const [rows, setRows] = useState<AdminCompanyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [members, setMembers] = useState<Record<string, AdminMemberRow[] | string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.companies();
    setError(r.error);
    setRows(r.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((c) => {
      if (q) {
        const hay = [c.empresa, c.documento, c.dono_nome, c.dono_email, c.segmento, c.organization_id].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      switch (status) {
        case 'paying':
          return !c.teste && ['active', 'trialing', 'past_due'].includes(c.status || '');
        case 'overdue':
          return c.status === 'past_due' || c.status === 'suspended';
        case 'cancelling':
          return c.status === 'active' && c.cancela_no_fim;
        case 'none':
          return !c.status;
        case 'cancelled':
          return c.status === 'cancelled';
        case 'test':
          return c.teste;
        default:
          return true;
      }
    });
  }, [rows, search, status]);

  const toggleOpen = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    if (!members[id]) {
      const r = await adminService.members(id);
      setMembers((m) => ({ ...m, [id]: r.error || r.data || [] }));
    }
  };

  const setFlag = async (row: AdminCompanyRow, kind: 'teste' | 'whatsapp') => {
    const next = !row[kind];
    const question =
      kind === 'teste'
        ? next
          ? `Marcar ${row.empresa} como conta de teste? Ela sai do MRR, não é bloqueada por atraso e usa a franquia de teste.`
          : `Desmarcar ${row.empresa} como conta de teste? Volta a valer a assinatura e o bloqueio por atraso.`
        : next
          ? `Liberar o WhatsApp para ${row.empresa}?`
          : `Bloquear o WhatsApp para ${row.empresa}? Os números vinculados param de receber respostas.`;
    if (!window.confirm(question)) return;
    setSavingId(row.organization_id + kind);
    const r = kind === 'teste' ? await adminService.setTestAccount(row.organization_id, next) : await adminService.setWhatsapp(row.organization_id, next);
    setSavingId(null);
    if (r.error) {
      setNotice(r.error);
      return;
    }
    setRows((rs) => rs.map((c) => (c.organization_id === row.organization_id ? { ...c, [kind]: next } : c)));
    setNotice(null);
  };

  const exportCsv = () =>
    downloadCsv(
      `nox4-empresas-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Empresa', 'Documento', 'Dono', 'E-mail do dono', 'Plano', 'Situação', 'Forma de pagamento', 'Valor mensal equivalente', 'Fim do período', 'Em atraso desde', 'Membros', 'Teste', 'WhatsApp', 'Criada em', 'Último lançamento'],
      visible.map((c) => [
        c.empresa,
        c.documento,
        c.dono_nome,
        c.dono_email,
        c.plano,
        c.status,
        c.forma_pagamento,
        c.mensal_equivalente === null ? '' : Number(c.mensal_equivalente).toFixed(2).replace('.', ','),
        fmtDate(c.periodo_fim),
        fmtDate(c.atraso_desde),
        c.membros,
        c.teste ? 'sim' : 'não',
        c.whatsapp ? 'sim' : 'não',
        fmtDate(c.criada_em),
        fmtDate(c.ultimo_lancamento),
      ])
    );

  return (
    <AdminCard id="admin-companies">
      <AdminCardHeader
        icon={<Building2 className="w-4 h-4 text-blue-400" />}
        title={`Empresas (${visible.length}${visible.length !== rows.length ? ` de ${rows.length}` : ''})`}
        subtitle="Clique na linha para ver os membros. Use Abrir para entrar no app como a empresa e prestar suporte."
        actions={
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Empresa, CNPJ, dono ou e-mail" />
            <SelectFilter value={status} onChange={setStatus} options={STATUS_FILTERS} label="Filtrar por situação" />
            <ToolbarButton onClick={exportCsv} icon="download" disabled={!visible.length}>
              CSV
            </ToolbarButton>
            <ToolbarButton onClick={load} icon="refresh" spinning={loading} disabled={loading}>
              Atualizar
            </ToolbarButton>
            {onCreateCompany && (
              <button
                type="button"
                onClick={onCreateCompany}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nova empresa
              </button>
            )}
          </>
        }
      />
      {notice && <ErrorNote text={notice} />}
      {error ? (
        <ErrorNote text={error} />
      ) : (
        <TableShell
          head={
            <>
              <Th />
              <Th>Empresa</Th>
              <Th>Dono</Th>
              <Th>Plano</Th>
              <Th>Situação</Th>
              <Th right>Mensal</Th>
              <Th>Fim do período</Th>
              <Th right>Membros</Th>
              <Th>Último lançamento</Th>
              <Th>Teste</Th>
              <Th>WhatsApp</Th>
              <Th />
            </>
          }
        >
          {loading && rows.length === 0 ? (
            <EmptyRow colSpan={12} text="Carregando..." />
          ) : visible.length === 0 ? (
            <EmptyRow colSpan={12} text="Nenhuma empresa com esses filtros." />
          ) : (
            visible.map((c) => {
              const open = openId === c.organization_id;
              const list = members[c.organization_id];
              return (
                <React.Fragment key={c.organization_id}>
                  <tr
                    className={`hover:bg-slate-800/40 cursor-pointer ${c.organization_id === selectedCompanyId ? 'bg-purple-950/20' : ''}`}
                    onClick={() => toggleOpen(c.organization_id)}
                  >
                    <td className="pl-3 py-2 text-slate-500">{open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</td>
                    <td className="px-3 py-2">
                      <p className="font-semibold text-slate-100">{c.empresa}</p>
                      <p className="text-[10px] text-slate-500">
                        {c.documento || 'sem documento'} · desde {fmtDate(c.criada_em)}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <p>{c.dono_nome || '—'}</p>
                      <p className="text-[10px] text-slate-500">{c.dono_email || ''}</p>
                    </td>
                    <td className="px-3 py-2">
                      <p className="capitalize">{c.plano || '—'}</p>
                      <p className="text-[10px] text-slate-500">{c.forma_pagamento ? PAYMENT_LABEL[c.forma_pagamento] || c.forma_pagamento : c.ciclo || ''}</p>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={c.status} />
                      {c.cancela_no_fim && <p className="text-[10px] text-rose-300 mt-0.5">cancela no fim</p>}
                      {c.atraso_desde && <p className="text-[10px] text-amber-300 mt-0.5">atraso desde {fmtDate(c.atraso_desde)}</p>}
                    </td>
                    <td className="px-3 py-2 text-right">{c.mensal_equivalente === null ? '—' : fmtBRL(c.mensal_equivalente)}</td>
                    <td className="px-3 py-2">{fmtDate(c.periodo_fim)}</td>
                    <td className="px-3 py-2 text-right">{c.membros}</td>
                    <td className="px-3 py-2">{fmtDate(c.ultimo_lancamento)}</td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <Toggle
                        on={c.teste}
                        onClick={() => setFlag(c, 'teste')}
                        disabled={savingId === c.organization_id + 'teste'}
                        onLabel="Teste"
                        offLabel="Normal"
                        ariaLabel={`Conta de teste: ${c.empresa}`}
                      />
                    </td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <Toggle
                        on={c.whatsapp}
                        onClick={() => setFlag(c, 'whatsapp')}
                        disabled={savingId === c.organization_id + 'whatsapp'}
                        onLabel="Liberado"
                        offLabel="Bloqueado"
                        ariaLabel={`WhatsApp: ${c.empresa}`}
                      />
                    </td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1">
                        {onSelectCompany && (
                        <button
                          type="button"
                          onClick={() => onSelectCompany(c.organization_id)}
                          className="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 text-[11px] cursor-pointer whitespace-nowrap"
                          title="Usar esta empresa como contexto"
                        >
                          {c.organization_id === selectedCompanyId ? 'Selecionada' : 'Selecionar'}
                        </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenAppForCompany(c.organization_id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-purple-300 hover:bg-purple-500/10 cursor-pointer"
                          title="Abrir o Dashboard desta empresa"
                          aria-label={`Abrir o Dashboard de ${c.empresa}`}
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-slate-950/50">
                      <td colSpan={12} className="px-6 py-3">
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                          <div className="lg:col-span-2">
                            <p className="font-semibold text-slate-300 mb-2">Membros</p>
                            {!list ? (
                              <p className="text-slate-500">Carregando...</p>
                            ) : typeof list === 'string' ? (
                              <p className="text-rose-400">{list}</p>
                            ) : list.length === 0 ? (
                              <p className="text-slate-500">Nenhum membro.</p>
                            ) : (
                              <ul className="divide-y divide-slate-800 border border-slate-800 rounded-lg">
                                {list.map((m) => (
                                  <li key={m.user_id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                                    <span>
                                      <span className="text-slate-200">{m.nome || '—'}</span>{' '}
                                      <span className="text-slate-500">{m.email || ''}</span>
                                    </span>
                                    <span className="text-slate-400">
                                      {ROLE_LABEL[m.papel] || m.papel} · desde {fmtDate(m.desde)}
                                      {m.numeros_whatsapp > 0 ? ` · ${m.numeros_whatsapp} WhatsApp` : ''}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div className="space-y-1 text-slate-400">
                            <p className="font-semibold text-slate-300 mb-2">Detalhes</p>
                            <p>Segmento: {c.segmento || '—'}</p>
                            <p>Limite próprio de leituras IA: {c.limite_ia_proprio ?? 'do plano'}</p>
                            <p>
                              ID: <span className="font-mono text-slate-500">{c.organization_id}</span>
                            </p>
                            {c.link_fatura && (
                              <a href={c.link_fatura} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-purple-300 underline">
                                Última fatura <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })
          )}
        </TableShell>
      )}
    </AdminCard>
  );
};
