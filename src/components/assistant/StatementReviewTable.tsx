import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Filter,
  Layers,
  Loader2,
  Paperclip,
  RefreshCw,
  Tag,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  BankAccount,
  Client,
  CostCenter,
  ExpenseCategory,
  RevenueCategory,
  StandardPaymentMethod,
  StatementBatchSummary,
  StatementReviewRow,
} from '../../types';
import { formatCurrency, formatDate } from '../../lib/utils';
import { maskCpfsInText, PAYMENT_METHOD_OPTIONS } from '../../lib/assistantUtils';

interface StatementReviewTableProps {
  statement: StatementBatchSummary;
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  costCenters: CostCenter[];
  clients: Client[];
  bankAccounts: BankAccount[];
  isReadOnly?: boolean;
  onUpdateStatement: (updated: StatementBatchSummary) => void;
  onCommitBatch: (statement: StatementBatchSummary) => Promise<void>;
  onPreviewAttachment?: (storagePath: string, title?: string) => void;
}

export const StatementReviewTable: React.FC<StatementReviewTableProps> = ({
  statement,
  expenseCategories,
  revenueCategories,
  costCenters,
  clients,
  bankAccounts,
  isReadOnly = false,
  onUpdateStatement,
  onCommitBatch,
  onPreviewAttachment,
}) => {
  const [filterSituation, setFilterSituation] = useState<'ALL' | 'novo' | 'ja_lancado' | 'precisa_atencao'>('ALL');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Bulk edit controls
  const [bulkCategoryId, setBulkCategoryId] = useState<string>('');
  const [bulkCostCenterId, setBulkCostCenterId] = useState<string>('');

  const isProcessed = Boolean(statement.processedAt && statement.processedStats);

  const counts = useMemo(() => {
    let novo = 0;
    let ja_lancado = 0;
    let precisa_atencao = 0;
    for (const r of statement.rows) {
      if (r.situation === 'novo') novo++;
      else if (r.situation === 'ja_lancado') ja_lancado++;
      else if (r.situation === 'precisa_atencao') precisa_atencao++;
    }
    return {
      total: statement.rows.length,
      novo,
      ja_lancado,
      precisa_atencao,
    };
  }, [statement.rows]);

  const filteredRows = useMemo(() => {
    if (filterSituation === 'ALL') return statement.rows;
    return statement.rows.filter((r) => r.situation === filterSituation);
  }, [statement.rows, filterSituation]);

  const selectedRows = useMemo(
    () => statement.rows.filter((r) => r.selected && r.actionMode !== 'ignore' && r.entryKind !== 'transfer'),
    [statement.rows]
  );

  const selectionSummary = useMemo(() => {
    let outflows = 0;
    let inflows = 0;
    let settleCount = 0;
    let missingCategoryCount = 0;

    for (const r of selectedRows) {
      if (r.actionMode === 'settle') {
        settleCount++;
      } else if (!r.category_id) {
        missingCategoryCount++;
      }
      if (r.entryKind === 'expense') outflows += r.amount;
      else if (r.entryKind === 'revenue') inflows += r.amount;
    }

    return {
      count: selectedRows.length,
      outflows,
      inflows,
      settleCount,
      missingCategoryCount,
    };
  }, [selectedRows]);

  const updateRow = (rowId: string, patch: Partial<StatementReviewRow>) => {
    if (isProcessed || isReadOnly) return;
    const nextRows = statement.rows.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r));
    onUpdateStatement({ ...statement, rows: nextRows });
  };

  const handleSelectAllNew = () => {
    if (isProcessed || isReadOnly) return;
    const nextRows = statement.rows.map((r) => {
      if (r.entryKind === 'transfer') return { ...r, selected: false };
      if (r.situation === 'novo' || (r.situation === 'ja_lancado' && r.matchedPendingSettlement)) {
        return {
          ...r,
          selected: true,
          actionMode: r.matchedPendingSettlement ? ('settle' as const) : ('create' as const),
        };
      }
      return r;
    });
    onUpdateStatement({ ...statement, rows: nextRows });
  };

  const handleUnselectAll = () => {
    if (isProcessed || isReadOnly) return;
    const nextRows = statement.rows.map((r) => ({ ...r, selected: false }));
    onUpdateStatement({ ...statement, rows: nextRows });
  };

  const handleApplyBulk = () => {
    if (isProcessed || isReadOnly) return;
    if (!bulkCategoryId && !bulkCostCenterId) return;

    const isBulkExpCat = expenseCategories.some((c) => c.id === bulkCategoryId);
    const isBulkRevCat = revenueCategories.some((c) => c.id === bulkCategoryId);

    const nextRows = statement.rows.map((r) => {
      if (!r.selected || r.entryKind === 'transfer' || r.actionMode === 'settle') return r;
      const updated = { ...r };
      if (bulkCostCenterId) {
        updated.cost_center_id = bulkCostCenterId === '__NONE__' ? undefined : bulkCostCenterId;
      }
      if (bulkCategoryId) {
        if (r.entryKind === 'expense' && isBulkExpCat) {
          updated.category_id = bulkCategoryId;
        } else if (r.entryKind === 'revenue' && isBulkRevCat) {
          updated.category_id = bulkCategoryId;
        }
      }
      return updated;
    });

    onUpdateStatement({ ...statement, rows: nextRows });
  };

  const handleCommit = async () => {
    if (isProcessed || isReadOnly || selectionSummary.count === 0) return;
    if (selectionSummary.missingCategoryCount > 0) {
      setSubmitError(
        `Há ${selectionSummary.missingCategoryCount} lançamento(s) selecionado(s) sem categoria DRE definida.`
      );
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await onCommitBatch(statement);
    } catch (err: any) {
      setSubmitError(err?.message || 'Não foi possível gravar o lote do extrato.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const bankLabel =
    statement.bankAccountName ||
    bankAccounts.find((b) => b.id === statement.bankAccountId)?.name ||
    'Conta bancária';

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs text-xs space-y-0">
      {/* Header Summary */}
      <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px] uppercase">
              Extrato {statement.fileFormat}
            </span>
            <span className="font-bold text-slate-800 text-sm">{statement.fileName}</span>
            <span className="text-slate-500">• Conta: {bankLabel}</span>
            {statement.anexoUrl && onPreviewAttachment && (
              <button
                type="button"
                onClick={() => onPreviewAttachment(statement.anexoUrl!, statement.fileName)}
                className="inline-flex items-center gap-1 text-blue-600 hover:underline font-semibold cursor-pointer"
              >
                <Paperclip className="w-3 h-3" />
                <span>Ver arquivo</span>
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {counts.total} transações identificadas • {counts.novo} novas • {counts.ja_lancado} conciliadas/já lançadas •{' '}
            {counts.precisa_atencao} requerem atenção
          </p>
        </div>

        {(statement.openingBalance != null || statement.closingBalance != null) && (
          <div className="flex items-center gap-3 bg-white px-3 py-2 rounded-lg border border-slate-200 font-mono text-[11px]">
            {statement.openingBalance != null && (
              <div>
                <span className="text-slate-400 block text-[9px] uppercase">Saldo inicial</span>
                <span className="font-bold text-slate-700">{formatCurrency(statement.openingBalance)}</span>
              </div>
            )}
            {statement.closingBalance != null && (
              <div className="pl-3 border-l border-slate-200">
                <span className="text-slate-400 block text-[9px] uppercase">Saldo final extrato</span>
                <span className="font-bold text-blue-700">{formatCurrency(statement.closingBalance)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* PDF / Mathematical Balance Warning */}
      {statement.balanceMismatchWarning && (
        <div className="mx-4 mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-[11px] leading-relaxed">
            <strong className="block">Conferência de saldo com divergência:</strong>
            <span>{statement.balanceMismatchWarning}</span>
          </div>
        </div>
      )}

      {/* Post-Launch Summary Banner */}
      {isProcessed && statement.processedStats && (
        <div className="m-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3">
          <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span>Extrato conciliado e gravado com sucesso!</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
            <div className="bg-white p-2.5 rounded-lg border border-emerald-100">
              <span className="text-slate-400 block">Novos lançamentos</span>
              <span className="font-bold text-slate-800">
                {statement.processedStats.createdExpenses} despesas / {statement.processedStats.createdRevenues} receitas
              </span>
            </div>
            <div className="bg-white p-2.5 rounded-lg border border-emerald-100">
              <span className="text-slate-400 block">Baixas realizadas</span>
              <span className="font-bold text-indigo-700">
                {statement.processedStats.settledCount} título(s) quitado(s)
              </span>
            </div>
            <div className="bg-white p-2.5 rounded-lg border border-emerald-100">
              <span className="text-slate-400 block">Saldo no sistema após lote</span>
              <span className="font-mono font-bold text-slate-800">
                {formatCurrency(statement.processedStats.systemBalanceAfter)}
              </span>
            </div>
            <div className="bg-white p-2.5 rounded-lg border border-emerald-100">
              <span className="text-slate-400 block">Saldo final do extrato</span>
              <span className="font-mono font-bold text-blue-700">
                {statement.processedStats.statementClosingBalance != null
                  ? formatCurrency(statement.processedStats.statementClosingBalance)
                  : 'Não informado'}
              </span>
            </div>
          </div>

          {statement.processedStats.balanceDifference != null &&
            Math.abs(statement.processedStats.balanceDifference) > 0.05 && (
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Diferença de {formatCurrency(statement.processedStats.balanceDifference)} entre o saldo do sistema e o saldo final do extrato. Verifique o saldo inicial da conta bancária ou lançamentos não incluídos.
                </span>
              </div>
            )}
        </div>
      )}

      {/* Filter & Bulk Action Toolbar */}
      {!isProcessed && (
        <div className="p-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-white">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-slate-400 mr-1 inline-flex items-center gap-1">
              <Filter className="w-3 h-3" /> Filtro:
            </span>
            {(
              [
                { id: 'ALL', label: `Todos (${counts.total})` },
                { id: 'novo', label: `Novos (${counts.novo})` },
                { id: 'ja_lancado', label: `Já lançados / Baixa (${counts.ja_lancado})` },
                { id: 'precisa_atencao', label: `Atenção (${counts.precisa_atencao})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterSituation(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  filterSituation === tab.id
                    ? 'bg-slate-800 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!isReadOnly && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSelectAllNew}
                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-[11px] cursor-pointer"
              >
                Selecionar novos & baixas
              </button>
              <button
                type="button"
                onClick={handleUnselectAll}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-semibold text-[11px] cursor-pointer"
              >
                Limpar seleção
              </button>

              {selectionSummary.count > 0 && (
                <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200 flex-wrap">
                  <select
                    value={bulkCategoryId}
                    onChange={(e) => setBulkCategoryId(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700 outline-none max-w-[170px]"
                  >
                    <option value="">Categoria em massa...</option>
                    {expenseCategories.length > 0 && (
                      <optgroup label="Categorias de Despesa">
                        {expenseCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            [Saída] {c.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {revenueCategories.length > 0 && (
                      <optgroup label="Categorias de Receita">
                        {revenueCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            [Entrada] {c.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  <select
                    value={bulkCostCenterId}
                    onChange={(e) => setBulkCostCenterId(e.target.value)}
                    className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700 outline-none max-w-[140px]"
                  >
                    <option value="">Centro em massa...</option>
                    <option value="__NONE__">Geral (sem centro)</option>
                    {costCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>
                        {cc.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={handleApplyBulk}
                    disabled={!bulkCategoryId && !bulkCostCenterId}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white font-semibold text-[11px] cursor-pointer"
                  >
                    Aplicar ({selectionSummary.count})
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Review Table */}
      <div className="overflow-x-auto max-h-[460px]">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 bg-slate-50 z-10 border-b border-slate-200">
            <tr className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">
              <th className="py-2.5 px-3 w-8 text-center">Sel.</th>
              <th className="py-2.5 px-2.5">Data</th>
              <th className="py-2.5 px-2.5 min-w-[200px]">Descrição & Fornecedor/Cliente</th>
              <th className="py-2.5 px-2.5 text-right">Valor</th>
              <th className="py-2.5 px-2.5">Tipo</th>
              <th className="py-2.5 px-2.5 min-w-[220px]">Classificação DRE & Centro</th>
              <th className="py-2.5 px-3 min-w-[180px]">Situação & Conciliação</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  Nenhuma linha encontrada para este filtro.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const cats = row.entryKind === 'expense' ? expenseCategories : revenueCategories;
                const maskedDesc = maskCpfsInText(row.originalDescription);
                const rowDisabled = isProcessed || isReadOnly;

                return (
                  <tr
                    key={row.rowId}
                    className={`border-b border-slate-100 text-[11px] transition-colors ${
                      row.selected ? 'bg-blue-50/25' : 'bg-white opacity-75'
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="py-2.5 px-3 text-center align-top">
                      <input
                        type="checkbox"
                        disabled={rowDisabled || row.entryKind === 'transfer'}
                        checked={row.selected}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateRow(row.rowId, {
                            selected: checked,
                            actionMode: !checked
                              ? 'ignore'
                              : row.matchedPendingSettlement
                              ? 'settle'
                              : 'create',
                          });
                        }}
                        className="rounded border-slate-300 text-blue-600 cursor-pointer"
                      />
                    </td>

                    {/* Data */}
                    <td className="py-2.5 px-2.5 font-mono text-slate-600 whitespace-nowrap align-top">
                      {formatDate(row.date)}
                    </td>

                    {/* Descrição & Contraparte */}
                    <td className="py-2.5 px-2.5 align-top space-y-1">
                      <div className="text-slate-700 font-medium break-words" title={maskedDesc}>
                        {maskedDesc}
                      </div>
                      <input
                        type="text"
                        disabled={rowDisabled || row.actionMode === 'settle'}
                        value={row.supplierOrClientName}
                        placeholder={row.entryKind === 'revenue' ? 'Cliente' : 'Fornecedor'}
                        onChange={(e) =>
                          updateRow(row.rowId, { supplierOrClientName: e.target.value })
                        }
                        className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-800 outline-none focus:border-blue-500 disabled:opacity-60"
                      />
                      {row.entryKind === 'revenue' && !rowDisabled && row.actionMode === 'create' && (
                        <select
                          value={row.client_id || ''}
                          onChange={(e) =>
                            updateRow(row.rowId, { client_id: e.target.value || undefined })
                          }
                          className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-[10px] text-slate-600 outline-none"
                        >
                          <option value="">Cliente avulso</option>
                          {clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>

                    {/* Valor */}
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono font-bold whitespace-nowrap align-top ${
                        row.entryKind === 'transfer'
                          ? 'text-slate-500'
                          : row.direction === 'outflow'
                          ? 'text-rose-600'
                          : 'text-emerald-600'
                      }`}
                    >
                      {row.direction === 'outflow' ? '-' : '+'}
                      {formatCurrency(row.amount)}
                    </td>

                    {/* Tipo */}
                    <td className="py-2.5 px-2.5 align-top">
                      <select
                        disabled={rowDisabled}
                        value={row.entryKind}
                        onChange={(e) => {
                          const nextKind = e.target.value as 'expense' | 'revenue' | 'transfer';
                          const nextCats = nextKind === 'expense' ? expenseCategories : revenueCategories;
                          updateRow(row.rowId, {
                            entryKind: nextKind,
                            category_id: nextKind === 'transfer' ? '' : nextCats[0]?.id || '',
                            selected: nextKind === 'transfer' ? false : row.selected,
                            actionMode: nextKind === 'transfer' ? 'ignore' : 'create',
                          });
                        }}
                        className="px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-semibold text-slate-700 outline-none cursor-pointer"
                      >
                        {row.direction === 'outflow' ? (
                          <>
                            <option value="expense">Saída (Despesa)</option>
                            <option value="transfer">Transferência</option>
                          </>
                        ) : (
                          <>
                            <option value="revenue">Entrada (Receita)</option>
                            <option value="transfer">Transferência</option>
                          </>
                        )}
                      </select>
                    </td>

                    {/* Sugestão DRE & Centro & Pagto */}
                    <td className="py-2.5 px-2.5 align-top space-y-1">
                      {row.entryKind === 'transfer' ? (
                        <span className="text-[10px] text-slate-400 italic">
                          Transferência entre contas (fora da DRE)
                        </span>
                      ) : row.actionMode === 'settle' ? (
                        <span className="text-[11px] text-indigo-700 font-semibold block">
                          Usará classificação do título existente
                        </span>
                      ) : (
                        <>
                          <select
                            disabled={rowDisabled}
                            value={row.category_id}
                            onChange={(e) => updateRow(row.rowId, { category_id: e.target.value })}
                            className={`w-full px-2 py-1 bg-white border rounded text-[11px] outline-none ${
                              !row.category_id ? 'border-amber-400 bg-amber-50' : 'border-slate-200'
                            }`}
                          >
                            <option value="">Selecione a categoria...</option>
                            {cats.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>

                          <div className="grid grid-cols-2 gap-1">
                            <select
                              disabled={rowDisabled}
                              value={row.cost_center_id || ''}
                              onChange={(e) =>
                                updateRow(row.rowId, { cost_center_id: e.target.value || undefined })
                              }
                              className="px-1.5 py-0.5 bg-slate-50 border border-slate-200 rounded text-[10px] text-slate-600 outline-none"
                            >
                              <option value="">Centro: Geral</option>
                              {costCenters.map((cc) => (
                                <option key={cc.id} value={cc.id}>
                                  {cc.name}
                                </option>
                              ))}
                            </select>

                            <select
                              disabled={rowDisabled}
                              value={row.payment_method}
                              onChange={(e) =>
                                updateRow(row.rowId, {
                                  payment_method: e.target.value as StandardPaymentMethod,
                                })
                              }
                              className="px-1.5 py-0.5 bg-slate-50 border border-slate-200 rounded text-[10px] text-slate-600 outline-none"
                            >
                              {PAYMENT_METHOD_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {row.entryKind === 'expense' && (
                            <label className="inline-flex items-center gap-1 text-[10px] text-purple-700 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={rowDisabled}
                                checked={row.is_equity_movement}
                                onChange={(e) =>
                                  updateRow(row.rowId, { is_equity_movement: e.target.checked })
                                }
                                className="rounded border-purple-300 text-purple-600"
                              />
                              <span>Mov. de sócios</span>
                            </label>
                          )}
                        </>
                      )}
                    </td>

                    {/* Situação & Conciliação */}
                    <td className="py-2.5 px-3 align-top space-y-1.5">
                      {row.situation === 'novo' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Novo
                        </span>
                      )}

                      {row.situation === 'ja_lancado' && (
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              row.matchedPendingSettlement
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {row.matchedPendingSettlement ? 'Título em aberto' : 'Já lançado'}
                          </span>
                          {row.situationReason && (
                            <p className="text-[10px] text-slate-500 leading-snug">
                              {row.situationReason}
                            </p>
                          )}
                          {row.matchedPendingSettlement && !rowDisabled && (
                            <div className="flex flex-col gap-1 pt-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  updateRow(row.rowId, {
                                    actionMode: 'settle',
                                    selected: true,
                                  })
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold text-left cursor-pointer border ${
                                  row.actionMode === 'settle' && row.selected
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                                }`}
                              >
                                ✓ Dar baixa no título
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateRow(row.rowId, {
                                    actionMode: 'create',
                                    selected: true,
                                  })
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold text-left cursor-pointer border ${
                                  row.actionMode === 'create' && row.selected
                                    ? 'bg-slate-800 text-white border-slate-800'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                Lançar como novo
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {row.situation === 'precisa_atencao' && (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <AlertTriangle className="w-3 h-3" /> Precisa de atenção
                          </span>
                          {row.situationReason && (
                            <p className="text-[10px] text-amber-800 leading-snug">
                              {row.situationReason}
                            </p>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Action Bar */}
      {!isProcessed && (
        <div className="p-4 bg-slate-50 border-t border-slate-200 space-y-2.5">
          {submitError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-[11px] font-medium">
              {submitError}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-4 flex-wrap text-[11px]">
              <span className="text-slate-600">
                Selecionados: <strong className="text-slate-900">{selectionSummary.count}</strong>
              </span>
              <span className="text-rose-700 font-mono font-semibold">
                Saídas: {formatCurrency(selectionSummary.outflows)}
              </span>
              <span className="text-emerald-700 font-mono font-semibold">
                Entradas: {formatCurrency(selectionSummary.inflows)}
              </span>
              {selectionSummary.settleCount > 0 && (
                <span className="text-indigo-700 font-semibold">
                  ({selectionSummary.settleCount} baixa(s) de título)
                </span>
              )}
            </div>

            {!isReadOnly && (
              <button
                type="button"
                disabled={
                  isSubmitting ||
                  selectionSummary.count === 0 ||
                  selectionSummary.missingCategoryCount > 0
                }
                onClick={handleCommit}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold font-heading shadow-xs transition-all cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Gravando lote...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>Lançar selecionados ({selectionSummary.count})</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
