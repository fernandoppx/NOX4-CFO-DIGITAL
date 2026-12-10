import React, { useCallback, useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { AdminAuditRow, adminService, downloadCsv, fmtDateTime } from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, TableShell, Th, ToolbarButton } from './AdminUi';

const ACTION_LABEL: Record<string, string> = {
  definir_conta_teste: 'Conta de teste',
  definir_whatsapp: 'WhatsApp da empresa',
  definir_limite_ia: 'Limite de leituras IA',
  definir_plano_ativo: 'Venda do plano',
  definir_system_admin: 'Acesso System Admin',
};

function describe(row: AdminAuditRow): string {
  const d = row.detalhes || {};
  if ('teste' in d) return d.teste ? 'marcada como teste' : 'desmarcada como teste';
  if ('habilitado' in d) return d.habilitado ? 'liberado' : 'bloqueado';
  if ('limite' in d) return d.limite === null ? 'voltou ao limite do plano' : `limite ${d.limite}`;
  if ('ativo' in d) return d.ativo ? 'à venda' : 'fora de venda';
  if ('admin' in d) return d.admin ? 'acesso concedido' : 'acesso removido';
  return '';
}

/** Registro das ações feitas pelos System Admins no painel. */
export const AdminAudit: React.FC = () => {
  const [rows, setRows] = useState<AdminAuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.audit(500);
    setError(r.error);
    setRows(r.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <AdminCard id="admin-audit">
      <AdminCardHeader
        icon={<ScrollText className="w-4 h-4 text-slate-300" />}
        title="Auditoria"
        subtitle="Quem mudou o quê no painel (a partir desta versão). Liberação de acesso de teste e mudanças feitas direto no banco não aparecem aqui."
        actions={
          <>
            <ToolbarButton
              onClick={() =>
                downloadCsv(
                  `nox4-auditoria-${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Quando', 'Admin', 'Ação', 'Alvo', 'Resultado'],
                  rows.map((r) => [fmtDateTime(r.quando), r.admin_nome, ACTION_LABEL[r.acao] || r.acao, r.alvo, describe(r)])
                )
              }
              icon="download"
              disabled={!rows.length}
            >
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
      ) : (
        <TableShell
          head={
            <>
              <Th>Quando</Th>
              <Th>Admin</Th>
              <Th>Ação</Th>
              <Th>Alvo</Th>
              <Th>Resultado</Th>
            </>
          }
        >
          {loading && rows.length === 0 ? (
            <EmptyRow colSpan={5} text="Carregando..." />
          ) : rows.length === 0 ? (
            <EmptyRow colSpan={5} text="Nenhuma ação registrada ainda." />
          ) : (
            rows.map((r, i) => (
              <tr key={i} className="hover:bg-slate-800/40">
                <td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(r.quando)}</td>
                <td className="px-3 py-2">{r.admin_nome}</td>
                <td className="px-3 py-2">{ACTION_LABEL[r.acao] || r.acao}</td>
                <td className="px-3 py-2">{r.alvo}</td>
                <td className="px-3 py-2">{describe(r)}</td>
              </tr>
            ))
          )}
        </TableShell>
      )}
    </AdminCard>
  );
};
