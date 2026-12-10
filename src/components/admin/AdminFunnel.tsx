import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Filter } from 'lucide-react';
import { AdminFunnelRow, adminService, downloadCsv, fmtDateTime, fmtInt } from '../../lib/adminService';
import { AdminCard, AdminCardHeader, EmptyRow, ErrorNote, KpiCard, SelectFilter, TableShell, Th, ToolbarButton } from './AdminUi';

const ETAPA: Record<string, string> = {
  cadastro_sem_empresa: 'Criou login, não criou empresa',
  empresa_sem_assinatura: 'Criou empresa, não assinou',
  checkout_nao_pago: 'Abriu o checkout, não pagou',
};

/** Quem começou e não comprou, para o comercial retomar o contato. */
export const AdminFunnel: React.FC = () => {
  const [rows, setRows] = useState<AdminFunnelRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState('90');
  const [etapa, setEtapa] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const r = await adminService.funnel(Number(days));
    setError(r.error);
    setRows(r.data || []);
    setLoading(false);
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const count = (k: string) => rows.filter((r) => r.etapa === k).length;
  const list = useMemo(() => rows.filter((r) => !etapa || r.etapa === etapa), [rows, etapa]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {Object.keys(ETAPA).map((k) => (
          <KpiCard key={k} label={ETAPA[k]} value={fmtInt(count(k))} onClick={() => setEtapa(etapa === k ? '' : k)} tone={count(k) ? 'warn' : 'default'} />
        ))}
      </div>
      <AdminCard id="admin-funnel">
        <AdminCardHeader
          icon={<Filter className="w-4 h-4 text-slate-300" />}
          title="Funil: cadastrou e não comprou"
          subtitle="Visitantes da landing que não preencheram nada não aparecem aqui: eles não deixam e-mail. Empresas marcadas como teste ficam de fora."
          actions={
            <>
              <SelectFilter
                label="Período"
                value={days}
                onChange={setDays}
                options={[
                  { value: '30', label: '30 dias' },
                  { value: '90', label: '90 dias' },
                  { value: '365', label: '12 meses' },
                ]}
              />
              <ToolbarButton
                icon="download"
                disabled={!list.length}
                onClick={() =>
                  downloadCsv(
                    `nox4-funil-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['Etapa', 'Quando', 'Nome', 'E-mail', 'Empresa', 'Detalhe'],
                    list.map((r) => [ETAPA[r.etapa] || r.etapa, fmtDateTime(r.quando), r.nome, r.email, r.empresa, r.detalhe])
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
              <Th>Quando</Th>
              <Th>Etapa</Th>
              <Th>Nome</Th>
              <Th>E-mail</Th>
              <Th>Empresa</Th>
              <Th>Detalhe</Th>
            </>
          }
        >
          {!loading && !list.length && <EmptyRow colSpan={6} text="Ninguém parado no funil nesse período." />}
          {list.map((r, i) => (
            <tr key={`${r.etapa}-${r.quando}-${i}`}>
              <td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(r.quando)}</td>
              <td className="px-3 py-2">{ETAPA[r.etapa] || r.etapa}</td>
              <td className="px-3 py-2">{r.nome || '—'}</td>
              <td className="px-3 py-2">{r.email ? <a className="text-blue-400 hover:underline" href={`mailto:${r.email}`}>{r.email}</a> : '—'}</td>
              <td className="px-3 py-2">{r.empresa || '—'}</td>
              <td className="px-3 py-2 text-slate-400">{r.detalhe || ''}</td>
            </tr>
          ))}
        </TableShell>
      </AdminCard>
    </div>
  );
};
