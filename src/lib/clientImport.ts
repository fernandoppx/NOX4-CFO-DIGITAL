// Importação de clientes por planilha (Excel .xlsx ou CSV).
//
// Parte pura (sem React e sem banco), para ser testada isoladamente:
//  - lê CSV com ; ou , (o Excel brasileiro salva com ;);
//  - reconhece as colunas pelo nome do cabeçalho (vários apelidos);
//  - normaliza documento, telefone, valores em R$ e datas;
//  - marca cada linha como nova, duplicada (já existe no NOX4 ou repetida na
//    planilha) ou com erro. Duplicados são pulados, nunca sobrescrevem cadastro.

import type { Client } from '../types';

export const MAX_IMPORT_ROWS = 2000;
const TEMPLATE_EXAMPLE_NAME = 'Cliente Exemplo Ltda';

export type ImportField =
  | 'name'
  | 'document'
  | 'email'
  | 'phone'
  | 'segment'
  | 'contract_start_date'
  | 'contract_value'
  | 'mrr'
  | 'status';

export const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Nome',
  document: 'CPF/CNPJ',
  email: 'E-mail',
  phone: 'Telefone',
  segment: 'Segmento',
  contract_start_date: 'Início do contrato',
  contract_value: 'Valor do contrato',
  mrr: 'Mensalidade',
  status: 'Situação',
};

const norm = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const ALIASES: Record<ImportField, string[]> = {
  name: ['nome', 'cliente', 'nome do cliente', 'razao social', 'nome fantasia', 'empresa', 'nome completo'],
  document: ['cpf cnpj', 'cpf', 'cnpj', 'documento', 'cpf ou cnpj', 'cnpj cpf', 'doc'],
  email: ['email', 'e mail', 'correio eletronico'],
  phone: ['telefone', 'celular', 'whatsapp', 'fone', 'tel', 'contato', 'telefone celular'],
  segment: ['segmento', 'ramo', 'categoria', 'setor'],
  contract_start_date: ['inicio do contrato', 'inicio', 'data de inicio', 'data inicio', 'cliente desde', 'data do contrato'],
  contract_value: ['valor do contrato', 'valor contrato', 'valor total', 'contrato'],
  mrr: ['mensalidade', 'mrr', 'valor mensal', 'recorrencia', 'mensal'],
  status: ['situacao', 'status'],
};

/** Mapeia índice da coluna -> campo, a partir da linha de cabeçalho. */
export function detectColumns(header: unknown[]): Partial<Record<ImportField, number>> {
  const map: Partial<Record<ImportField, number>> = {};
  header.forEach((cell, i) => {
    const h = norm(cell);
    if (!h) return;
    for (const field of Object.keys(ALIASES) as ImportField[]) {
      if (map[field] !== undefined) continue;
      if (ALIASES[field].includes(h)) {
        map[field] = i;
        return;
      }
    }
  });
  return map;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** CSV -> matriz. Aceita ; ou , (detecta pela primeira linha), aspas e BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

// ---------------------------------------------------------------------------
// Normalização de valores
// ---------------------------------------------------------------------------

export const onlyDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export function maskDocument(digits: string): string {
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return digits;
}

export function maskPhone(digits: string): string {
  let d = digits;
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return d;
}

/** "R$ 1.234,56", "1234.56", 1234.56 -> 1234.56. Vazio -> 0. Inválido -> null. */
export function parseMoney(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = String(v).replace(/R\$|\s/gi, '').trim();
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Date, "dd/mm/aaaa", "aaaa-mm-dd" ou número de série do Excel -> "aaaa-mm-dd". Vazio -> ''. Inválido -> null. */
export function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return validYmd(y, Number(m[2]), Number(m[1]));
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

function validYmd(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

export function parseStatus(v: unknown): 'active' | 'churned' | 'prospect' | null {
  const s = norm(v);
  if (!s || ['ativo', 'ativa', 'active', 'cliente', 'sim'].includes(s)) return 'active';
  if (['prospect', 'prospecto', 'lead', 'potencial', 'negociacao', 'em negociacao'].includes(s)) return 'prospect';
  if (['cancelado', 'cancelada', 'inativo', 'inativa', 'churn', 'churned', 'perdido', 'encerrado', 'nao'].includes(s)) return 'churned';
  return null;
}

// ---------------------------------------------------------------------------
// Análise da planilha
// ---------------------------------------------------------------------------

export type ImportClient = Omit<Client, 'id' | 'created_at' | 'company_id'>;

export interface ImportRow {
  line: number; // linha na planilha (1 = cabeçalho)
  kind: 'new' | 'duplicate' | 'error';
  reason?: string;
  client: ImportClient;
}

export interface ImportAnalysis {
  rows: ImportRow[];
  columns: Partial<Record<ImportField, number>>;
  fatal?: string;
  truncated: boolean;
}

const nameKey = (s: string) => norm(s);

export function analyzeRows(matrix: unknown[][], existing: Client[], todayIso: string): ImportAnalysis {
  const nonEmpty = matrix.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
  if (!nonEmpty.length) return { rows: [], columns: {}, fatal: 'A planilha está vazia.', truncated: false };

  // Cabeçalho: a primeira das 5 primeiras linhas que tenha a coluna de nome.
  let headerIdx = -1;
  let columns: Partial<Record<ImportField, number>> = {};
  for (let i = 0; i < Math.min(5, nonEmpty.length); i++) {
    const c = detectColumns(nonEmpty[i]);
    if (c.name !== undefined) {
      headerIdx = i;
      columns = c;
      break;
    }
  }
  if (headerIdx < 0) {
    return {
      rows: [],
      columns: {},
      fatal: 'Não encontrei a coluna "Nome" no cabeçalho. Use o modelo de planilha ou renomeie a coluna do nome do cliente para "Nome".',
      truncated: false,
    };
  }

  const existingDocs = new Set(existing.map((c) => onlyDigits(c.document)).filter((d) => d.length >= 11));
  const existingNames = new Set(existing.map((c) => nameKey(c.name || '')));
  const seenDocs = new Set<string>();
  const seenNames = new Set<string>();

  const body = nonEmpty.slice(headerIdx + 1);
  const truncated = body.length > MAX_IMPORT_ROWS;
  const get = (r: unknown[], f: ImportField) => (columns[f] === undefined ? '' : r[columns[f] as number]);

  const rows: ImportRow[] = body.slice(0, MAX_IMPORT_ROWS).map((r, i) => {
    const line = headerIdx + i + 2;
    const name = String(get(r, 'name') ?? '').replace(/\s+/g, ' ').trim();
    const docDigits = onlyDigits(get(r, 'document'));
    const email = String(get(r, 'email') ?? '').trim().toLowerCase();
    const phoneDigits = onlyDigits(get(r, 'phone'));
    const start = parseDate(get(r, 'contract_start_date'));
    const value = parseMoney(get(r, 'contract_value'));
    const mrr = parseMoney(get(r, 'mrr'));
    const status = parseStatus(get(r, 'status'));
    const client: ImportClient = {
      name,
      document: maskDocument(docDigits),
      email,
      phone: maskPhone(phoneDigits),
      segment: String(get(r, 'segment') ?? '').trim() || undefined,
      contract_start_date: start || todayIso,
      contract_value: value ?? 0,
      mrr: mrr ?? 0,
      status: (status || 'active') as Client['status'],
    };

    const errors: string[] = [];
    if (!name) errors.push('sem nome');
    if (name === TEMPLATE_EXAMPLE_NAME) errors.push('linha de exemplo do modelo (apague antes de importar)');
    if (docDigits && docDigits.length !== 11 && docDigits.length !== 14) errors.push('CPF/CNPJ com quantidade de dígitos inválida');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('e-mail inválido');
    if (start === null) errors.push('data de início inválida (use dd/mm/aaaa)');
    if (value === null || (value ?? 0) < 0) errors.push('valor do contrato inválido');
    if (mrr === null || (mrr ?? 0) < 0) errors.push('mensalidade inválida');
    if (status === null) errors.push('situação não reconhecida (use Ativo, Prospect ou Cancelado)');
    if (errors.length) return { line, kind: 'error', reason: errors.join('; '), client };

    const nk = nameKey(name);
    if (docDigits) {
      if (existingDocs.has(docDigits)) return { line, kind: 'duplicate', reason: 'CPF/CNPJ já cadastrado no NOX4', client };
      if (seenDocs.has(docDigits)) return { line, kind: 'duplicate', reason: 'CPF/CNPJ repetido na planilha', client };
      seenDocs.add(docDigits);
    } else {
      if (existingNames.has(nk)) return { line, kind: 'duplicate', reason: 'nome já cadastrado no NOX4 (sem CPF/CNPJ para conferir)', client };
      if (seenNames.has(nk)) return { line, kind: 'duplicate', reason: 'nome repetido na planilha', client };
    }
    seenNames.add(nk);
    return { line, kind: 'new', client };
  });

  return { rows, columns, truncated };
}

/** Modelo para o usuário baixar e preencher (CSV com ; para abrir no Excel). */
export function templateCsv(): string {
  const header = ['Nome', 'CPF/CNPJ', 'E-mail', 'Telefone', 'Segmento', 'Início do contrato', 'Valor do contrato', 'Mensalidade', 'Situação'];
  const example = ['Cliente Exemplo Ltda', '00.000.000/0001-00', 'financeiro@exemplo.com.br', '(12) 99999-0000', 'Serviços', '01/01/2026', '0', '500,00', 'Ativo'];
  return '\uFEFF' + [header, example].map((r) => r.join(';')).join('\r\n') + '\r\n';
}
