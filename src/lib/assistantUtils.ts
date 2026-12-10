import {
  AssistantEntryCardState,
  AssistantProposedEntry,
  ClassificationRule,
  DuplicateMatchInfo,
  Expense,
  Revenue,
  StandardPaymentMethod,
} from '../types/index.js';
import { normalizeTransactionStatus } from './financialEngine.js';

export const PAYMENT_METHOD_OPTIONS: Array<{ value: StandardPaymentMethod; label: string }> = [
  { value: 'pix', label: 'Pix' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'credit_card', label: 'Cartão de crédito' },
  { value: 'debit_card', label: 'Cartão de débito' },
  { value: 'wire_transfer', label: 'Transferência/TED' },
  { value: 'auto_debit', label: 'Débito automático' },
  { value: 'cash', label: 'Dinheiro' },
  { value: 'other', label: 'Outra' },
  { value: 'unspecified', label: 'Não informada' },
];

export const PAYMENT_METHOD_LABELS: Record<string, string> = PAYMENT_METHOD_OPTIONS.reduce(
  (acc, item) => {
    acc[item.value] = item.label;
    return acc;
  },
  {} as Record<string, string>
);

export function getPaymentMethodLabel(method?: string | null): string {
  if (!method) return 'Não informada';
  return PAYMENT_METHOD_LABELS[method] || method;
}

export function normalizePaymentMethod(raw?: string | null): StandardPaymentMethod {
  if (!raw) return 'unspecified';
  const s = raw.trim().toLowerCase();
  if (s === 'pix') return 'pix';
  if (s === 'boleto' || s.includes('boleto')) return 'boleto';
  if (s === 'credit_card' || s.includes('crédito') || s.includes('credito') || s === 'cartao') return 'credit_card';
  if (s === 'debit_card' || s === 'debit' || s.includes('débito') && !s.includes('autom')) return 'debit_card';
  if (s === 'auto_debit' || s.includes('débito autom') || s.includes('debito autom')) return 'auto_debit';
  if (s === 'wire_transfer' || s.includes('ted') || s.includes('doc') || s.includes('transfer')) return 'wire_transfer';
  if (s === 'cash' || s.includes('dinheiro') || s.includes('espécie')) return 'cash';
  if (s === 'other' || s === 'outra' || s === 'outro') return 'other';
  if (s === 'unspecified' || s.includes('não informada') || s.includes('nao informada')) return 'unspecified';
  return 'other';
}

/**
 * LGPD: Mascara CPF de pessoa física mantendo apenas os dígitos do meio (***.123.456-**).
 * Mantém CNPJs (14 dígitos) legíveis, pois são dados públicos empresariais.
 */
export function maskCpfLgpd(doc?: string | null): string {
  if (!doc) return '';
  const digits = doc.replace(/\D/g, '');
  if (digits.length === 11) {
    return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  }
  if (digits.length === 14) {
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  return doc;
}

/**
 * Scrub de qualquer CPF (com ou sem pontuação) encontrado dentro de textos/descrições.
 */
export function maskCpfsInText(text?: string | null): string {
  if (!text) return '';
  // Match formatted CPFs 000.000.000-00
  let masked = text.replace(/\b(\d{3})\.(\d{3})\.(\d{3})-(\d{2})\b/g, '***.$2.$3-**');
  // Match raw 11-digit CPFs (avoid matching 14-digit CNPJ or longer numbers)
  masked = masked.replace(/(?<!\d)(\d{3})(\d{3})(\d{3})(\d{2})(?!\d)/g, '***.$2.$3-**');
  return masked;
}

export function normalizeMatchText(text?: string | null): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Hash determinístico síncrono (compatível com Browser e Node) para deduplicação de lançamentos.
 */
export function computeDeduplicationHash(
  companyId: string,
  bankAccountId: string | null | undefined,
  date: string,
  amount: number,
  description: string
): string {
  const normalizedDesc = normalizeMatchText(description).slice(0, 80);
  const canonical = [
    companyId || 'org',
    bankAccountId || 'no_acc',
    (date || '').slice(0, 10),
    Math.abs(Number(amount) || 0).toFixed(2),
    normalizedDesc,
  ].join('|');

  // Dual 32-bit FNV-1a for 64-bit collision resistance
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `nox4_${part1}${part2}`;
}

export function diffDays(dateA?: string | null, dateB?: string | null): number {
  if (!dateA || !dateB) return 9999;
  const a = new Date(`${dateA.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${dateB.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 9999;
  return Math.abs(Math.round((a - b) / 86400000));
}

export function hasTextSimilarity(a?: string | null, b?: string | null): boolean {
  const na = normalizeMatchText(a);
  const nb = normalizeMatchText(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;

  const stopWords = new Set(['de', 'da', 'do', 'dos', 'das', 'para', 'com', 'pix', 'pag', 'pagamento', 'ltda', 'me', 'sa']);
  const tokensA = na.split(' ').filter((t) => t.length >= 3 && !stopWords.has(t));
  const tokensB = nb.split(' ').filter((t) => t.length >= 3 && !stopWords.has(t));
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setB = new Set(tokensB);
  const matches = tokensA.filter((t) => setB.has(t));
  return matches.length >= 1;
}

/**
 * Verifica duplicidade antes de confirmar lançamento (Fases 1 e 2):
 * Mesmo hash OU (mesmo valor + data dentro de ±2 dias + fornecedor/descrição parecido).
 */
export function findDuplicateMatchesForEntry(
  candidate: {
    kind: 'expense' | 'revenue';
    amount: number;
    date: string;
    supplierOrClient?: string;
    description: string;
    hash_deduplicacao?: string | null;
  },
  existingExpenses: Expense[],
  existingRevenues: Revenue[]
): DuplicateMatchInfo | null {
  const candAmount = Math.abs(Number(candidate.amount) || 0);
  if (candAmount <= 0) return null;

  if (candidate.kind === 'expense') {
    for (const exp of existingExpenses) {
      if (normalizeTransactionStatus(exp.status) === 'cancelled') continue;
      if (candidate.hash_deduplicacao && exp.hash_deduplicacao === candidate.hash_deduplicacao) {
        return {
          existingId: exp.id,
          existingType: 'expense',
          description: exp.description,
          amount: exp.amount,
          date: exp.paid_date || exp.due_date || exp.competence_date,
          status: exp.status,
          reason: 'Lançamento idêntico encontrado pelo código de deduplicação.',
        };
      }

      const sameAmount = Math.abs((exp.amount || 0) - candAmount) <= 0.01;
      const expDate = exp.paid_date || exp.due_date || exp.competence_date;
      const closeDate = diffDays(candidate.date, expDate) <= 2;
      const similar =
        hasTextSimilarity(candidate.supplierOrClient, exp.supplier) ||
        hasTextSimilarity(candidate.description, exp.description) ||
        hasTextSimilarity(candidate.supplierOrClient, exp.description);

      if (sameAmount && closeDate && similar) {
        return {
          existingId: exp.id,
          existingType: 'expense',
          description: exp.description,
          amount: exp.amount,
          date: expDate,
          status: exp.status,
          reason: `Já existe uma despesa semelhante de R$ ${exp.amount.toFixed(2)} em ${expDate}.`,
        };
      }
    }
  } else {
    for (const rev of existingRevenues) {
      if (normalizeTransactionStatus(rev.status) === 'cancelled') continue;
      if (candidate.hash_deduplicacao && rev.hash_deduplicacao === candidate.hash_deduplicacao) {
        return {
          existingId: rev.id,
          existingType: 'revenue',
          description: rev.description,
          amount: rev.net_amount ?? rev.gross_amount,
          date: rev.received_date || rev.due_date || rev.competence_date,
          status: rev.status,
          reason: 'Receita idêntica encontrada pelo código de deduplicação.',
        };
      }

      const revAmt = rev.gross_amount ?? rev.net_amount ?? 0;
      const sameAmount = Math.abs(revAmt - candAmount) <= 0.01 || Math.abs((rev.net_amount ?? 0) - candAmount) <= 0.01;
      const revDate = rev.received_date || rev.due_date || rev.competence_date;
      const closeDate = diffDays(candidate.date, revDate) <= 2;
      const similar =
        hasTextSimilarity(candidate.description, rev.description) ||
        hasTextSimilarity(candidate.supplierOrClient, rev.description);

      if (sameAmount && closeDate && similar) {
        return {
          existingId: rev.id,
          existingType: 'revenue',
          description: rev.description,
          amount: revAmt,
          date: revDate,
          status: rev.status,
          reason: `Já existe uma receita semelhante de R$ ${revAmt.toFixed(2)} em ${revDate}.`,
        };
      }
    }
  }

  return null;
}

export interface StatementMatchResult {
  matched: boolean;
  type?: 'expense' | 'revenue';
  id?: string;
  description?: string;
  isSettled: boolean;
  isPending: boolean;
  reason?: string;
}

/**
 * Conciliação de linha de extrato (Fase 3):
 * Verifica hash exato OU mesmo valor + data ±3 dias + conta igual ou vazia.
 */
export function findStatementMatchForRow(
  row: {
    date: string;
    amount: number;
    direction: 'outflow' | 'inflow' | 'transfer';
    hash_deduplicacao: string;
    bankAccountId: string;
  },
  existingExpenses: Expense[],
  existingRevenues: Revenue[]
): StatementMatchResult {
  const absAmount = Math.abs(row.amount);

  if (row.direction === 'outflow') {
    for (const exp of existingExpenses) {
      const st = normalizeTransactionStatus(exp.status);
      if (st === 'cancelled') continue;

      if (exp.hash_deduplicacao && exp.hash_deduplicacao === row.hash_deduplicacao) {
        return {
          matched: true,
          type: 'expense',
          id: exp.id,
          description: exp.description,
          isSettled: st === 'paid',
          isPending: st === 'pending' || st === 'overdue',
          reason: 'Hash idêntico já lançado',
        };
      }

      const sameAmount = Math.abs((exp.amount || 0) - absAmount) <= 0.01;
      const expDate = exp.paid_date || exp.due_date || exp.competence_date;
      const closeDate = diffDays(row.date, expDate) <= 3;
      const sameOrEmptyAccount = !exp.conta_bancaria_id || exp.conta_bancaria_id === row.bankAccountId;

      if (sameAmount && closeDate && sameOrEmptyAccount) {
        return {
          matched: true,
          type: 'expense',
          id: exp.id,
          description: exp.description,
          isSettled: st === 'paid',
          isPending: st === 'pending' || st === 'overdue',
          reason: st === 'paid'
            ? `Já pago em ${expDate} (${exp.description})`
            : `Título em aberto: "${exp.description}" (venc. ${exp.due_date})`,
        };
      }
    }
  } else if (row.direction === 'inflow') {
    for (const rev of existingRevenues) {
      const st = normalizeTransactionStatus(rev.status);
      if (st === 'cancelled') continue;

      if (rev.hash_deduplicacao && rev.hash_deduplicacao === row.hash_deduplicacao) {
        return {
          matched: true,
          type: 'revenue',
          id: rev.id,
          description: rev.description,
          isSettled: st === 'received',
          isPending: st === 'pending' || st === 'overdue',
          reason: 'Hash idêntico já lançado',
        };
      }

      const revAmt = rev.net_amount ?? rev.gross_amount ?? 0;
      const sameAmount =
        Math.abs(revAmt - absAmount) <= 0.01 || Math.abs((rev.gross_amount ?? 0) - absAmount) <= 0.01;
      const revDate = rev.received_date || rev.due_date || rev.competence_date;
      const closeDate = diffDays(row.date, revDate) <= 3;
      const sameOrEmptyAccount = !rev.conta_bancaria_id || rev.conta_bancaria_id === row.bankAccountId;

      if (sameAmount && closeDate && sameOrEmptyAccount) {
        return {
          matched: true,
          type: 'revenue',
          id: rev.id,
          description: rev.description,
          isSettled: st === 'received',
          isPending: st === 'pending' || st === 'overdue',
          reason: st === 'received'
            ? `Já recebido em ${revDate} (${rev.description})`
            : `Título a receber em aberto: "${rev.description}" (venc. ${rev.due_date})`,
        };
      }
    }
  }

  return { matched: false, isSettled: false, isPending: false };
}

/**
 * Busca regra aprendida de classificação pela empresa (prioriza padrão mais específico/longo).
 */
export function matchClassificationRule(
  text: string,
  rules: ClassificationRule[],
  tipo: 'expense' | 'revenue'
): ClassificationRule | null {
  const normText = normalizeMatchText(text);
  if (!normText || !rules.length) return null;

  const candidates = rules
    .filter((r) => r.tipo === tipo && r.padrao && r.category_id)
    .map((r) => ({ rule: r, normPattern: normalizeMatchText(r.padrao) }))
    .filter((item) => item.normPattern.length >= 2 && normText.includes(item.normPattern))
    .sort((a, b) => b.normPattern.length - a.normPattern.length);

  return candidates[0]?.rule || null;
}

/**
 * Adiciona N meses a uma data ISO YYYY-MM-DD preservando dia do mês (ajustado para fim do mês quando necessário).
 */
export function addMonthsISO(isoDate: string, monthsToAdd: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = Number(dStr);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) return isoDate;

  const targetMonth = new Date(Date.UTC(y, m + monthsToAdd, 1));
  const lastDay = new Date(
    Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDay);

  const yy = targetMonth.getUTCFullYear();
  const mm = String(targetMonth.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Expande compras parceladas ("6x de 800 no cartão") em N lançamentos futuros mensais.
 */
export function expandInstallments(
  base: AssistantProposedEntry,
  installmentCount: number,
  companyId: string
): AssistantProposedEntry[] {
  const count = Math.max(1, Math.min(48, Math.floor(installmentCount)));
  if (count <= 1) return [base];

  const baseDesc = base.description.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
  const startDate = base.due_date || base.competence_date;
  const result: AssistantProposedEntry[] = [];

  for (let i = 0; i < count; i++) {
    const due = addMonthsISO(startDate, i);
    const label = `(${i + 1}/${count})`;
    const description = `${baseDesc} ${label}`;
    const hash = computeDeduplicationHash(
      companyId,
      base.conta_bancaria_id,
      due,
      base.amount,
      description
    );
    result.push({
      ...base,
      tempId: `${base.tempId}_inst_${i + 1}`,
      description,
      competence_date: due,
      due_date: due,
      paid_date: undefined,
      status: 'pending',
      payment_method: base.payment_method === 'unspecified' ? 'credit_card' : base.payment_method,
      installment_label: label,
      hash_deduplicacao: hash,
      card_state: 'pendente',
    });
  }

  return result;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function getAssistantEntryCardState(
  entry: Pick<AssistantProposedEntry, 'card_state' | 'confirmed_id' | 'discarded'>
): AssistantEntryCardState {
  if (entry.card_state === 'desfeito') return 'desfeito';
  if (entry.card_state === 'lancado' || Boolean(entry.confirmed_id)) return 'lancado';
  if (entry.card_state === 'descartado' || Boolean(entry.discarded)) return 'descartado';
  return 'pendente';
}

export function isPendingCardStale(
  entry: Pick<AssistantProposedEntry, 'card_state' | 'confirmed_id' | 'discarded'>,
  messageCreatedAt?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (getAssistantEntryCardState(entry) !== 'pendente') return false;
  if (!messageCreatedAt) return false;
  const createdMs = new Date(messageCreatedAt).getTime();
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs > SEVEN_DAYS_MS;
}

export function sanitizeStorageFileName(fileName: string): string {
  const clean = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return clean.slice(-80) || 'arquivo';
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateAttachmentFile(
  file: File,
  mode: 'receipt' | 'statement'
): { valid: boolean; error?: string; detectedFormat?: 'IMAGE' | 'PDF' | 'OFX' | 'CSV' } {
  if (!file) {
    return { valid: false, error: 'Nenhum arquivo selecionado.' };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { valid: false, error: 'O arquivo ultrapassa o limite máximo de 10 MB.' };
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();

  if (mode === 'receipt') {
    if (mime === 'application/pdf' || ext === 'pdf') {
      return { valid: true, detectedFormat: 'PDF' };
    }
    if (
      ['image/jpeg', 'image/jpg', 'image/png', 'image/heic', 'image/heif'].includes(mime) ||
      ['jpg', 'jpeg', 'png', 'heic', 'heif'].includes(ext)
    ) {
      return { valid: true, detectedFormat: 'IMAGE' };
    }
    return {
      valid: false,
      error: 'Formato não aceito para comprovante. Envie foto (JPG, PNG, HEIC) ou PDF até 10 MB.',
    };
  }

  // statement mode
  if (ext === 'ofx' || mime.includes('ofx')) {
    return { valid: true, detectedFormat: 'OFX' };
  }
  if (ext === 'csv' || ext === 'txt' || mime === 'text/csv' || mime === 'text/plain') {
    return { valid: true, detectedFormat: 'CSV' };
  }
  if (ext === 'pdf' || mime === 'application/pdf') {
    return { valid: true, detectedFormat: 'PDF' };
  }

  return {
    valid: false,
    error: 'Formato de extrato inválido. Envie OFX, CSV ou PDF até 10 MB.',
  };
}
