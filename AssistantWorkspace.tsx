import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  AssistantMessagePayload,
  AssistantMessageRecord,
  AssistantProposedEntry,
  BankAccount,
  ClassificationRule,
  Client,
  CostCenter,
  Expense,
  ExpenseCategory,
  Product,
  Revenue,
  RevenueCategory,
  StandardPaymentMethod,
  StatementBatchSummary,
  StatementReviewRow,
  User,
} from '../../types';
import {
  AI_NETWORK_CLIENT_MESSAGE,
  AI_OVERLOAD_CLIENT_MESSAGE,
  AI_QUOTA_CLIENT_MESSAGE,
  AI_TIMEOUT_CLIENT_MESSAGE,
  AssistantApiError,
  commitStatementBatchToSupabase,
  createBankAccountInSupabase,
  findExistingTransactionByHash,
  interpretReceiptWithAssistant,
  interpretStatementWithAssistant,
  interpretTextWithAssistant,
  isNetworkErrorLike,
  loadAssistantMessages,
  loadClassificationRules,
  saveAssistantMessage,
  updateAssistantMessagePayload,
  uploadAssistantAttachment,
  upsertClassificationRule,
} from '../../lib/assistantClient';
import {
  computeDeduplicationHash,
  findDuplicateMatchesForEntry,
  findStatementMatchForRow,
  getAssistantEntryCardState,
  maskCpfsInText,
  normalizePaymentMethod,
  validateAttachmentFile,
} from '../../lib/assistantUtils';
import {
  detectBankAccountMatch,
  parseCSVStatement,
  parseOFX,
  ParsedStatementResult,
} from '../../lib/statementParser';
import { formatCurrency } from '../../lib/utils';
import { TransactionConfirmationCard } from './TransactionConfirmationCard';
import { StatementReviewTable } from './StatementReviewTable';
import { AssistantUsageBar } from './AssistantUsageBar';
import { greetingFor } from '../../lib/mobileUi';

interface AssistantWorkspaceProps {
  companyId: string;
  companyName: string;
  currentUser: User;
  currentUserRole: string;
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  costCenters: CostCenter[];
  clients: Client[];
  products: Product[];
  bankAccounts: BankAccount[];
  existingExpenses: Expense[];
  existingRevenues: Revenue[];
  onPersistExpense: (exp: Omit<Expense, 'id' | 'created_at'>) => Promise<Expense | null>;
  onPersistRevenue: (rev: Omit<Revenue, 'id' | 'created_at'>) => Promise<Revenue | null>;
  onUndoTransaction: (id: string, kind: 'expense' | 'revenue') => Promise<boolean>;
  onBankAccountCreated: (account: BankAccount) => void;
  onStatementBatchCommitted: (result: {
    insertedExpenses: Expense[];
    insertedRevenues: Revenue[];
    settledExpenseIds: string[];
    settledRevenueIds: string[];
    bankAccountId: string;
    totalOutflows: number;
    totalInflows: number;
  }) => void;
  onNavigateTab?: (
    tab: 'expenses' | 'revenues' | 'settings',
    options?: { competenceDate?: string; settingsSubTab?: 'assistant_rules' | 'categories' }
  ) => void;
  onPreviewAttachment?: (storagePath: string, title?: string) => void;
  compact?: boolean;
  /** Esconde o cabeçalho próprio (o app de celular já mostra um). */
  hideHeader?: boolean;
}

const EXAMPLE_PROMPTS = [
  'Paguei 350 de freelancer de edição no Pix',
  'Boleto da internet 199,90 vence dia 10',
  'Comprei notebook 6x de 800 no cartão',
];

interface PendingStatementUpload {
  file: File;
  format: 'OFX' | 'CSV' | 'PDF';
  parsedResult?: ParsedStatementResult;
  suggestedBankId: string;
}

export const AssistantWorkspace: React.FC<AssistantWorkspaceProps> = ({
  companyId,
  companyName,
  currentUser,
  currentUserRole,
  expenseCategories,
  revenueCategories,
  costCenters,
  clients,
  products,
  bankAccounts,
  existingExpenses,
  existingRevenues,
  onPersistExpense,
  onPersistRevenue,
  onUndoTransaction,
  onBankAccountCreated,
  onStatementBatchCommitted,
  onNavigateTab,
  onPreviewAttachment,
  compact = false,
  hideHeader,
}) => {
  const isViewer = currentUserRole === 'viewer';

  const [messages, setMessages] = useState<AssistantMessageRecord[]>([]);
  const messagesRef = useRef<AssistantMessageRecord[]>([]);
  const pendingSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingSavePayloadsRef = useRef<
    Record<string, { companyId: string; payload: AssistantMessagePayload }>
  >({});
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [rules, setRules] = useState<ClassificationRule[]>([]);

  const [inputText, setInputText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [submittingEntryIds, setSubmittingEntryIds] = useState<Record<string, boolean>>({});

  type RetryAction =
    | { kind: 'text'; text: string }
    | { kind: 'receipt'; file: File; anexoUrl?: string | null }
    | {
        kind: 'statement';
        pending: PendingStatementUpload;
        bankId: string;
        anexoUrl?: string | null;
      };
  const [lastRetryAction, setLastRetryAction] = useState<RetryAction | null>(null);

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.active !== false),
    [bankAccounts]
  );

  // Modal de seleção de conta bancária para extratos (Fase 3)
  const [pendingStatement, setPendingStatement] = useState<PendingStatementUpload | null>(null);
  const [selectedStatementBankId, setSelectedStatementBankId] = useState<string>('');
  const [showNewBankForm, setShowNewBankForm] = useState(false);
  const [newBankForm, setNewBankForm] = useState({
    name: '',
    bank: '',
    accountNumber: '',
    agency: '',
    openingBalance: 0,
  });
  const [isCreatingBank, setIsCreatingBank] = useState(false);

  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const statementInputRef = useRef<HTMLInputElement | null>(null);
  const scrollBottomRef = useRef<HTMLDivElement | null>(null);

  const clearPendingMessageSave = (messageId: string) => {
    const timer = pendingSaveTimersRef.current[messageId];
    if (timer) {
      clearTimeout(timer);
      delete pendingSaveTimersRef.current[messageId];
    }
    delete pendingSavePayloadsRef.current[messageId];
  };

  const flushAllPendingMessageSaves = () => {
    for (const msgId of Object.keys(pendingSaveTimersRef.current)) {
      const timer = pendingSaveTimersRef.current[msgId];
      if (timer) clearTimeout(timer);
      delete pendingSaveTimersRef.current[msgId];
    }
    for (const msgId of Object.keys(pendingSavePayloadsRef.current)) {
      const item = pendingSavePayloadsRef.current[msgId];
      delete pendingSavePayloadsRef.current[msgId];
      if (item) {
        void updateAssistantMessagePayload(msgId, item.companyId, item.payload);
      }
    }
  };

  useEffect(() => {
    return () => {
      flushAllPendingMessageSaves();
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    if (!companyId) return;

    setIsLoadingHistory(true);
    setErrorBanner(null);

    Promise.all([
      loadAssistantMessages(companyId, currentUser.id),
      loadClassificationRules(companyId),
    ])
      .then(([msgs, loadedRules]) => {
        if (!mounted) return;
        messagesRef.current = msgs;
        setMessages(msgs);
        setRules(loadedRules);
        setIsLoadingHistory(false);
      })
      .catch(() => {
        if (mounted) setIsLoadingHistory(false);
      });

    return () => {
      mounted = false;
      flushAllPendingMessageSaves();
    };
  }, [companyId, currentUser.id]);

  useEffect(() => {
    scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isProcessing]);

  const appendMessage = async (params: {
    role: 'user' | 'assistant' | 'system';
    content: string;
    payload?: AssistantMessagePayload | null;
    attachmentUrl?: string | null;
  }): Promise<AssistantMessageRecord> => {
    const hasEntriesOrStatement =
      Boolean(params.payload?.entries?.length) || Boolean(params.payload?.statement);
    const trimmedMasked = maskCpfsInText(params.content).trim();
    const safeContent =
      trimmedMasked ||
      (params.role === 'assistant' && !hasEntriesOrStatement
        ? params.payload?.retryable
          ? AI_OVERLOAD_CLIENT_MESSAGE
          : 'Não foi possível concluir a resposta. Tente novamente.'
        : maskCpfsInText(params.content));

    const persisted = await saveAssistantMessage({
      companyId,
      userId: currentUser.id,
      role: params.role,
      content: safeContent,
      payload: params.payload || null,
      attachmentUrl: params.attachmentUrl || null,
    });

    if (persisted) {
      const normalizedPersisted: AssistantMessageRecord = {
        ...persisted,
        content: maskCpfsInText(persisted.content).trim() || safeContent,
      };
      const next = [...messagesRef.current, normalizedPersisted];
      messagesRef.current = next;
      setMessages(next);
      return normalizedPersisted;
    }

    const localRecord: AssistantMessageRecord = {
      id: `local_${crypto.randomUUID()}`,
      company_id: companyId,
      user_id: currentUser.id,
      role: params.role,
      content: safeContent,
      payload_json: params.payload || null,
      attachment_url: params.attachmentUrl || null,
      created_at: new Date().toISOString(),
    };
    const next = [...messagesRef.current, localRecord];
    messagesRef.current = next;
    setMessages(next);
    return localRecord;
  };

  const enrichEntriesWithDuplicateCheck = (entries: AssistantProposedEntry[]) => {
    const singleActiveBankId =
      activeBankAccounts.length === 1 ? activeBankAccounts[0].id : undefined;

    return entries.map((entry) => {
      const resolvedBankId =
        entry.conta_bancaria_id &&
        activeBankAccounts.some((b) => b.id === entry.conta_bancaria_id)
          ? entry.conta_bancaria_id
          : singleActiveBankId;
      const dateRef =
        entry.paid_date || entry.received_date || entry.due_date || entry.competence_date;
      const hash =
        entry.hash_deduplicacao ||
        computeDeduplicationHash(
          companyId,
          resolvedBankId || null,
          dateRef,
          entry.amount,
          entry.supplier || entry.description
        );
      const dup = findDuplicateMatchesForEntry(
        {
          kind: entry.kind,
          amount: entry.amount,
          date: dateRef,
          supplierOrClient: entry.supplier,
          description: entry.description,
          hash_deduplicacao: hash,
        },
        existingExpenses,
        existingRevenues
      );
      return {
        ...entry,
        conta_bancaria_id: resolvedBankId,
        hash_deduplicacao: hash,
        duplicate_warning: dup,
      };
    });
  };

  const formatAssistantError = (
    err: any,
    fallbackMsg: string
  ): { message: string; retryable: boolean; code?: string } => {
    if (err instanceof AssistantApiError) {
      return {
        message: err.message.trim() || fallbackMsg,
        retryable: err.retryable,
        code: err.code,
      };
    }
    if (isNetworkErrorLike(err)) {
      return {
        message: AI_NETWORK_CLIENT_MESSAGE,
        retryable: true,
        code: 'AI_NETWORK',
      };
    }
    const raw = String(err?.message || '').trim();
    const lower = raw.toLowerCase();

    if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
      return {
        message: AI_TIMEOUT_CLIENT_MESSAGE,
        retryable: true,
        code: 'AI_TIMEOUT',
      };
    }

    if (lower.includes('limite de uso da ia')) {
      return {
        message: AI_QUOTA_CLIENT_MESSAGE,
        retryable: true,
        code: 'AI_QUOTA',
      };
    }

    const looksTransient =
      lower.includes('503') ||
      lower.includes('429') ||
      lower.includes('high demand') ||
      lower.includes('sobrecarregada') ||
      lower.includes('overloaded') ||
      lower.includes('unavailable') ||
      lower.includes('resource_exhausted') ||
      lower.includes('aioverloaderror');

    if (looksTransient) {
      return {
        message: AI_OVERLOAD_CLIENT_MESSAGE,
        retryable: true,
        code: 'AI_OVERLOAD',
      };
    }

    const looksOpaque = raw.startsWith('{') || raw.startsWith('[') || raw.startsWith('<');
    return {
      message: (raw && !looksOpaque ? raw : fallbackMsg) || fallbackMsg,
      retryable: false,
      code: 'SERVER_ERROR',
    };
  };

  // ============================================================================
  // FASE 1: ENVIAR MENSAGEM DE TEXTO
  // ============================================================================
  const handleSendText = async (
    overrideText?: string,
    options?: { skipUserAppend?: boolean }
  ) => {
    const text = (overrideText ?? inputText).trim();
    if (!text || isProcessing || isViewer) return;

    setErrorBanner(null);
    setLastRetryAction(null);
    if (!overrideText) setInputText('');

    if (!options?.skipUserAppend) {
      await appendMessage({ role: 'user', content: text });
    }
    setIsProcessing(true);
    setProcessingLabel('Interpretando lançamento...');

    try {
      const historyForAi = messagesRef.current.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const result = await interpretTextWithAssistant({
        companyId,
        message: text,
        history: historyForAi,
      });

      const enrichedEntries = enrichEntriesWithDuplicateCheck(result.entries || []);
      const safeReply =
        (result.reply || '').trim() ||
        (enrichedEntries.length > 0
          ? enrichedEntries.length === 1
            ? 'Encontrei 1 lançamento. Revise e confirme.'
            : `Encontrei ${enrichedEntries.length} lançamentos. Revise e confirme.`
          : 'Não foi possível interpretar sua solicitação. Tente detalhar valor, data e descrição.');
      const payload: AssistantMessagePayload = {
        type: enrichedEntries.length > 0 ? 'text_proposal' : 'clarification',
        entries: enrichedEntries,
      };

      await appendMessage({
        role: 'assistant',
        content: safeReply,
        payload,
      });
    } catch (err: any) {
      const formatted = formatAssistantError(err, 'Erro ao processar sua mensagem.');
      const displayMsg = formatted.message.trim() || 'Erro ao processar sua mensagem.';
      setErrorBanner(null);
      setLastRetryAction(formatted.retryable ? { kind: 'text', text } : null);
      await appendMessage({
        role: 'assistant',
        content: displayMsg,
        payload: {
          type: 'info',
          retryable: formatted.retryable,
          errorCode: formatted.code,
          retryText: formatted.retryable ? text : undefined,
        },
      });
    } finally {
      setIsProcessing(false);
      setProcessingLabel('');
    }
  };

  // ============================================================================
  // FASE 2: ENVIAR COMPROVANTE (FOTO OU PDF)
  // ============================================================================
  const processReceiptUploadAndInterpret = async (
    file: File,
    existingAnexoUrl?: string | null
  ) => {
    if (isProcessing || isViewer) return;
    setErrorBanner(null);
    setLastRetryAction(null);
    setIsProcessing(true);
    setProcessingLabel(
      existingAnexoUrl
        ? 'Lendo dados do comprovante com IA...'
        : 'Enviando comprovante com segurança...'
    );

    let uploadedPath = existingAnexoUrl || null;
    try {
      if (!uploadedPath) {
        const { path } = await uploadAssistantAttachment(companyId, file);
        uploadedPath = path;

        await appendMessage({
          role: 'user',
          content: `Comprovante enviado: ${file.name}`,
          attachmentUrl: path,
          payload: {
            type: 'info',
            attachmentMeta: {
              path,
              fileName: file.name,
              mimeType: file.type,
              size: file.size,
            },
          },
        });
      }

      setProcessingLabel('Lendo dados do comprovante com IA...');

      const result = await interpretReceiptWithAssistant({
        companyId,
        file,
        anexoUrl: uploadedPath,
      });

      const enrichedEntries = enrichEntriesWithDuplicateCheck(result.entries || []);
      const safeReceiptReply =
        (result.reply || '').trim() ||
        (enrichedEntries.length > 0
          ? 'Encontrei 1 lançamento. Revise e confirme.'
          : 'Não foi possível extrair os dados do comprovante. Tente enviar outra foto ou digitar.');
      await appendMessage({
        role: 'assistant',
        content: safeReceiptReply,
        attachmentUrl: uploadedPath,
        payload: {
          type: enrichedEntries.length > 0 ? 'receipt_proposal' : 'clarification',
          entries: enrichedEntries,
        },
      });
    } catch (err: any) {
      const formatted = formatAssistantError(err, 'Erro ao ler o comprovante.');
      const displayMsg = formatted.message.trim() || 'Erro ao ler o comprovante.';
      setErrorBanner(null);
      setLastRetryAction(
        formatted.retryable ? { kind: 'receipt', file, anexoUrl: uploadedPath } : null
      );
      await appendMessage({
        role: 'assistant',
        content: displayMsg,
        payload: {
          type: 'info',
          retryable: formatted.retryable,
          errorCode: formatted.code,
        },
      });
    } finally {
      setIsProcessing(false);
      setProcessingLabel('');
    }
  };

  const handleReceiptFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isProcessing || isViewer) return;

    const check = validateAttachmentFile(file, 'receipt');
    if (!check.valid) {
      setErrorBanner(check.error || 'Arquivo inválido.');
      return;
    }

    await processReceiptUploadAndInterpret(file);
  };

  // ============================================================================
  // FASE 3: ENVIAR EXTRATO BANCÁRIO (OFX / CSV / PDF)
  // ============================================================================
  const handleStatementFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isProcessing || isViewer) return;

    const check = validateAttachmentFile(file, 'statement');
    if (!check.valid || !check.detectedFormat || check.detectedFormat === 'IMAGE') {
      setErrorBanner(check.error || 'Formato de extrato inválido.');
      return;
    }

    const fmt = check.detectedFormat as 'OFX' | 'CSV' | 'PDF';
    setErrorBanner(null);

    let parsed: ParsedStatementResult | undefined;
    if (fmt === 'OFX' || fmt === 'CSV') {
      try {
        const text = await file.text();
        parsed = fmt === 'OFX' ? parseOFX(text) : parseCSVStatement(text);
        if (parsed.transactions.length === 0) {
          setErrorBanner(
            `Não foram encontradas transações válidas no arquivo ${fmt}. Verifique o layout do extrato.`
          );
          return;
        }
      } catch (err: any) {
        setErrorBanner(err?.message || `Falha ao ler arquivo ${fmt}.`);
        return;
      }
    }

    const matchedBank = detectBankAccountMatch(parsed?.detectedBankInfo, activeBankAccounts);
    const defaultBankId = matchedBank?.id || activeBankAccounts[0]?.id || '';

    setSelectedStatementBankId(defaultBankId);
    setShowNewBankForm(activeBankAccounts.length === 0);
    setPendingStatement({
      file,
      format: fmt,
      parsedResult: parsed,
      suggestedBankId: defaultBankId,
    });
  };

  const handleCreateQuickBank = async () => {
    if (!newBankForm.name.trim()) {
      setErrorBanner('Informe o nome/apelido da conta bancária.');
      return;
    }
    setIsCreatingBank(true);
    try {
      const created = await createBankAccountInSupabase({
        companyId,
        name: newBankForm.name,
        bank: newBankForm.bank,
        accountNumber: newBankForm.accountNumber,
        agency: newBankForm.agency,
        openingBalance: newBankForm.openingBalance,
      });
      onBankAccountCreated(created);
      setSelectedStatementBankId(created.id);
      setShowNewBankForm(false);
      setNewBankForm({ name: '', bank: '', accountNumber: '', agency: '', openingBalance: 0 });
    } catch (err: any) {
      setErrorBanner(err?.message || 'Erro ao criar conta bancária.');
    } finally {
      setIsCreatingBank(false);
    }
  };

  const processStatementAndClassify = async (
    targetPending: PendingStatementUpload,
    bankId: string,
    existingAnexoUrl?: string | null
  ) => {
    const bankObj = activeBankAccounts.find((b) => b.id === bankId) || bankAccounts.find((b) => b.id === bankId);
    setErrorBanner(null);
    setLastRetryAction(null);
    setIsProcessing(true);
    setProcessingLabel(
      existingAnexoUrl
        ? 'Extraindo e classificando transações do extrato...'
        : 'Salvando extrato no Storage seguro...'
    );

    let uploadedPath = existingAnexoUrl || null;
    try {
      if (!uploadedPath) {
        const { path } = await uploadAssistantAttachment(companyId, targetPending.file);
        uploadedPath = path;

        await appendMessage({
          role: 'user',
          content: `Extrato ${targetPending.format} enviado: ${targetPending.file.name} (${bankObj?.name || 'Conta selecionada'})`,
          attachmentUrl: path,
          payload: {
            type: 'info',
            attachmentMeta: {
              path,
              fileName: targetPending.file.name,
              mimeType: targetPending.file.type,
              size: targetPending.file.size,
            },
          },
        });
      }

      setProcessingLabel(
        targetPending.format === 'PDF'
          ? 'Extraindo e classificando transações do PDF...'
          : 'Classificando transações e conciliando títulos...'
      );

      const result = await interpretStatementWithAssistant({
        companyId,
        fileFormat: targetPending.format,
        bankAccountId: bankId,
        parsedTransactions: targetPending.parsedResult?.transactions,
        file: targetPending.file,
        openingBalance: targetPending.parsedResult?.openingBalance ?? null,
        closingBalance: targetPending.parsedResult?.closingBalance ?? null,
      });

      const reviewRows: StatementReviewRow[] = result.transactions.map((tx, idx) => {
        const match = findStatementMatchForRow(
          {
            date: tx.date,
            amount: tx.amount,
            direction: tx.direction,
            hash_deduplicacao: tx.hash_deduplicacao,
            bankAccountId: bankId,
          },
          existingExpenses,
          existingRevenues
        );

        let situation: 'novo' | 'ja_lancado' | 'precisa_atencao' = 'novo';
        let situationReason = tx.attentionReason;
        let actionMode: 'create' | 'settle' | 'ignore' =
          tx.entryKind === 'transfer' ? 'ignore' : 'create';
        let selected = tx.entryKind !== 'transfer';

        if (match.matched) {
          situation = 'ja_lancado';
          situationReason = match.reason;
          if (match.isPending) {
            actionMode = 'settle';
            selected = true;
          } else {
            actionMode = 'ignore';
            selected = false;
          }
        } else if (tx.needsAttention || tx.entryKind === 'transfer') {
          situation = 'precisa_atencao';
          if (tx.entryKind === 'transfer') {
            selected = false;
            actionMode = 'ignore';
            situationReason = situationReason || 'Possível transferência entre contas próprias.';
          }
        }

        return {
          rowId: `stmt_${Date.now()}_${idx}`,
          date: tx.date,
          originalDescription: tx.originalDescription,
          amount: tx.amount,
          direction: tx.direction,
          entryKind: tx.entryKind,
          supplierOrClientName: tx.supplierOrClientName,
          client_id: tx.client_id,
          category_id: tx.category_id,
          cost_center_id: tx.cost_center_id,
          cost_nature: tx.cost_nature || 'VARIABLE',
          payment_method: normalizePaymentMethod(tx.payment_method) as StandardPaymentMethod,
          is_equity_movement: Boolean(tx.is_equity_movement),
          situation,
          situationReason,
          matchedTransactionId: match.id,
          matchedTransactionType: match.type,
          matchedTransactionDescription: match.description,
          matchedPendingSettlement: match.isPending,
          actionMode,
          selected,
          hash_deduplicacao: tx.hash_deduplicacao,
          matched_rule_id: tx.matched_rule_id,
        };
      });

      const statementSummary: StatementBatchSummary = {
        bankAccountId: bankId,
        bankAccountName: bankObj
          ? bankObj.bank
            ? `${bankObj.name} (${bankObj.bank})`
            : bankObj.name
          : 'Conta bancária',
        fileName: targetPending.file.name,
        fileFormat: targetPending.format,
        anexoUrl: uploadedPath,
        openingBalance: result.openingBalance ?? null,
        closingBalance: result.closingBalance ?? null,
        balanceMismatchWarning: result.balanceMismatchWarning ?? null,
        detectedBankInfo: result.detectedBankInfo ?? targetPending.parsedResult?.detectedBankInfo,
        rows: reviewRows,
      };

      const newCount = reviewRows.filter((r) => r.situation === 'novo').length;
      const settleCount = reviewRows.filter((r) => r.matchedPendingSettlement).length;

      await appendMessage({
        role: 'assistant',
        content: `Extrato processado! Encontrei ${reviewRows.length} movimentações (${newCount} novas e ${settleCount} para dar baixa). Revise a tabela abaixo antes de gravar.`,
        attachmentUrl: uploadedPath,
        payload: {
          type: 'statement_review',
          statement: statementSummary,
        },
      });
    } catch (err: any) {
      const formatted = formatAssistantError(err, 'Erro ao processar extrato bancário.');
      const displayMsg = formatted.message.trim() || 'Erro ao processar extrato bancário.';
      setErrorBanner(null);
      setLastRetryAction(
        formatted.retryable
          ? {
              kind: 'statement',
              pending: targetPending,
              bankId,
              anexoUrl: uploadedPath,
            }
          : null
      );
      await appendMessage({
        role: 'assistant',
        content: displayMsg,
        payload: {
          type: 'info',
          retryable: formatted.retryable,
          errorCode: formatted.code,
        },
      });
    } finally {
      setIsProcessing(false);
      setProcessingLabel('');
    }
  };

  const handleConfirmStatementBankAndProcess = async () => {
    if (!pendingStatement || !selectedStatementBankId) {
      setErrorBanner('Selecione ou cadastre a conta bancária antes de processar o extrato.');
      return;
    }

    const targetPending = pendingStatement;
    const bankId = selectedStatementBankId;
    setPendingStatement(null);

    await processStatementAndClassify(targetPending, bankId);
  };

  const handleRetryLastAction = async (fallbackMessageId?: string) => {
    if (isProcessing || isViewer) return;

    if (fallbackMessageId) {
      const currentMsgs = messagesRef.current;
      const targetMsg = currentMsgs.find((m) => m.id === fallbackMessageId);
      const retryText = targetMsg?.payload_json?.retryText?.trim();
      if (retryText) {
        await handleSendText(retryText, { skipUserAppend: true });
        return;
      }
    }

    if (lastRetryAction) {
      if (lastRetryAction.kind === 'text') {
        await handleSendText(lastRetryAction.text, { skipUserAppend: true });
        return;
      }
      if (lastRetryAction.kind === 'receipt') {
        await processReceiptUploadAndInterpret(lastRetryAction.file, lastRetryAction.anexoUrl);
        return;
      }
      if (lastRetryAction.kind === 'statement') {
        await processStatementAndClassify(
          lastRetryAction.pending,
          lastRetryAction.bankId,
          lastRetryAction.anexoUrl
        );
        return;
      }
    }

    if (fallbackMessageId) {
      const currentMsgs = messagesRef.current;
      const idx = currentMsgs.findIndex((m) => m.id === fallbackMessageId);
      const prevUserMsg = [...currentMsgs.slice(0, idx >= 0 ? idx : currentMsgs.length)]
        .reverse()
        .find((m) => m.role === 'user' && !m.attachment_url && m.content.trim());
      if (prevUserMsg) {
        await handleSendText(prevUserMsg.content, { skipUserAppend: true });
      }
    }
  };

  // ============================================================================
  // AÇÕES DE CONFIRMAÇÃO / EDIÇÃO / DESFAZER / REGRAS
  // ============================================================================
  const updateMessageEntry = async (
    messageId: string,
    updatedEntry: AssistantProposedEntry,
    options?: { immediate?: boolean }
  ) => {
    const currentMsg = messagesRef.current.find((m) => m.id === messageId);
    if (!currentMsg || !currentMsg.payload_json?.entries) return;

    const prevEntry = currentMsg.payload_json.entries.find(
      (e) => e.tempId === updatedEntry.tempId
    );
    let normalizedEntry = updatedEntry;

    if (prevEntry) {
      const hashRelevantChanged =
        updatedEntry.description !== prevEntry.description ||
        updatedEntry.amount !== prevEntry.amount ||
        updatedEntry.due_date !== prevEntry.due_date ||
        updatedEntry.paid_date !== prevEntry.paid_date ||
        updatedEntry.received_date !== prevEntry.received_date ||
        updatedEntry.conta_bancaria_id !== prevEntry.conta_bancaria_id;

      if (hashRelevantChanged) {
        const dateRef =
          updatedEntry.paid_date ||
          updatedEntry.received_date ||
          updatedEntry.due_date ||
          updatedEntry.competence_date;
        normalizedEntry = {
          ...updatedEntry,
          hash_deduplicacao: computeDeduplicationHash(
            companyId,
            updatedEntry.conta_bancaria_id || null,
            dateRef,
            updatedEntry.amount,
            updatedEntry.description
          ),
          duplicate_existing_id: undefined,
          duplicate_existing_kind: undefined,
          duplicate_existing_competence_date: undefined,
        };
      }
    }

    const updatedPayload: AssistantMessagePayload = {
      ...currentMsg.payload_json,
      entries: currentMsg.payload_json.entries.map((e) =>
        e.tempId === normalizedEntry.tempId ? normalizedEntry : e
      ),
    };

    const nextMessages = messagesRef.current.map((m) =>
      m.id === messageId ? { ...m, payload_json: updatedPayload } : m
    );
    messagesRef.current = nextMessages;
    setMessages(nextMessages);

    if (options?.immediate === false) {
      if (pendingSaveTimersRef.current[messageId]) {
        clearTimeout(pendingSaveTimersRef.current[messageId]);
      }
      pendingSavePayloadsRef.current[messageId] = { companyId, payload: updatedPayload };
      pendingSaveTimersRef.current[messageId] = setTimeout(() => {
        delete pendingSaveTimersRef.current[messageId];
        const item = pendingSavePayloadsRef.current[messageId];
        delete pendingSavePayloadsRef.current[messageId];
        if (item) {
          void updateAssistantMessagePayload(messageId, item.companyId, item.payload);
        }
      }, 350);
    } else {
      clearPendingMessageSave(messageId);
      await updateAssistantMessagePayload(messageId, companyId, updatedPayload);
    }
  };

  const handleConfirmSingleEntry = async (
    messageId: string,
    entry: AssistantProposedEntry
  ) => {
    if (isViewer || getAssistantEntryCardState(entry) !== 'pendente') return;
    if (!entry.category_id || entry.amount <= 0) return;

    clearPendingMessageSave(messageId);
    setSubmittingEntryIds((prev) => ({ ...prev, [entry.tempId]: true }));
    setErrorBanner(null);

    try {
      const dateRef =
        entry.paid_date || entry.received_date || entry.due_date || entry.competence_date;
      const fallbackHash = computeDeduplicationHash(
        companyId,
        entry.conta_bancaria_id || null,
        dateRef,
        entry.amount,
        entry.description
      );
      const hashToUse = entry.hash_deduplicacao || fallbackHash;

      // Proteção extra: verifica no banco antes de inserir se já existe lançamento com o mesmo hash_deduplicacao
      const existingInDb = await findExistingTransactionByHash({
        companyId,
        kind: entry.kind,
        hash: hashToUse,
      });

      if (existingInDb) {
        await updateMessageEntry(
          messageId,
          {
            ...entry,
            hash_deduplicacao: hashToUse,
            card_state: 'pendente',
            duplicate_existing_id: existingInDb.id,
            duplicate_existing_kind: entry.kind,
            duplicate_existing_competence_date:
              existingInDb.competence_date || entry.competence_date,
          },
          { immediate: true }
        );
        return;
      }

      let savedId: string | null = null;

      if (entry.kind === 'expense') {
        const saved = await onPersistExpense({
          company_id: companyId,
          description: maskCpfsInText(entry.description),
          supplier: entry.supplier ? maskCpfsInText(entry.supplier) : undefined,
          category_id: entry.category_id,
          cost_center_id: entry.cost_center_id || undefined,
          conta_bancaria_id: entry.conta_bancaria_id || null,
          amount: entry.amount,
          cost_nature: entry.cost_nature || 'VARIABLE',
          competence_date: entry.competence_date,
          due_date: entry.due_date,
          paid_date: entry.status === 'paid' ? entry.paid_date || entry.due_date : undefined,
          status: entry.status,
          payment_method: entry.payment_method,
          is_equity_movement: Boolean(entry.is_equity_movement),
          notes: entry.notes,
          origem: entry.origem,
          anexo_url: entry.anexo_url || null,
          criado_por: currentUser.id,
          hash_deduplicacao: hashToUse,
        });
        savedId = saved?.id || null;
      } else {
        const gross = entry.gross_amount ?? entry.amount;
        const taxAmt = (gross * (entry.tax_percent || 0)) / 100;
        const commAmt = (gross * (entry.commission_percent || 0)) / 100;
        const otherDed = entry.other_deductions || 0;
        const net = gross - taxAmt - commAmt - otherDed;

        const saved = await onPersistRevenue({
          company_id: companyId,
          description: maskCpfsInText(entry.description),
          client_id: entry.client_id || undefined,
          product_id: entry.product_id || undefined,
          cost_center_id: entry.cost_center_id || undefined,
          conta_bancaria_id: entry.conta_bancaria_id || null,
          category_id: entry.category_id,
          gross_amount: gross,
          tax_amount: taxAmt,
          commission_amount: commAmt,
          other_deductions: otherDed,
          net_amount: net,
          competence_date: entry.competence_date,
          due_date: entry.due_date,
          received_date:
            entry.status === 'received' ? entry.received_date || entry.due_date : undefined,
          status: entry.status,
          payment_method: entry.payment_method,
          notes: entry.notes,
          origem: entry.origem,
          anexo_url: entry.anexo_url || null,
          criado_por: currentUser.id,
          hash_deduplicacao: hashToUse,
        });
        savedId = saved?.id || null;
      }

      if (savedId) {
        await updateMessageEntry(
          messageId,
          {
            ...entry,
            hash_deduplicacao: hashToUse,
            card_state: 'lancado',
            confirmed_id: savedId,
            confirmed_at: new Date().toISOString(),
            discarded: false,
            duplicate_existing_id: undefined,
            duplicate_existing_kind: undefined,
            duplicate_existing_competence_date: undefined,
          },
          { immediate: true }
        );
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Erro ao confirmar lançamento.');
    } finally {
      setSubmittingEntryIds((prev) => ({ ...prev, [entry.tempId]: false }));
    }
  };

  // Card confirmado cujo lançamento foi excluído depois (fora do chat). Só avalia quando a
  // lista já carregou (lista vazia pode ser carregamento em andamento).
  const isConfirmedEntryMissing = (entry: AssistantProposedEntry) => {
    if (!entry.confirmed_id) return false;
    const list: Array<{ id: string }> = entry.kind === 'revenue' ? existingRevenues : existingExpenses;
    if (!list || list.length === 0) return false;
    return !list.some((t) => t.id === entry.confirmed_id);
  };

  const handleConfirmAllInMessage = async (message: AssistantMessageRecord) => {
    if (!message.payload_json?.entries || isViewer) return;
    const currentMsg = messagesRef.current.find((m) => m.id === message.id) || message;
    const entries = currentMsg.payload_json?.entries || [];
    const singleActiveBankId =
      activeBankAccounts.length === 1 ? activeBankAccounts[0].id : undefined;
    const pending = entries.filter(
      (e) =>
        getAssistantEntryCardState(e) === 'pendente' &&
        !e.duplicate_existing_id &&
        e.category_id &&
        e.amount > 0 &&
        !(e.duplicate_warning && !e.duplicate_override)
    );
    for (const item of pending) {
      const resolvedBankId =
        item.conta_bancaria_id &&
        activeBankAccounts.some((b) => b.id === item.conta_bancaria_id)
          ? item.conta_bancaria_id
          : singleActiveBankId;
      await handleConfirmSingleEntry(message.id, {
        ...item,
        conta_bancaria_id: resolvedBankId,
      });
    }
  };

  const handleDiscardEntry = async (messageId: string, tempId: string) => {
    const msg = messagesRef.current.find((m) => m.id === messageId);
    const target = msg?.payload_json?.entries?.find((e) => e.tempId === tempId);
    if (!target) return;
    await updateMessageEntry(
      messageId,
      {
        ...target,
        card_state: 'descartado',
        discarded: true,
      },
      { immediate: true }
    );
  };

  const handleUndoConfirmed = async (
    messageId: string,
    entry: AssistantProposedEntry
  ) => {
    if (!entry.confirmed_id || isViewer) return;
    setSubmittingEntryIds((prev) => ({ ...prev, [entry.tempId]: true }));
    try {
      const ok = await onUndoTransaction(entry.confirmed_id, entry.kind);
      if (ok) {
        await updateMessageEntry(
          messageId,
          {
            ...entry,
            card_state: 'desfeito',
            undone_at: new Date().toISOString(),
            confirmed_id: undefined,
            confirmed_at: undefined,
            discarded: false,
          },
          { immediate: true }
        );
      }
    } finally {
      setSubmittingEntryIds((prev) => ({ ...prev, [entry.tempId]: false }));
    }
  };

  const handleSaveRule = async (messageId: string, entry: AssistantProposedEntry) => {
    const pattern = (entry.supplier || entry.description || '').trim();
    if (!pattern || !entry.category_id) return;
    try {
      const savedRule = await upsertClassificationRule({
        companyId,
        userId: currentUser.id,
        padrao: pattern,
        tipo: entry.kind,
        categoryId: entry.category_id,
        costCenterId: entry.cost_center_id || null,
        costNature: entry.cost_nature || null,
        paymentMethod: entry.payment_method || null,
      });
      if (savedRule) {
        setRules((prev) => [savedRule, ...prev.filter((r) => r.id !== savedRule.id)]);
      }
      await updateMessageEntry(
        messageId,
        {
          ...entry,
          rule_prompt_handled: true,
          rule_saved: true,
        },
        { immediate: true }
      );
    } catch (err: any) {
      setErrorBanner(err?.message || 'Não foi possível salvar a regra de classificação.');
    }
  };

  const handleDismissRulePrompt = async (messageId: string, tempId: string) => {
    const msg = messagesRef.current.find((m) => m.id === messageId);
    const target = msg?.payload_json?.entries?.find((e) => e.tempId === tempId);
    if (!target) return;
    await updateMessageEntry(
      messageId,
      { ...target, rule_prompt_handled: true },
      { immediate: true }
    );
  };

  const handleUpdateStatementInMessage = async (
    messageId: string,
    updatedStatement: StatementBatchSummary
  ) => {
    const currentMsg = messagesRef.current.find((m) => m.id === messageId);
    if (!currentMsg || !currentMsg.payload_json) return;

    const nextPayload: AssistantMessagePayload = {
      ...currentMsg.payload_json,
      statement: updatedStatement,
    };
    const nextMessages = messagesRef.current.map((m) =>
      m.id === messageId ? { ...m, payload_json: nextPayload } : m
    );
    messagesRef.current = nextMessages;
    setMessages(nextMessages);

    await updateAssistantMessagePayload(messageId, companyId, nextPayload);
  };

  const handleCommitStatementBatch = async (
    messageId: string,
    statement: StatementBatchSummary
  ) => {
    const result = await commitStatementBatchToSupabase({
      companyId,
      bankAccountId: statement.bankAccountId,
      anexoUrl: statement.anexoUrl || null,
      rows: statement.rows,
      userId: currentUser.id,
    });

    const selected = statement.rows.filter(
      (r) => r.selected && r.actionMode !== 'ignore' && r.entryKind !== 'transfer'
    );
    const totalOutflows = selected
      .filter((r) => r.entryKind === 'expense')
      .reduce((s, r) => s + r.amount, 0);
    const totalInflows = selected
      .filter((r) => r.entryKind === 'revenue')
      .reduce((s, r) => s + r.amount, 0);

    onStatementBatchCommitted({
      ...result,
      bankAccountId: statement.bankAccountId,
      totalOutflows,
      totalInflows,
    });

    const bankAccount = bankAccounts.find((b) => b.id === statement.bankAccountId);
    const systemBalanceAfter = Number(
      ((bankAccount?.current_balance || 0) + totalInflows - totalOutflows).toFixed(2)
    );
    const balanceDifference =
      statement.closingBalance != null
        ? Number((systemBalanceAfter - statement.closingBalance).toFixed(2))
        : null;

    const updatedStatement: StatementBatchSummary = {
      ...statement,
      processedAt: new Date().toISOString(),
      processedStats: {
        createdExpenses: result.insertedExpenses.length,
        createdRevenues: result.insertedRevenues.length,
        settledCount: result.settledExpenseIds.length + result.settledRevenueIds.length,
        totalOutflows,
        totalInflows,
        systemBalanceAfter,
        statementClosingBalance: statement.closingBalance ?? null,
        balanceDifference,
      },
    };

    await handleUpdateStatementInMessage(messageId, updatedStatement);
  };

  return (
    <div
      className={`flex flex-col bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden ${
        compact ? 'h-full border-0 rounded-none shadow-none' : 'h-[calc(100vh-140px)] min-h-[540px]'
      }`}
    >
      {/* Workspace Header */}
      {!hideHeader && (
      <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-blue-600 text-white shadow-xs shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-800 font-heading truncate">
                Assistente de Lançamentos
              </h2>
              <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-blue-50 text-blue-700 border border-blue-200 truncate">
                {companyName}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              Texto livre, foto/PDF de comprovante ou extrato bancário com confirmação obrigatória
            </p>
          </div>
        </div>

        {rules.length > 0 && onNavigateTab && !compact && (
          <button
            type="button"
            onClick={() => onNavigateTab('settings', { settingsSubTab: 'assistant_rules' })}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>{rules.length} regra(s) aprendida(s)</span>
          </button>
        )}
      </div>
      )}

      {/* Consumo de IA no ciclo de crédito */}
      <AssistantUsageBar companyId={companyId} refreshKey={messages.length} compact={compact} />

      {/* Viewer Read-Only Banner */}
      {isViewer && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900 shrink-0">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Seu perfil nesta empresa é <strong>Visualizador</strong>. Você pode consultar o histórico, mas apenas usuários <strong>Proprietário</strong> ou <strong>Financeiro</strong> podem criar lançamentos.
          </span>
        </div>
      )}

      {/* Missing Categories Notice */}
      {expenseCategories.length === 0 && revenueCategories.length === 0 && (
        <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-xs text-rose-800 shrink-0">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              Nenhuma categoria cadastrada no Plano de Contas DRE desta empresa. Cadastre antes de lançar.
            </span>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('settings', { settingsSubTab: 'categories' })}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold text-[11px] cursor-pointer shrink-0"
            >
              Configurar Plano de Contas
            </button>
          )}
        </div>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <div className="mx-4 mt-3 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{errorBanner}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {lastRetryAction && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleRetryLastAction()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Tentar novamente</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorBanner(null);
                setLastRetryAction(null);
              }}
              className="font-bold text-rose-600 hover:text-rose-800 cursor-pointer px-1"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/40">
        {isLoadingHistory ? (
          <div className="flex items-center justify-center h-40 text-xs text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Carregando histórico do assistente...</span>
          </div>
        ) : messages.length === 0 ? (
          /* Empty State with 3 Clickable Examples */
          <div className="max-w-xl mx-auto py-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center mx-auto">
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-800 font-heading">
                {greetingFor(currentUser.name)}! O que você gastou hoje?
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Escreva como você falaria, mande a foto ou o PDF do comprovante, ou envie o extrato do banco (OFX, CSV ou PDF). Nada é gravado sem a sua confirmação.
              </p>
            </div>

            {!isViewer && (
              <div className="space-y-2 text-left">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center">
                  Clique em um exemplo para testar
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {EXAMPLE_PROMPTS.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => handleSendText(example)}
                      className="p-3 bg-white hover:bg-blue-50/60 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-medium text-slate-700 text-left transition-all flex items-center justify-between gap-2 cursor-pointer shadow-2xs"
                    >
                      <span>"{example}"</span>
                      <Send className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
          <div className="flex justify-start">
            <div className="max-w-[85%] bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-sm text-slate-700 shadow-2xs">
              <strong>{greetingFor(currentUser.name)}!</strong> O que você gastou hoje?
            </div>
          </div>
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const entries = msg.payload_json?.entries || [];
            const hasStatement = Boolean(msg.payload_json?.statement);
            const maskedContent = maskCpfsInText(msg.content).trim();
            const showRetryButton = Boolean(!isUser && msg.payload_json?.retryable && !isViewer);
            const showAttachmentButton = Boolean(msg.attachment_url && onPreviewAttachment);
            const bubbleText =
              maskedContent ||
              (showRetryButton
                ? msg.payload_json?.errorCode === 'AI_QUOTA'
                  ? AI_QUOTA_CLIENT_MESSAGE
                  : msg.payload_json?.errorCode === 'AI_TIMEOUT'
                  ? AI_TIMEOUT_CLIENT_MESSAGE
                  : msg.payload_json?.errorCode === 'AI_NETWORK'
                  ? AI_NETWORK_CLIENT_MESSAGE
                  : AI_OVERLOAD_CLIENT_MESSAGE
                : '');
            const shouldRenderBubble = Boolean(
              bubbleText || showRetryButton || showAttachmentButton
            );

            if (!shouldRenderBubble && entries.length === 0 && !hasStatement) {
              return null;
            }

            const unconfirmedBatchCount = entries.filter(
              (e) =>
                getAssistantEntryCardState(e) === 'pendente' &&
                !e.duplicate_existing_id &&
                !(e.duplicate_warning && !e.duplicate_override) &&
                e.category_id &&
                e.amount > 0
            ).length;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-2`}
              >
                {/* Text Bubble */}
                {shouldRenderBubble && (
                  <div
                    className={`max-w-[88%] md:max-w-[78%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed shadow-2xs ${
                      isUser
                        ? 'bg-blue-600 text-white rounded-br-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                    }`}
                  >
                    {bubbleText && (
                      <p className="whitespace-pre-wrap">{bubbleText}</p>
                    )}
                    {showRetryButton && (
                      <div className="mt-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() => handleRetryLastAction(msg.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Tentar novamente</span>
                        </button>
                      </div>
                    )}
                    {showAttachmentButton && (
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewAttachment!(
                            msg.attachment_url!,
                            msg.payload_json?.attachmentMeta?.fileName || 'Anexo enviado'
                          )
                        }
                        className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold underline cursor-pointer ${
                          isUser ? 'text-blue-100 hover:text-white' : 'text-blue-600 hover:text-blue-800'
                        }`}
                      >
                        <Paperclip className="w-3 h-3" />
                        <span>Visualizar arquivo anexado</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Proposal Cards (Phase 1 & 2) */}
                {!isUser && entries.length > 0 && (
                  <div className="w-full max-w-2xl space-y-2.5">
                    {entries.length > 1 && unconfirmedBatchCount > 1 && !isViewer && (
                      <div className="flex items-center justify-between px-3 py-2 bg-blue-50 border border-blue-200 rounded-xl text-xs">
                        <span className="text-blue-900 font-semibold">
                          {entries.length} lançamentos identificados nesta mensagem
                        </span>
                        <button
                          type="button"
                          onClick={() => handleConfirmAllInMessage(msg)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Confirmar todos ({unconfirmedBatchCount})</span>
                        </button>
                      </div>
                    )}

                    {entries.map((entry) => (
                      <TransactionConfirmationCard
                        key={entry.tempId}
                        entry={entry}
                        messageCreatedAt={msg.created_at}
                        expenseCategories={expenseCategories}
                        revenueCategories={revenueCategories}
                        costCenters={costCenters}
                        clients={clients}
                        products={products}
                        bankAccounts={activeBankAccounts}
                        isReadOnly={isViewer}
                        isSubmitting={Boolean(submittingEntryIds[entry.tempId])}
                        onUpdateEntry={(updated, opts) => updateMessageEntry(msg.id, updated, opts)}
                        onConfirmEntry={(target) => handleConfirmSingleEntry(msg.id, target)}
                        onDiscardEntry={(tempId) => handleDiscardEntry(msg.id, tempId)}
                        onUndoConfirmed={(target) => handleUndoConfirmed(msg.id, target)}
                        onSaveRule={(target) => handleSaveRule(msg.id, target)}
                        onDismissRulePrompt={(tempId) => handleDismissRulePrompt(msg.id, tempId)}
                        onNavigateTab={(tab, opts) => onNavigateTab?.(tab, opts)}
                        onNavigateSettingsRules={() =>
                          onNavigateTab?.('settings', { settingsSubTab: 'assistant_rules' })
                        }
                        onPreviewAttachment={onPreviewAttachment}
                        isMissingFromBooks={isConfirmedEntryMissing(entry)}
                      />
                    ))}
                  </div>
                )}

                {/* Statement Review Table (Phase 3) */}
                {!isUser && msg.payload_json?.statement && (
                  <div className="w-full">
                    <StatementReviewTable
                      statement={msg.payload_json.statement}
                      expenseCategories={expenseCategories}
                      revenueCategories={revenueCategories}
                      costCenters={costCenters}
                      clients={clients}
                      bankAccounts={bankAccounts}
                      isReadOnly={isViewer}
                      onUpdateStatement={(updatedStmt) =>
                        handleUpdateStatementInMessage(msg.id, updatedStmt)
                      }
                      onCommitBatch={(stmt) => handleCommitStatementBatch(msg.id, stmt)}
                      onPreviewAttachment={onPreviewAttachment}
                    />
                  </div>
                )}
              </div>
            );
          })}
          </>
        )}

        {isProcessing && (
          <div className="flex items-center gap-2 text-xs text-slate-600 bg-white border border-slate-200 rounded-xl px-4 py-2.5 w-fit shadow-2xs">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>{processingLabel || 'Processando...'}</span>
          </div>
        )}

        <div ref={scrollBottomRef} />
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={receiptInputRef}
        type="file"
        accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.jpg,.jpeg,.png,.heic,.pdf"
        onChange={handleReceiptFileSelected}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleReceiptFileSelected}
        className="hidden"
      />
      <input
        ref={statementInputRef}
        type="file"
        accept=".ofx,.csv,.pdf,application/pdf,text/csv"
        onChange={handleStatementFileSelected}
        className="hidden"
      />

      {/* Input Composer */}
      <div className="p-3 bg-white border-t border-slate-200 space-y-2.5 shrink-0">
        {/* Upload Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={isViewer || isProcessing}
            onClick={() => receiptInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-blue-600" />
            <span>Comprovante (Foto/PDF)</span>
          </button>

          <button
            type="button"
            disabled={isViewer || isProcessing}
            onClick={() => cameraInputRef.current?.click()}
            className="inline-flex sm:hidden items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-blue-600" />
            <span>Tirar foto</span>
          </button>

          <button
            type="button"
            disabled={isViewer || isProcessing}
            onClick={() => statementInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>Importar Extrato (OFX/CSV/PDF)</span>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendText();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            disabled={isViewer || isProcessing}
            placeholder={
              isViewer
                ? 'Modo somente leitura (Visualizador)'
                : 'Ex: Paguei 420 de energia no Pix hoje ou Conta de internet 199,90 vence dia 10'
            }
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-blue-500 focus:bg-white disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={isViewer || isProcessing || !inputText.trim()}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Enviar</span>
          </button>
        </form>
      </div>

      {/* Modal de Seleção / Criação de Conta Bancária para Extrato (Fase 3) */}
      {pendingStatement && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-[65] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="p-2 rounded-xl bg-blue-50 text-blue-600 border border-blue-100">
                <Landmark className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800 font-heading">
                  Confirmar Conta Bancária do Extrato
                </h3>
                <p className="text-[11px] text-slate-500">
                  {pendingStatement.file.name} ({pendingStatement.format})
                  {pendingStatement.parsedResult
                    ? ` • ${pendingStatement.parsedResult.transactions.length} movimentações`
                    : ''}
                </p>
              </div>
            </div>

            {pendingStatement.parsedResult?.detectedBankInfo?.bank && (
              <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-800">
                Identificado no arquivo:{' '}
                <strong>{pendingStatement.parsedResult.detectedBankInfo.bank}</strong>
                {pendingStatement.parsedResult.detectedBankInfo.accountNumber
                  ? ` • Conta ${pendingStatement.parsedResult.detectedBankInfo.accountNumber}`
                  : ''}
              </div>
            )}

            {activeBankAccounts.length > 0 && !showNewBankForm ? (
              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">
                  De qual conta bancária é este extrato? *
                </label>
                <select
                  value={selectedStatementBankId}
                  onChange={(e) => setSelectedStatementBankId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
                >
                  {activeBankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                      {b.bank ? ` — ${b.bank}` : ''}
                      {b.account_number ? ` (${b.account_number})` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowNewBankForm(true)}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline font-semibold cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Cadastrar outra conta bancária</span>
                </button>
              </div>
            ) : (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">Nova Conta Bancária</span>
                  {activeBankAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowNewBankForm(false)}
                      className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Voltar para lista
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Apelido (ex: Itaú Principal) *"
                    value={newBankForm.name}
                    onChange={(e) => setNewBankForm({ ...newBankForm, name: e.target.value })}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Banco (opcional)"
                    value={newBankForm.bank}
                    onChange={(e) => setNewBankForm({ ...newBankForm, bank: e.target.value })}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Nº da Conta (opcional)"
                    value={newBankForm.accountNumber}
                    onChange={(e) =>
                      setNewBankForm({ ...newBankForm, accountNumber: e.target.value })
                    }
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none"
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Saldo inicial (R$)"
                    value={newBankForm.openingBalance}
                    onChange={(e) =>
                      setNewBankForm({
                        ...newBankForm,
                        openingBalance: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={isCreatingBank}
                  onClick={handleCreateQuickBank}
                  className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-[11px] cursor-pointer"
                >
                  {isCreatingBank ? 'Salvando conta...' : 'Salvar Conta Bancária'}
                </button>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingStatement(null)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!selectedStatementBankId || showNewBankForm}
                onClick={handleConfirmStatementBankAndProcess}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold cursor-pointer"
              >
                Processar Extrato
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
