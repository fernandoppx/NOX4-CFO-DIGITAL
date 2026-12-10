import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Users } from 'lucide-react';
import { AdminUserRow, ROLE_LABEL, adminService, downloadCsv, fmtDate } from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, SearchBox, SelectFilter, TableShell, Th, Toggle, ToolbarButton } from './AdminUi';

/** Usuários da plataforma: empresas e papéis, WhatsApp e acesso de System Admin. */
export const AdminUsers: React.FC<{ currentUserId: string }> = ({ currentUserId }) => {
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.users();
    setError(r.error);
    setRows(r.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((u) => {
      if (q && ![u.nome, u.email, ...u.empresas.map((e) => e.empresa)].join(' ').toLowerCase().includes(q)) return false;
      if (filter === 'admins') return u.system_admin;
      if (filter === 'no_company') return u.empresas.length === 0;
      if (filter === 'whatsapp') return u.numeros_whatsapp > 0;
      return true;
    });
  }, [rows, search, filter]);

  const toggleAdmin = async (u: AdminUserRow) => {
    const next = !u.system_admin;
    const who = u.nome || u.email || 'este usuário';
    const ok = window.confirm(
      next
        ? `Dar acesso de System Admin a ${who}? Ele passa a ver e gerenciar TODAS as empresas, assinaturas e usuários.`
        : `Remover o acesso de System Admin de ${who}?`
    );
    if (!ok) return;
    setSavingId(u.user_id);
    const r = await adminService.setSystemAdmin(u.user_id, next);
    setSavingId(null);
    if (r.error) {
      setNotice(r.error);
      return;
    }
    setNotice(null);
    setRows((rs) => rs.map((x) => (x.user_id === u.user_id ? { ...x, system_admin: next } : x)));
  };

  const exportCsv = () =>
    downloadCsv(
      `nox4-usuarios-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Nome', 'E-mail', 'Criado em', 'Empresas e papéis', 'Números de WhatsApp', 'System Admin'],
      visible.map((u) => [
        u.nome,
        u.email,
        fmtDate(u.criado_em),
        u.empresas.map((e) => `${e.empresa} (${ROLE_LABEL[e.papel] || e.papel})`).join(', '),
        u.numeros_whatsapp,
        u.system_admin ? 'sim' : 'não',
      ])
    );

  return (
    <AdminCard id="admin-users">
      <AdminCardHeader
        icon={<Users className="w-4 h-4 text-emerald-400" />}
        title={`Usuários (${visible.length}${visible.length !== rows.length ? ` de ${rows.length}` : ''})`}
        subtitle="Papéis por empresa são gerenciados pelo Proprietário em Equipe. Aqui você vê tudo e controla quem é System Admin."
        actions={
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Nome, e-mail ou empresa" />
            <SelectFilter
              value={filter}
              onChange={setFilter}
              label="Filtrar usuários"
              options={[
                { value: 'all', label: 'Todos' },
                { value: 'admins', label: 'System Admins' },
                { value: 'whatsapp', label: 'Com WhatsApp' },
                { value: 'no_company', label: 'Sem empresa' },
              ]}
            />
            <ToolbarButton onClick={exportCsv} icon="download" disabled={!visible.length}>
              CSV
            </ToolbarButton>
            <ToolbarButton onClick={load} icon="refresh" spinning={loading} disabled={loading}>
              Atualizar
            </ToolbarButton>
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
              <Th>Usuário</Th>
              <Th>Empresas e papéis</Th>
              <Th right>WhatsApp</Th>
              <Th>Criado em</Th>
              <Th>System Admin</Th>
            </>
          }
        >
          {loading && rows.length === 0 ? (
            <EmptyRow colSpan={5} text="Carregando..." />
          ) : visible.length === 0 ? (
            <EmptyRow colSpan={5} text="Nenhum usuário com esses filtros." />
          ) : (
            visible.map((u) => (
              <tr key={u.user_id} className="hover:bg-slate-800/40">
                <td className="px-3 py-2">
                  <p className="font-semibold text-slate-100 flex items-center gap-1">
                    {u.nome || '—'}
                    {u.system_admin && <ShieldCheck className="w-3.5 h-3.5 text-purple-400" aria-label="System Admin" />}
                  </p>
                  <p className="text-[10px] text-slate-500">{u.email || 'sem e-mail no perfil'}</p>
                </td>
                <td className="px-3 py-2">
                  {u.empresas.length === 0 ? (
                    <span className="text-slate-500">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {u.empresas.map((e, i) => (
                        <span key={i} className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px]">
                          {e.empresa} · {ROLE_LABEL[e.papel] || e.papel}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-right">{u.numeros_whatsapp || '—'}</td>
                <td className="px-3 py-2">{fmtDate(u.criado_em)}</td>
                <td className="px-3 py-2">
                  <Toggle
                    on={u.system_admin}
                    onClick={() => toggleAdmin(u)}
                    disabled={savingId === u.user_id || (u.user_id === currentUserId && u.system_admin)}
                    onLabel={u.user_id === currentUserId ? 'Você' : 'Admin'}
                    offLabel="Não"
                    ariaLabel={`System Admin: ${u.nome || u.email || u.user_id}`}
                  />
                </td>
              </tr>
            ))
          )}
        </TableShell>
      )}
    </AdminCard>
  );
};
