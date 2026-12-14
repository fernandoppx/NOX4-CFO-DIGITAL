import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Edit3,
  Paperclip,
  RotateCcw,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  AssistantProposedEntry,
  BankAccount,
  Client,
  CostCenter,
  ExpenseCategory,
  Product,
  RevenueCategory,
  StandardPaymentMethod,
  TransactionStatus,
} from '../../types';
import { formatCurrency, formatDate } from '../../lib/utils';
import {
  getAssistantEntryCardState,
  getPaymentMethodLabel,
  isPendingCardStale,
  maskCpfLgpd,
  PAYMENT_METHOD_OPTIONS,
} from '../../lib/assistantUtils';

interface TransactionConfirmationCardProps {
  entry: AssistantProposedEntry;
  messageCreatedAt?: string;
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  costCenters: CostCenter[];
  clients: Client[];
  products: Product[];
  bankAccounts: BankAccount[];
  isReadOnly?: boolean;
  isSubmitting?: boolean;
  onUpdateEntry: (updated: AssistantProposedEntry, options?: { immediate?: boolean }) => void;
  onConfirmEntry: (entry: AssistantProposedEntry) => Promise<void>;
  onDiscardEntry: (tempId: string) => void;
  onUndoConfirmed?: (entry: AssistantProposedEntry) => Promise<void>;
  onSaveRule?: (entry: AssistantProposedEntry) => Promise<void>;
  onDismissRulePrompt?: (tempId: string) => void;
  onNavigateTab?: (tab: 'expenses' | 'revenues', options?: { competenceDate?: string }) => void;
  onNavigateSettingsRules?: () => void;
  onPreviewAttachment?: (path: string, title?: string) => void;
  /** O lançamento confirmado não existe mais no banco (foi excluído depois em Despesas/Receitas) */
  isMissingFromBooks?: boolean;
}

export const TransactionConfirmationCard: React.FC<TransactionConfirmationCardProps> = ({
  entry,
  messageCreatedAt,
  expenseCategories,
  revenueCategories,
  costCenters,
  clients,
  products,
  bankAccounts,
  isReadOnly = false,
  isSubmitting = false,
  onUpdateEntry,
  onConfirmEntry,
  onDiscardEntry,
  onUndoConfirmed,
  onSaveRule,
  onDismissRulePrompt,
  onNavigateTab,
  onNavigateSettingsRules,
  onPreviewAttachment,
  isMissingFromBooks = false,
}) => {
  const cardState = getAssistantEntryCardState(entry);
  const isStalePending = isPendingCardStale(entry, messageCreatedAt);
  const [isEditing, setIsEditing] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => isStalePending);

  useEffect(() => {
    if (isStalePending) {
      setIsCollapsed(true);
    }
  }, [isStalePending]);

  if (cardState === 'desfeito') {
    return (
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <RotateCcw className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            Lançamento desfeito: <strong className="text-slate-600">{entry.description}</strong> (
            {formatCurrency(entry.amount)})
          </span>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 font-semibold text-[10px] shrink-0">
          Desfeito
        </span>
      </div>
    );
  }

  if (cardState === 'descartado') {
    return (
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-400 italic flex items-center justify-between gap-2">
        <span className="truncate">Lançamento descartado: {entry.description}</span>
        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 not-italic font-semibold text-[10px] shrink-0">
          Descartado
        </span>
      </div>
    );
  }

  const isExpense = entry.kind === 'expense';
  const categories = isExpense ? expenseCategories : revenueCategories;
  const selectedCategory = categories.find((c) => c.id === entry.category_id);
  const selectedCostCenter = costCenters.find((cc) => cc.id === entry.cost_center_id);
  const activeBankAccounts = bankAccounts.filter((b) => b.active !== false);
  const effectiveBankId =
    entry.conta_bancaria_id && activeBankAccounts.some((b) => b.id === entry.conta_bancaria_id)
      ? entry.conta_bancaria_id
      : activeBankAccounts.length === 1
      ? activeBankAccounts[0].id
      : '';
  const selectedBank =
    activeBankAccounts.find((b) => b.id === effectiveBankId) ||
    bankAccounts.find((b) => b.id === entry.conta_bancaria_id);

  // Permite desfazer por até 24h após confirmação
  const canUndo = Boolean(
    cardState === 'lancado' &&
      entry.confirmed_id &&
      (!entry.confirmed_at ||
        Date.now() - new Date(entry.confirmed_at).getTime() <= 24 * 60 * 60 * 1000)
  );

  // Verifica se o usuário alterou categoria ou centro de resultado antes de confirmar (para propor regra aprendida)
  const categoryChanged =
    entry.ai_suggested_category_id && entry.ai_suggested_category_id !== entry.category_id;
  const costCenterChanged =
    entry.ai_suggested_cost_center_id && entry.ai_suggested_cost_center_id !== entry.cost_center_id;
  const shouldOfferRule =
    cardState === 'lancado' &&
    Boolean(entry.confirmed_id) &&
    !entry.rule_prompt_handled &&
    (categoryChanged || costCenterChanged) &&
    Boolean(entry.supplier || entry.description);

  // Lançado pelo assistente, mas excluído depois fora do chat: o card não pode continuar
  // dizendo "Lançado ✓" para um valor que não está mais na DRE nem no fluxo de caixa.
  if (cardState === 'lancado' && isMissingFromBooks) {
    return (
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 text-xs">
        <div className="font-bold text-amber-900 flex items-center gap-1.5 flex-wrap">
          <span>Lançado e depois excluído</span>
          <span className="text-slate-700 font-semibold truncate">{entry.description}</span>
        </div>
        <div className="text-[11px] text-amber-800/90 mt-0.5">
          <span className="font-mono font-bold">{formatCurrency(entry.amount)}</span> • Comp:{' '}
          {formatDate(entry.competence_date)} • Este lançamento não está mais em{' '}
          {isExpense ? 'Despesas' : 'Receitas'} e não entra nos relatórios.
        </div>
      </div>
    );
  }

  // Estado Pós-Confirmação ("Lançado ✓")
  if (cardState === 'lancado') {
    return (
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2.5 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-emerald-600 text-white shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-emerald-900 flex items-center gap-1.5 flex-wrap">
                <span>Lançado ✓</span>
                <span className="text-slate-700 font-semibold truncate">{entry.description}</span>
              </div>
              <div className="text-[11px] text-emerald-800/80 flex items-center gap-2 flex-wrap mt-0.5">
                <span className="font-mono font-bold">{formatCurrency(entry.amount)}</span>
                <span>•</span>
                <span>{selectedCategory?.name || 'Categoria'}</span>
                <span>•</span>
                <span>Comp: {formatDate(entry.competence_date)}</span>
                {entry.anexo_url && onPreviewAttachment && (
                  <button
                    type="button"
                    onClick={() => onPreviewAttachment(entry.anexo_url!, entry.description)}
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline cursor-pointer"
                  >
                    <Paperclip className="w-3 h-3" />
                    <span>Comprovante</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() =>
                  onNavigateTab(isExpense ? 'expenses' : 'revenues', {
                    competenceDate: entry.competence_date,
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100/50 cursor-pointer"
              >
                <span>Ver em {isExpense ? 'Despesas' : 'Receitas'}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {canUndo && onUndoConfirmed && !isReadOnly && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => onUndoConfirmed(entry)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Desfazer</span>
              </button>
            )}
          </div>
        </div>

        {/* Oferta de Regra Aprendida */}
        {shouldOfferRule && onSaveRule && onDismissRulePrompt && (
          <div className="p-2.5 bg-white border border-blue-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-700">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                Sempre classificar <strong>{entry.supplier || entry.description}</strong> como{' '}
                <strong>{selectedCategory?.name}</strong>?
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onSaveRule(entry)}
                className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px] cursor-pointer"
              >
                Sim, salvar regra
              </button>
              <button
                type="button"
                onClick={() => onDismissRulePrompt(entry.tempId)}
                className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 font-medium text-[11px] cursor-pointer"
              >
                Só desta vez
              </button>
            </div>
          </div>
        )}

        {/* Confirmação de regra salva */}
        {entry.rule_saved && (
          <div className="px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between gap-2 text-[11px] text-blue-800">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Regra salva ✓</span>
            </span>
            {onNavigateSettingsRules && (
              <button
                type="button"
                onClick={onNavigateSettingsRules}
                className="font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Ver em Configurações &gt; Regras
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const hasAlreadyRecordedDuplicate = Boolean(entry.duplicate_existing_id);
  const hasUnresolvedDuplicate = Boolean(entry.duplicate_warning && !entry.duplicate_override);
  const isMissingCategory = !entry.category_id || !selectedCategory;

  if (isStalePending && isCollapsed) {
    return (
      <div className="bg-amber-50/60 border border-amber-300 rounded-xl p-3 text-xs flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-amber-100 text-amber-700 shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-amber-900">
              Pendente antigo — revise antes de confirmar
            </div>
            <div className="text-[11px] text-slate-600 truncate mt-0.5">
              {isExpense ? 'Despesa' : 'Receita'} • {entry.description} •{' '}
              <span className="font-mono font-semibold">{formatCurrency(entry.amount)}</span> •{' '}
              {formatDate(entry.competence_date)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsCollapsed(false)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100/50 cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
            <span>Revisar</span>
          </button>
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => onDiscardEntry(entry.tempId)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`bg-white border rounded-xl p-4 shadow-xs space-y-3 text-xs ${
        hasAlreadyRecordedDuplicate
          ? 'border-rose-300 ring-1 ring-rose-200'
          : hasUnresolvedDuplicate || isMissingCategory || isStalePending
          ? 'border-amber-300 ring-1 ring-amber-200'
          : 'border-slate-200'
      }`}
    >
      {/* Stale Pending Warning Banner (> 7 days) */}
      {isStalePending && (
        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-2 text-amber-900">
          <div className="flex items-center gap-2 text-[11px] font-semibold">
            <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Pendente antigo — revise antes de confirmar</span>
          </div>
          <button
            type="button"
            onClick={() => setIsCollapsed(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-amber-200 text-[11px] font-semibold text-amber-800 hover:bg-amber-100/50 cursor-pointer shrink-0"
          >
            <ChevronUp className="w-3 h-3" />
            <span>Recolher</span>
          </button>
        </div>
      )}
      {/* Card Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`p-2 rounded-lg shrink-0 ${
              isExpense
                ? 'bg-rose-50 text-rose-600 border border-rose-100'
                : 'bg-blue-50 text-blue-600 border border-blue-100'
            }`}
          >
            {isExpense ? <TrendingDown className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                  isExpense ? 'bg-rose-50 text-rose-700' : 'bg-blue-50 text-blue-700'
                }`}
              >
                {isExpense ? 'Despesa' : 'Receita'}
              </span>
              {entry.matched_rule_id && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                  Regra aplicada
                </span>
              )}
              {entry.is_equity_movement && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700">
                  Sócios (Fora DRE)
                </span>
              )}
              {entry.installment_label && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                  Parcela {entry.installment_label}
                </span>
              )}
            </div>
            <h4 className="text-sm font-bold text-slate-800 mt-1 break-words">
              {entry.description}
            </h4>
            <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap mt-0.5">
              {entry.supplier && (
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3 h-3 text-slate-400" />
                  {entry.supplier}
                </span>
              )}
              {entry.document_masked && (
                <span className="font-mono text-slate-400">
                  Doc: {maskCpfLgpd(entry.document_masked)}
                </span>
              )}
              {entry.anexo_url && onPreviewAttachment && (
                <button
                  type="button"
                  onClick={() => onPreviewAttachment(entry.anexo_url!, entry.description)}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium cursor-pointer"
                >
                  <Paperclip className="w-3 h-3" />
                  <span>Ver comprovante</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="text-right shrink-0">
          <div
            className={`text-base font-mono font-bold ${
              isExpense ? 'text-rose-600' : 'text-emerald-600'
            }`}
          >
            {formatCurrency(entry.amount)}
          </div>
          <div className="text-[10px] text-slate-500 font-medium">
            {entry.status === 'paid'
              ? 'Pago'
              : entry.status === 'received'
              ? 'Recebido'
              : entry.status === 'overdue'
              ? 'Vencido'
              : entry.status === 'cancelled'
              ? 'Cancelado'
              : isExpense
              ? 'A Pagar'
              : 'A Receber'}
          </div>
        </div>
      </div>

      {/* Hard Deduplication Banner (hash_deduplicacao already exists in DB) */}
      {hasAlreadyRecordedDuplicate && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-start gap-2 text-rose-900">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <strong className="block">Este lançamento já foi gravado</strong>
              <span className="text-rose-800">
                Já existe um registro idêntico salvo para esta empresa no banco de dados.
              </span>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() =>
                onNavigateTab(
                  (entry.duplicate_existing_kind || entry.kind) === 'expense'
                    ? 'expenses'
                    : 'revenues',
                  {
                    competenceDate: entry.duplicate_existing_competence_date || entry.competence_date,
                  }
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-800 font-semibold hover:bg-rose-100/60 cursor-pointer shrink-0"
            >
              <span>
                Ver em{' '}
                {(entry.duplicate_existing_kind || entry.kind) === 'expense'
                  ? 'Despesas'
                  : 'Receitas'}
              </span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Duplicate Warning Banner */}
      {hasUnresolvedDuplicate && entry.duplicate_warning && !hasAlreadyRecordedDuplicate && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
          <div className="flex items-start gap-2 text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <strong className="block">Possível lançamento duplicado encontrado!</strong>
              <span>{entry.duplicate_warning.reason}</span>
              <span className="block text-amber-800/80 mt-0.5">
                Existente: "{entry.duplicate_warning.description}" —{' '}
                {formatCurrency(entry.duplicate_warning.amount)} em{' '}
                {formatDate(entry.duplicate_warning.date)}
              </span>
            </div>
          </div>
          {!isReadOnly && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateEntry({ ...entry, duplicate_override: true })}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] cursor-pointer"
              >
                É outro gasto, lançar mesmo assim
              </button>
              <button
                type="button"
                onClick={() => onDiscardEntry(entry.tempId)}
                className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 font-semibold text-[11px] hover:bg-amber-100/50 cursor-pointer"
              >
                Não lançar
              </button>
            </div>
          )}
        </div>
      )}

      {/* Missing Category Warning Banner */}
      {isMissingCategory && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
          <div className="flex items-start gap-2 text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <strong className="block">Escolha a categoria</strong>
              <span>
                Não foi possível identificar a categoria com segurança. Selecione a categoria DRE correta antes de confirmar.
              </span>
            </div>
          </div>
          {!isReadOnly && (
            <select
              value={entry.category_id || ''}
              onChange={(e) => onUpdateEntry({ ...entry, category_id: e.target.value })}
              aria-label="Escolha a categoria"
              className="w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-slate-800 font-semibold outline-none cursor-pointer focus:border-blue-500"
            >
              <option value="">Escolha a categoria...</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Compact Summary Pills / Grid */}
      {!isEditing ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 bg-slate-50 rounded-lg border border-slate-100 text-[11px]">
          <div>
            <span className="text-slate-400 block text-[10px]">Categoria DRE</span>
            <span
              className={`font-semibold truncate block ${
                selectedCategory ? 'text-slate-700' : 'text-amber-700'
              }`}
            >
              {selectedCategory?.name || 'Escolha a categoria'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Forma de pagto</span>
            <span className="font-semibold text-slate-700 flex items-center gap-1">
              <CreditCard className="w-3 h-3 text-slate-400" />
              {getPaymentMethodLabel(entry.payment_method)}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Competência / Venc.</span>
            <span className="font-mono font-semibold text-slate-700">
              {formatDate(entry.competence_date)} / {formatDate(entry.due_date)}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px]">Centro / Conta</span>
            <span className="font-semibold text-slate-700 truncate block">
              {selectedCostCenter?.name || 'Geral'}
              {isReadOnly || activeBankAccounts.length === 0
                ? selectedBank
                  ? ` • ${selectedBank.name}`
                  : ''
                : ''}
            </span>
            {!isReadOnly && activeBankAccounts.length > 0 && (
              <select
                value={effectiveBankId}
                onChange={(e) =>
                  onUpdateEntry({ ...entry, conta_bancaria_id: e.target.value || undefined })
                }
                aria-label="Conta bancária"
                className="mt-1 w-full px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-semibold text-slate-700 outline-none cursor-pointer focus:border-blue-500"
              >
                <option value="">Conta não informada</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bank ? `${b.name} (${b.bank})` : b.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      ) : (
        /* Full Editable Mode */
        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Descrição *
              </label>
              <input
                type="text"
                value={entry.description}
                onChange={(e) =>
                  onUpdateEntry({ ...entry, description: e.target.value }, { immediate: false })
                }
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500"
              />
            </div>

            {isExpense ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Fornecedor / Credor
                </label>
                <input
                  type="text"
                  value={entry.supplier || ''}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, supplier: e.target.value }, { immediate: false })
                  }
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Cliente
                </label>
                <select
                  value={entry.client_id || ''}
                  onChange={(e) => onUpdateEntry({ ...entry, client_id: e.target.value || undefined })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
                >
                  <option value="">Cliente avulso</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Categoria DRE *
              </label>
              <select
                value={entry.category_id || ''}
                onChange={(e) => onUpdateEntry({ ...entry, category_id: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                <option value="">Escolha a categoria...</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Valor (R$) *
              </label>
              <input
                type="number"
                step="0.01"
                value={entry.amount}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0;
                  onUpdateEntry(
                    {
                      ...entry,
                      amount: val,
                      gross_amount: isExpense ? undefined : val,
                    },
                    { immediate: false }
                  );
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold text-slate-800 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Forma de Pagamento
              </label>
              <select
                value={entry.payment_method}
                onChange={(e) =>
                  onUpdateEntry({
                    ...entry,
                    payment_method: e.target.value as StandardPaymentMethod,
                  })
                }
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                {PAYMENT_METHOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Centro de Resultado
              </label>
              <select
                value={entry.cost_center_id || ''}
                onChange={(e) =>
                  onUpdateEntry({ ...entry, cost_center_id: e.target.value || undefined })
                }
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                <option value="">Geral</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Conta Bancária
              </label>
              <select
                value={effectiveBankId}
                onChange={(e) =>
                  onUpdateEntry({ ...entry, conta_bancaria_id: e.target.value || undefined })
                }
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                <option value="">Não informada</option>
                {activeBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bank ? `${b.name} (${b.bank})` : b.name}
                  </option>
                ))}
              </select>
            </div>

            {isExpense ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Natureza do Custo
                </label>
                <select
                  value={entry.cost_nature || 'VARIABLE'}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, cost_nature: e.target.value as 'FIXED' | 'VARIABLE' })
                  }
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
                >
                  <option value="FIXED">Fixo</option>
                  <option value="VARIABLE">Variável</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Produto / Serviço
                </label>
                <select
                  value={entry.product_id || ''}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, product_id: e.target.value || undefined })
                  }
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
                >
                  <option value="">Serviço avulso</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Competência (DRE)
              </label>
              <input
                type="date"
                value={entry.competence_date}
                onChange={(e) => onUpdateEntry({ ...entry, competence_date: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Vencimento
              </label>
              <input
                type="date"
                value={entry.due_date}
                onChange={(e) => onUpdateEntry({ ...entry, due_date: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
              <select
                value={entry.status}
                onChange={(e) => {
                  const st = e.target.value as TransactionStatus;
                  onUpdateEntry({
                    ...entry,
                    status: st,
                    paid_date: isExpense && st === 'paid' ? entry.paid_date || entry.due_date : undefined,
                    received_date:
                      !isExpense && st === 'received'
                        ? entry.received_date || entry.due_date
                        : undefined,
                  });
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
              >
                {isExpense ? (
                  <>
                    <option value="paid">Pago</option>
                    <option value="pending">A Pagar</option>
                    <option value="overdue">Vencido</option>
                    <option value="cancelled">Cancelado</option>
                  </>
                ) : (
                  <>
                    <option value="received">Recebido</option>
                    <option value="pending">A Receber</option>
                    <option value="overdue">Vencido</option>
                    <option value="cancelled">Cancelado</option>
                  </>
                )}
              </select>
            </div>
          </div>

          {!isExpense && (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Imposto (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={entry.tax_percent ?? 0}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, tax_percent: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Comissão (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={entry.commission_percent ?? 0}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, commission_percent: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Outras ded. (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={entry.other_deductions ?? 0}
                  onChange={(e) =>
                    onUpdateEntry({ ...entry, other_deductions: parseFloat(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono"
                />
              </div>
            </div>
          )}

          {isExpense && (
            <label className="flex items-center gap-2 text-[11px] text-purple-800 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(entry.is_equity_movement)}
                onChange={(e) =>
                  onUpdateEntry({ ...entry, is_equity_movement: e.target.checked })
                }
                className="rounded border-purple-300 text-purple-600"
              />
              <span>Movimentação de sócios (fora da DRE operacional)</span>
            </label>
          )}
        </div>
      )}

      {/* Action Footer */}
      {!isReadOnly && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsEditing((prev) => !prev)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{isEditing ? 'Fechar edição' : 'Editar'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDiscardEntry(entry.tempId)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-600 font-semibold transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
          </div>

          <button
            type="button"
            disabled={
              isSubmitting ||
              hasAlreadyRecordedDuplicate ||
              hasUnresolvedDuplicate ||
              isMissingCategory ||
              entry.amount <= 0
            }
            onClick={() =>
              onConfirmEntry({
                ...entry,
                conta_bancaria_id: effectiveBankId || undefined,
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold shadow-xs transition-all cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Confirmar lançamento</span>
          </button>
        </div>
      )}
    </div>
  );
};
