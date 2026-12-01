import { BankAccount } from '../types';

export interface ParsedStatementTransaction {
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // Always positive
  direction: 'outflow' | 'inflow';
  fitId?: string;
  rawType?: string;
}

export interface ParsedStatementResult {
  format: 'OFX' | 'CSV';
  transactions: ParsedStatementTransaction[];
  openingBalance?: number | null;
  closingBalance?: number | null;
  detectedBankInfo?: {
    bank?: string;
    agency?: string;
    accountNumber?: string;
  };
}

/**
 * Converte string monetária brasileira ("-1.250,50", "R$ 350,00", "350.00 D", "(100,00)")
 * ou americana ("-1250.50") para number.
 */
export function parseBrazilianAmount(raw: string): number {
  if (!raw) return NaN;
  let s = raw.trim().replace(/R\$/gi, '').replace(/\s+/g, '');
  let sign = 1;

  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  if (/[dD]$/.test(s)) {
    sign = -1;
    s = s.slice(0, -1);
  } else if (/[cC]$/.test(s)) {
    sign = 1;
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  // Decide decimal separator: if both '.' and ',' exist, the last one is decimal
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  if (lastComma > lastDot) {
    // Brazilian: 1.234,56 -> 1234.56
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && lastComma !== -1) {
    // US: 1,234.56 -> 1234.56
    s = s.replace(/,/g, '');
  } else if (lastComma !== -1 && lastDot === -1) {
    // Only comma: 1234,56 -> 1234.56
    s = s.replace(',', '.');
  } else if (lastDot !== -1 && lastComma === -1) {
    // Only dot: check if thousands separator (e.g., 1.200 with 3 digits after dot and no decimal)
    const parts = s.split('.');
    if (parts.length > 2) {
      s = parts.join('');
    }
  }

  const parsed = Number(s);
  return Number.isNaN(parsed) ? NaN : parsed * sign;
}

/**
 * Normaliza datas DD/MM/YYYY, DD/MM/YY, YYYY-MM-DD ou YYYYMMDD (OFX) para YYYY-MM-DD.
 */
export function parseDateToISO(raw: string): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();

  // YYYYMMDD... (OFX standard)
  const ofxMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofxMatch) {
    return `${ofxMatch[1]}-${ofxMatch[2]}-${ofxMatch[3]}`;
  }

  // YYYY-MM-DD
  const isoMatch = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const brMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (brMatch) {
    const day = brMatch[1].padStart(2, '0');
    const month = brMatch[2].padStart(2, '0');
    let year = brMatch[3];
    if (year.length === 2) {
      year = `20${year}`;
    }
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  return null;
}

function extractOfxTag(block: string, tagName: string): string | undefined {
  // Supports both SGML (<TAG>value\n) and XML (<TAG>value</TAG>)
  const xmlRegex = new RegExp(`<${tagName}>([^<\\r\\n]+)</${tagName}>`, 'i');
  const xmlMatch = block.match(xmlRegex);
  if (xmlMatch) return xmlMatch[1].trim();

  const sgmlRegex = new RegExp(`<${tagName}>([^<\\r\\n]+)`, 'i');
  const sgmlMatch = block.match(sgmlRegex);
  if (sgmlMatch) return sgmlMatch[1].trim();

  return undefined;
}

const BANK_CODES_BR: Record<string, string> = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '077': 'Banco Inter',
  '104': 'Caixa Econômica',
  '208': 'BTG Pactual',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagSeguro',
  '323': 'Mercado Pago',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '403': 'Cora',
  '748': 'Sicredi',
  '756': 'Sicoob',
};

/**
 * Parser determinístico para extratos bancários OFX (SGML e XML).
 * Nunca envia o arquivo bruto para IA.
 */
export function parseOFX(content: string): ParsedStatementResult {
  const bankId = extractOfxTag(content, 'BANKID');
  const branchId = extractOfxTag(content, 'BRANCHID');
  const acctId = extractOfxTag(content, 'ACCTID');
  const orgName = extractOfxTag(content, 'ORG');

  const ledgerBalRaw = extractOfxTag(content, 'BALAMT');
  const closingBalance = ledgerBalRaw !== undefined ? parseBrazilianAmount(ledgerBalRaw) : null;

  const transactions: ParsedStatementTransaction[] = [];
  const trnRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi;
  let match: RegExpExecArray | null;

  while ((match = trnRegex.exec(content)) !== null) {
    const block = match[1];
    const dtPosted = extractOfxTag(block, 'DTPOSTED');
    const trnAmtRaw = extractOfxTag(block, 'TRNAMT');
    const memo = extractOfxTag(block, 'MEMO');
    const name = extractOfxTag(block, 'NAME');
    const trnType = extractOfxTag(block, 'TRNTYPE');
    const fitId = extractOfxTag(block, 'FITID');

    const date = dtPosted ? parseDateToISO(dtPosted) : null;
    const rawAmt = trnAmtRaw ? parseBrazilianAmount(trnAmtRaw) : NaN;
    const description = [name, memo && memo !== name ? memo : ''].filter(Boolean).join(' - ').trim() || 'Lançamento bancário';

    if (!date || Number.isNaN(rawAmt) || rawAmt === 0) continue;

    transactions.push({
      date,
      description,
      amount: Math.abs(rawAmt),
      direction: rawAmt < 0 ? 'outflow' : 'inflow',
      fitId,
      rawType: trnType,
    });
  }

  let openingBalance: number | null = null;
  if (closingBalance !== null && !Number.isNaN(closingBalance)) {
    const netSum = transactions.reduce(
      (sum, t) => sum + (t.direction === 'inflow' ? t.amount : -t.amount),
      0
    );
    openingBalance = Number((closingBalance - netSum).toFixed(2));
  }

  const normalizedBankCode = bankId ? bankId.padStart(3, '0') : '';
  const bankName = BANK_CODES_BR[normalizedBankCode] || orgName || bankId;

  return {
    format: 'OFX',
    transactions,
    openingBalance,
    closingBalance: closingBalance !== null && !Number.isNaN(closingBalance) ? closingBalance : null,
    detectedBankInfo: {
      bank: bankName || undefined,
      agency: branchId || undefined,
      accountNumber: acctId || undefined,
    },
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Parser determinístico para extratos bancários em CSV (Itaú, Nubank, Inter, Bradesco, Cora, BB, etc.).
 * Suporta delimitador `;`, `,` ou `\t`, coluna única de valor ou colunas separadas de Crédito/Débito.
 */
export function parseCSVStatement(content: string): ParsedStatementResult {
  const rawLines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return { format: 'CSV', transactions: [] };
  }

  // Detect delimiter from first 10 lines
  const sample = rawLines.slice(0, 10).join('\n');
  const semiCount = (sample.match(/;/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const tabCount = (sample.match(/\t/g) || []).length;
  const delimiter = semiCount >= commaCount && semiCount >= tabCount ? ';' : tabCount > commaCount ? '\t' : ',';

  let headerIdx = -1;
  let dateCol = -1;
  let descCol = -1;
  let amountCol = -1;
  let creditCol = -1;
  let debitCol = -1;
  let balanceCol = -1;

  for (let i = 0; i < Math.min(12, rawLines.length); i++) {
    const cols = splitCsvLine(rawLines[i], delimiter).map((c) =>
      c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    );

    const dIdx = cols.findIndex((c) => c === 'data' || c.includes('data') || c === 'date' || c.includes('dt.'));
    const descIdx = cols.findIndex(
      (c) =>
        c.includes('descri') ||
        c.includes('histor') ||
        c.includes('lancamento') ||
        c.includes('memo') ||
        c.includes('titulo') ||
        c.includes('estabelecimento')
    );
    const valIdx = cols.findIndex(
      (c) => c === 'valor' || c.includes('valor (r$)') || c.includes('valor r$') || c === 'amount' || c === 'value'
    );
    const credIdx = cols.findIndex((c) => c.includes('credito') || c.includes('entrada'));
    const debIdx = cols.findIndex((c) => c.includes('debito') || c.includes('saida'));
    const balIdx = cols.findIndex((c) => c === 'saldo' || c.includes('saldo'));

    if (dIdx !== -1 && (valIdx !== -1 || credIdx !== -1 || debIdx !== -1)) {
      headerIdx = i;
      dateCol = dIdx;
      descCol = descIdx !== -1 ? descIdx : dIdx + 1;
      amountCol = valIdx;
      creditCol = credIdx;
      debitCol = debIdx;
      balanceCol = balIdx;
      break;
    }
  }

  const transactions: ParsedStatementTransaction[] = [];
  let lastBalance: number | null = null;
  let firstBalance: number | null = null;

  const startRow = headerIdx !== -1 ? headerIdx + 1 : 0;

  for (let i = startRow; i < rawLines.length; i++) {
    const cols = splitCsvLine(rawLines[i], delimiter);
    if (cols.length < 2) continue;

    let date: string | null = null;
    let desc = '';
    let signedAmount = NaN;

    if (headerIdx !== -1) {
      date = parseDateToISO(cols[dateCol] || '');
      desc = (cols[descCol] || '').trim();

      if (amountCol !== -1) {
        signedAmount = parseBrazilianAmount(cols[amountCol] || '');
      } else {
        const credVal = creditCol !== -1 ? parseBrazilianAmount(cols[creditCol] || '') : NaN;
        const debVal = debitCol !== -1 ? parseBrazilianAmount(cols[debitCol] || '') : NaN;
        if (!Number.isNaN(credVal) && credVal !== 0) {
          signedAmount = Math.abs(credVal);
        } else if (!Number.isNaN(debVal) && debVal !== 0) {
          signedAmount = -Math.abs(debVal);
        }
      }

      if (balanceCol !== -1 && cols[balanceCol]) {
        const b = parseBrazilianAmount(cols[balanceCol]);
        if (!Number.isNaN(b)) {
          if (firstBalance === null) firstBalance = b;
          lastBalance = b;
        }
      }
    } else {
      // Heuristic without header: find date col, last numeric col as amount, middle as desc
      for (let c = 0; c < cols.length; c++) {
        const iso = parseDateToISO(cols[c]);
        if (iso && !date) {
          date = iso;
        } else {
          const num = parseBrazilianAmount(cols[c]);
          if (!Number.isNaN(num) && Number.isNaN(signedAmount) && /[\d.,]/.test(cols[c])) {
            signedAmount = num;
          } else if (cols[c] && Number.isNaN(num)) {
            desc = desc ? `${desc} - ${cols[c]}` : cols[c];
          }
        }
      }
    }

    if (!date || Number.isNaN(signedAmount) || signedAmount === 0) continue;

    // Ignore "SALDO ANTERIOR" / "SALDO DO DIA" informational lines
    if (/^saldo\s+(anterior|do\s+dia|inicial|final|total)/i.test(desc)) {
      continue;
    }

    transactions.push({
      date,
      description: desc || 'Lançamento CSV',
      amount: Math.abs(signedAmount),
      direction: signedAmount < 0 ? 'outflow' : 'inflow',
    });
  }

  return {
    format: 'CSV',
    transactions,
    closingBalance: lastBalance,
    openingBalance:
      lastBalance !== null
        ? Number(
            (
              lastBalance -
              transactions.reduce((s, t) => s + (t.direction === 'inflow' ? t.amount : -t.amount), 0)
            ).toFixed(2)
          )
        : null,
  };
}

/**
 * Tenta identificar automaticamente qual conta bancária cadastrada corresponde ao extrato.
 */
export function detectBankAccountMatch(
  detected: { bank?: string; agency?: string; accountNumber?: string } | undefined,
  bankAccounts: BankAccount[]
): BankAccount | undefined {
  if (!detected || bankAccounts.length === 0) return undefined;

  const cleanDigits = (v?: string) => (v || '').replace(/\D/g, '');
  const detectedAcctDigits = cleanDigits(detected.accountNumber);

  // 1. Match by trailing 4+ digits of account number
  if (detectedAcctDigits.length >= 4) {
    const tail = detectedAcctDigits.slice(-4);
    const byAccount = bankAccounts.find((b) => cleanDigits(b.account_number).endsWith(tail));
    if (byAccount) return byAccount;
  }

  // 2. Match by bank name
  if (detected.bank) {
    const bankLower = detected.bank.toLowerCase();
    const byBank = bankAccounts.find(
      (b) =>
        b.bank.toLowerCase().includes(bankLower) ||
        b.name.toLowerCase().includes(bankLower) ||
        bankLower.includes(b.bank.toLowerCase())
    );
    if (byBank) return byBank;
  }

  return undefined;
}
