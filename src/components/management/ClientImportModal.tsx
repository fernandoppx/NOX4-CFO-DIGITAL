import React, { useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import type { Client } from '../../types';
import { formatCurrency, getTodayISO } from '../../lib/utils';
import {
  FIELD_LABELS,
  ImportAnalysis,
  ImportClient,
  ImportField,
  MAX_IMPORT_ROWS,
  analyzeRows,
  parseCsv,
  templateCsv,
} from '../../lib/clientImport';

interface Props {
  existing: Client[];
  onClose: () => void;
  /** Grava os clientes novos; devolve quantos foram gravados ou lança erro. */
  onImport: (clients: ImportClient[]) => Promise<number>;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

async function readMatrix(file: File): Promise<unknown[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    return (await readSheet(file)) as unknown[][];
  }
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    // CSV salvo pelo Excel antigo vem em Windows-1252: acentos viram "\uFFFD".
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
    return parseCsv(text);
  }
  if (name.endsWith('.xls')) throw new Error('Arquivo .xls (Excel antigo) não é aceito. No Excel, use "Salvar como" → Pasta de Trabalho do Excel (.xlsx) ou CSV.');
  throw new Error('Envie um arquivo .xlsx ou .csv.');
}

/** Importação de clientes por planilha: escolher arquivo → prévia → importar só os novos. */
export const ClientImportModal: React.FC<Props> = ({ existing, onClose, onImport }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  const counts = useMemo(() => {
    const rows = analysis?.rows || [];
    return {
      new: rows.filter((r) => r.kind === 'new').length,
      duplicate: rows.filter((r) => r.kind === 'duplicate').length,
      error: rows.filter((r) => r.kind === 'error').length,
    };
  }, [analysis]);

  const pick = async (file?: File | null) => {
    if (!file) return;
    setError(null);
    setDone(null);
    setAnalysis(null);
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) return setError('Arquivo muito grande (máximo 5 MB).');
    setBusy(true);
    try {
      const matrix = await readMatrix(file);
      const a = analyzeRows(matrix, existing, getTodayISO());
      if (a.fatal) setError(a.fatal);
      else setAnalysis(a);
    } catch (e: any) {
      setError(e?.message || 'Não consegui ler o arquivo.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo-importar-clientes-nox4.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const confirm = async () => {
    if (!analysis) return;
    const toInsert = analysis.rows.filter((r) => r.kind === 'new').map((r) => r.client);
    if (!toInsert.length) return;
    setBusy(true);
    setError(null);
    try {
      setDone(await onImport(toInsert));
    } catch (e: any) {
      setError(e?.message || 'Não foi possível importar. Nenhum cliente foi gravado.');
    } finally {
      setBusy(false);
    }
  };

  const recognized = analysis ? (Object.keys(analysis.columns) as ImportField[]).map((f) => FIELD_LABELS[f]) : [];

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-xl">
        <div className="flex items-center justify-between p-5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            <h3 className="text-base font-bold text-slate-800 font-heading">Importar clientes</h3>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Fechar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-auto">
          {done !== null ? (
            <div className="flex items-start gap-2.5 p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-sm">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
              <div>
                <b>{done} cliente(s) importado(s).</b>
                {counts.duplicate + counts.error > 0 && (
                  <div className="text-xs mt-1">
                    {counts.duplicate} duplicado(s) e {counts.error} com erro ficaram de fora. Corrija na planilha e importe de novo: os que já entraram serão pulados.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="text-xs text-slate-600 space-y-1">
                <p>
                  Envie uma planilha <b>.xlsx</b> ou <b>.csv</b> com uma linha por cliente. Só a coluna <b>Nome</b> é obrigatória; as outras são
                  reconhecidas pelo título: CPF/CNPJ, E-mail, Telefone, Segmento, Início do contrato, Valor do contrato, Mensalidade e Situação
                  (Ativo, Prospect ou Cancelado).
                </p>
                <p>
                  Clientes que já existem (mesmo CPF/CNPJ ou, sem documento, mesmo nome) são pulados: nenhum cadastro é alterado. Até {MAX_IMPORT_ROWS}{' '}
                  linhas por arquivo.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => inputRef.current?.click()}
                  disabled={busy}
                  className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold disabled:opacity-60"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {fileName ? 'Escolher outro arquivo' : 'Escolher planilha'}
                </button>
                <button
                  onClick={downloadTemplate}
                  className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg text-xs font-bold"
                >
                  <Download className="w-4 h-4" /> Baixar modelo
                </button>
                <input ref={inputRef} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
              </div>
              {fileName && <div className="text-[11px] text-slate-500">Arquivo: {fileName}</div>}
            </>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}

          {analysis && done === null && (
            <>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-lg font-bold text-emerald-700">{counts.new}</div>
                  <div className="text-[10px] uppercase tracking-wider text-emerald-700">novos</div>
                </div>
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-lg font-bold text-amber-700">{counts.duplicate}</div>
                  <div className="text-[10px] uppercase tracking-wider text-amber-700">já existem</div>
                </div>
                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                  <div className="text-lg font-bold text-rose-700">{counts.error}</div>
                  <div className="text-[10px] uppercase tracking-wider text-rose-700">com erro</div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500">Colunas reconhecidas: {recognized.join(', ')}.</div>
              {analysis.truncated && (
                <div className="text-[11px] text-amber-700">A planilha tem mais de {MAX_IMPORT_ROWS} linhas: só as primeiras {MAX_IMPORT_ROWS} foram lidas.</div>
              )}
              <div className="border border-slate-200 rounded-lg overflow-auto max-h-72">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 sticky top-0">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Linha</th>
                      <th className="px-2 py-1.5 text-left">Nome</th>
                      <th className="px-2 py-1.5 text-left">CPF/CNPJ</th>
                      <th className="px-2 py-1.5 text-right">Mensalidade</th>
                      <th className="px-2 py-1.5 text-left">Resultado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analysis.rows.map((r) => (
                      <tr key={r.line}>
                        <td className="px-2 py-1.5 text-slate-400">{r.line}</td>
                        <td className="px-2 py-1.5 text-slate-800">{r.client.name || '—'}</td>
                        <td className="px-2 py-1.5 text-slate-600">{r.client.document || '—'}</td>
                        <td className="px-2 py-1.5 text-right text-slate-600">{r.client.mrr ? formatCurrency(r.client.mrr) : '—'}</td>
                        <td
                          className={`px-2 py-1.5 ${r.kind === 'new' ? 'text-emerald-700' : r.kind === 'duplicate' ? 'text-amber-700' : 'text-rose-700'}`}
                        >
                          {r.kind === 'new' ? 'Novo' : r.reason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 p-4 border-t border-slate-100">
          <button onClick={onClose} className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 rounded-lg">
            {done !== null ? 'Fechar' : 'Cancelar'}
          </button>
          {done === null && (
            <button
              onClick={confirm}
              disabled={busy || !counts.new}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              {busy && analysis ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Importar {counts.new} cliente(s)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
