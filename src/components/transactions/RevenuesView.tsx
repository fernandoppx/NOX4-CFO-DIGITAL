import { StatusPill } from '../common/StatusPill';
import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  AlertCircle,
  MoreHorizontal,
  DollarSign,
  Building2,
  Package,
  Layers,
  Trash2,
  Edit2,
  Calendar,
  XCircle,
  Paperclip,
} from 'lucide-react';
import { Revenue, Client, Product, CostCenter, Category, TransactionStatus } from '../../types';
import { formatCurrency, formatDate, getCurrentYearMonth } from '../../lib/utils';
import { normalizeTransactionStatus } from '../../lib/financialEngine';
import { MonthPickerFilter } from '../common/MonthPickerFilter';
import { formatFinancialErrorMessage, formatNullableText } from '../../lib/financialErrorMessages';

interface RevenuesViewProps {
  onPreviewAttachment?: (storagePath: string, title?: string) => void;
  revenues: Revenue[];
  clients: Client[];
  products: Product[];
  costCenters: CostCenter[];
  categories: Category[];
  selectedMonth?: string;
  onSelectMonth?: (month: string) => void;
  onOpenNewRevenueModal: () => void;
  onEditRevenue: (revenue: Revenue) => void;
  onDeleteRevenue: (id: string) => void;
  onMarkAsReceived: (id: string) => void;
}

export const RevenuesView: React.FC<RevenuesViewProps> = ({
  onPreviewAttachment,
  revenues,
  clients,
  products,
  costCenters,
  categories,
  selectedMonth = getCurrentYearMonth(),
  onSelectMonth,
  onOpenNewRevenueModal,
  onEditRevenue,
  onDeleteRevenue,
  onMarkAsReceived,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [costCenterFilter, setCostCenterFilter] = useState<string>('ALL');
  const [monthFilter, setMonthFilter] = useState<string>(selectedMonth || 'ALL');
  const [revenueToDelete, setRevenueToDelete] = useState<Revenue | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const handleConfirmDelete = () => {
    if (!revenueToDelete) return;
    try {
      onDeleteRevenue(revenueToDelete.id);
      setFeedbackError(null);
      setRevenueToDelete(null);
    } catch (err) {
      setFeedbackError(formatFinancialErrorMessage(err, 'delete', 'revenue'));
    }
  };

  const handleMarkAsReceivedSafe = (id: string) => {
    try {
      onMarkAsReceived(id);
      setFeedbackError(null);
    } catch (err) {
      setFeedbackError(formatFinancialErrorMessage(err, 'update', 'revenue'));
    }
  };

  // Synchronize internal month filter if prop changes
  useEffect(() => {
    if (selectedMonth) {
      setMonthFilter(selectedMonth);
    }
  }, [selectedMonth]);

  const handleMonthChange = (newMonth: string) => {
    setMonthFilter(newMonth);
    if (onSelectMonth && newMonth !== 'ALL') {
      onSelectMonth(newMonth);
    }
  };

  const filteredRevenues = revenues.filter((rev) => {
    const client = clients.find((c) => c.id === rev.client_id);
    const product = products.find((p) => p.id === rev.product_id);
    const textMatch =
      rev.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (client && client.name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (product && product.name.toLowerCase().includes(searchTerm.toLowerCase()));

    const normStatus = normalizeTransactionStatus(rev.status);
    const statusMatch = statusFilter === 'ALL' || normStatus === statusFilter;
    const costCenterMatch = costCenterFilter === 'ALL' || rev.cost_center_id === costCenterFilter;
    const monthMatch =
      monthFilter === 'ALL' ||
      (rev.competence_date && rev.competence_date.startsWith(monthFilter)) ||
      (rev.due_date && rev.due_date.startsWith(monthFilter));

    return textMatch && statusMatch && costCenterMatch && monthMatch;
  });

  const totalGross = filteredRevenues.reduce((acc, r) => acc + (r.gross_amount || 0), 0);
  const totalDeductions = filteredRevenues.reduce(
    (acc, r) => acc + (r.tax_amount || 0) + (r.commission_amount || 0) + (r.other_deductions || 0),
    0
  );
  const totalNet = filteredRevenues.reduce((acc, r) => acc + (r.net_amount || 0), 0);
  const totalReceived = filteredRevenues
    .filter((r) => normalizeTransactionStatus(r.status) === 'received')
    .reduce((acc, r) => acc + (r.net_amount || 0), 0);
  const totalPending = filteredRevenues
    .filter((r) => {
      const s = normalizeTransactionStatus(r.status);
      return s === 'pending' || s === 'overdue';
    })
    .reduce((acc, r) => acc + (r.net_amount || 0), 0);

  const getStatusBadge = (status: string) => {
    const s = normalizeTransactionStatus(status);
    if (s === 'received') return <StatusPill tone="done" label="Recebido" />;
    if (s === 'pending') return <StatusPill tone="pending" label="Pendente" />;
    if (s === 'overdue') return <StatusPill tone="overdue" label="Atrasado" />;
    if (s === 'cancelled') return <StatusPill tone="muted" label="Cancelado" />;
    return <StatusPill tone="muted" label={status} />;
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Feedback Error Banner */}
      {feedbackError && (
        <div className="flex items-start gap-2.5 p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs shadow-xs animate-in fade-in duration-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <div className="flex-1 font-medium">{feedbackError}</div>
          <button
            onClick={() => setFeedbackError(null)}
            className="text-rose-500 hover:text-rose-700 text-xs font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Barra de ferramentas: filtros e uma ação primária */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <div className="flex-1 min-w-0">
        {/* Search & Filter Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <div className="relative flex-1 w-full lg:max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por descrição, cliente ou produto..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pl-9 pr-3 bg-white border border-slate-200 rounded-md text-[13px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
            {/* Month Filter */}
            <MonthPickerFilter
              selectedMonth={monthFilter}
              onSelectMonth={handleMonthChange}
              allowAllMonths={true}
              labelAllMonths="Todos os Meses"
              variant="badge"
              className="bg-white"
            />

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 bg-white border border-slate-200 rounded-md px-2.5 text-[13px] text-slate-700 outline-none cursor-pointer hover:border-slate-300"
            >
              <option value="ALL">Todos os Status</option>
              <option value="received">Recebido</option>
              <option value="pending">Pendente</option>
              <option value="overdue">Atrasado</option>
              <option value="cancelled">Cancelado</option>
            </select>

            <select
              value={costCenterFilter}
              onChange={(e) => setCostCenterFilter(e.target.value)}
              className="h-9 bg-white border border-slate-200 rounded-md px-2.5 text-[13px] text-slate-700 outline-none cursor-pointer hover:border-slate-300"
            >
              <option value="ALL">Todos os Centros</option>
              {costCenters.map((cc) => (
                <option key={cc.id} value={cc.id}>
                  {cc.name}
                </option>
              ))}
            </select>
          </div>
        </div>
          </div>
          <button
            id="btn-add-new-revenue"
            onClick={onOpenNewRevenueModal}
            className="h-9 px-3 inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-medium shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={2.25} />
            Nova receita
          </button>
        </div>
        <p className="text-[13px] text-slate-500">
          Bruto <span className="text-slate-900 font-medium tabular">{formatCurrency(totalGross)}</span>
          <span className="mx-2 text-slate-300">·</span>
          Deduções <span className="text-slate-900 font-medium tabular">{formatCurrency(totalDeductions)}</span>
          <span className="mx-2 text-slate-300">·</span>
          Líquido <span className="text-slate-900 font-medium tabular">{formatCurrency(totalNet)}</span>
          <span className="mx-2 text-slate-300">·</span>
          Recebido <span className="text-slate-900 font-medium tabular">{formatCurrency(totalReceived)}</span>
          <span className="mx-2 text-slate-300">·</span>
          Em aberto <span className="text-slate-900 font-medium tabular">{formatCurrency(totalPending)}</span>
        </p>
      </div>

      {/* Revenues Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[12px] font-medium text-slate-500">
                <th className="py-3 px-4">Descrição & Cliente</th>
                <th className="py-3 px-4">Produto & Centro</th>
                <th className="py-3 px-4">Competência / Venc.</th>
                <th className="py-3 px-4 text-right">Valor Bruto</th>
                <th className="py-3 px-4 text-right">Deduções</th>
                <th className="py-3 px-4 text-right">Valor Líquido</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center">Ações</th>
              </tr>
            </thead>
            <tbody>
              {filteredRevenues.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-xs text-slate-500">
                    <p>Nenhuma receita encontrada para os filtros selecionados.</p>
                    <button
                      type="button"
                      onClick={onOpenNewRevenueModal}
                      className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer"
                    >
                      + Lançar receita
                    </button>
                  </td>
                </tr>
              ) : (
                filteredRevenues.map((rev) => {
                  const client = clients.find((c) => c.id === rev.client_id);
                  const product = products.find((p) => p.id === rev.product_id);
                  const costCenter = costCenters.find((c) => c.id === rev.cost_center_id);
                  const totalDed = (rev.tax_amount || 0) + (rev.commission_amount || 0) + (rev.other_deductions || 0);
                  const isReceived = normalizeTransactionStatus(rev.status) === 'received';

                  return (
                    <tr
                      key={rev.id}
                      className="group border-b border-slate-100 hover:bg-slate-50 text-[13px]"
                    >
                      {/* Descrição & Cliente */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                          <span>{rev.description}</span>
                          {rev.anexo_url && onPreviewAttachment && (
                            <button
                              type="button"
                              title="Ver comprovante anexado"
                              onClick={() => onPreviewAttachment(rev.anexo_url!, rev.description)}
                              className="p-0.5 rounded text-blue-600 hover:bg-blue-50 cursor-pointer shrink-0"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="text-[12px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <Building2 className="w-3 h-3 text-slate-400" />
                          <span>{client ? client.name : 'Cliente Avulso'}</span>
                        </div>
                      </td>

                      {/* Produto & Centro */}
                      <td className="py-3 px-4">
                        <div className="text-slate-700 flex items-center gap-1">
                          <Package className="w-3 h-3 text-slate-400" />
                          <span>{formatNullableText(product?.name, 'Não informado')}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <Layers className="w-3 h-3" />
                          <span>{costCenter ? costCenter.name : 'Geral'}</span>
                        </div>
                      </td>

                      {/* Datas */}
                      <td className="py-3 px-4">
                        <div className="text-slate-700 font-mono text-[11px]">
                          Comp: {formatDate(rev.competence_date)}
                        </div>
                        <div className="text-slate-400 font-mono text-[10px] mt-0.5">
                          Venc: {formatDate(rev.due_date)}
                        </div>
                        {isReceived && rev.received_date && (
                          <div className="text-emerald-600 font-mono text-[10px] mt-0.5">
                            Rec: {formatDate(rev.received_date)}
                          </div>
                        )}
                      </td>

                      {/* Valores */}
                      <td className="py-3 px-4 text-right font-mono font-medium text-slate-700">
                        {formatCurrency(rev.gross_amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 whitespace-nowrap">
                        {totalDed > 0 ? `-${formatCurrency(totalDed)}` : 'R$ 0,00'}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono font-bold ${rev.net_amount < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                        {formatCurrency(rev.net_amount)}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 text-center">
                        {getStatusBadge(rev.status)}
                      </td>

                      {/* Ações */}
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {!isReceived && (
                            <button
                              title="Marcar como Recebido"
                              onClick={() => handleMarkAsReceivedSafe(rev.id)}
                              className="p-1.5 rounded-md text-emerald-600 hover:bg-emerald-50 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            title="Editar Receita"
                            onClick={() => onEditRevenue(rev)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-200/60 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            title="Excluir"
                            onClick={() => setRevenueToDelete(rev)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de Confirmação de Exclusão de Receita */}
      {revenueToDelete && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-100 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-800 font-heading">
                  Excluir Receita
                </h3>
                <p className="text-xs text-slate-500">
                  Esta ação removerá o título a receber selecionado.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1.5">
              <div className="font-semibold text-slate-800">{revenueToDelete.description}</div>
              <div className="text-slate-600">
                Valor Líquido: <span className="font-bold text-slate-800">{formatCurrency(revenueToDelete.net_amount)}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Deseja realmente excluir este lançamento financeiro? A exclusão afetará o cálculo de DRE e fluxo de caixa.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRevenueToDelete(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                Sim, Excluir Receita
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
