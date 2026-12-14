import React, { useState } from 'react';
import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import { Category, Expense, Revenue } from '../../types';
import { resetCompanyTransactions } from '../../lib/financialRepository';

/**
 * Zona de risco (só System Admin): apaga todas as receitas e despesas da
 * empresa selecionada para recomeçar os testes. Antes de apagar, baixa um CSV
 * de backup no mesmo formato da tela "Importar Lançamentos (CSV)", então dá
 * para reimportar o que foi apagado.
 */
interface ResetTransactionsCardProps {
  companyId: string;
  companyName: string;
  revenues: Revenue[];
  expenses: Expense[];
  categories: Category[];
  onReset: () => void;
}

const toBR = (iso?: string) => {
  if (!iso) return '';
  const m = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

const money = (n: number) =>
  (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const clean = (t?: string | null) => String(t ?? '').replace(/[;\r\n]+/g, ' ').trim();

const isSettled = (status?: string) => status === 'paid' || status === 'received';

function buildBackupCsv(
  revenues: Revenue[],
  expenses: Expense[],
  categories: Category[]
): { receitas: string; despesas: string } {
  const catName = (id: string) => categories.find((c) => c.id === id)?.name || '';
  const header = 'Descrição; Valor; Competência; Vencimento; Categoria; Status; Data de pagamento; Fornecedor/Cliente; Observações';

  const rev = revenues.map((r) =>
    [
      clean(r.description),
      money(r.gross_amount),
      toBR(r.competence_date),
      toBR(r.due_date),
      clean(catName(r.category_id)),
      isSettled(r.status) ? 'recebido' : '',
      toBR(r.received_date || r.payment_date),
      '',
      clean(r.notes),
    ].join('; ')
  );

  const exp = expenses.map((e) =>
    [
      clean(e.description),
      money(e.amount),
      toBR(e.competence_date),
      toBR(e.due_date),
      clean(catName(e.category_id)),
      isSettled(e.status) ? 'pago' : '',
      toBR(e.paid_date || e.payment_date),
      clean(e.supplier),
      clean(e.notes),
    ].join('; ')
  );

  return {
    receitas: [header, ...rev].join('\n'),
    despesas: [header, ...exp].join('\n'),
  };
}

function downloadText(filename: string, content: string) {
  // BOM para o Excel abrir os acentos corretamente
  const blob = new Blob(['﻿' + content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'empresa';

export const ResetTransactionsCard: React.FC<ResetTransactionsCardProps> = ({
  companyId,
  companyName,
  revenues,
  expenses,
  categories,
  onReset,
}) => {
  const [open, setOpen] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [clearAssistant, setClearAssistant] = useState(true);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const total = revenues.length + expenses.length;
  const nameMatches = typedName.trim().toLowerCase() === companyName.trim().toLowerCase();

  const downloadBackup = () => {
    const { receitas, despesas } = buildBackupCsv(revenues, expenses, categories);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const base = `backup-${slug(companyName)}-${stamp}`;
    if (revenues.length > 0) downloadText(`${base}-receitas.csv`, receitas);
    if (expenses.length > 0) downloadText(`${base}-despesas.csv`, despesas);
  };

  const handleReset = async () => {
    if (!nameMatches || running) return;
    setRunning(true);
    setMessage(null);
    try {
      // Backup automático antes de apagar
      if (total > 0) downloadBackup();
      const { data, error } = await resetCompanyTransactions(companyId, typedName.trim(), clearAssistant);
      if (error || !data) {
        setMessage({ kind: 'error', text: error || 'Não foi possível resetar os lançamentos.' });
        return;
      }
      const partes = [`${data.receitas} receita(s)`, `${data.despesas} despesa(s)`];
      if (clearAssistant) partes.push(`${data.mensagens_assistente} mensagem(ns) do assistente`);
      setMessage({ kind: 'ok', text: `Pronto. Apagados: ${partes.join(', ')}. O backup foi baixado.` });
      setOpen(false);
      setTypedName('');
      onReset();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="p-4 border border-rose-200 bg-rose-50/40 rounded-xl text-xs space-y-3">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <div>
          <div className="font-bold text-rose-800">Zona de risco · Resetar lançamentos (só System Admin)</div>
          <p className="text-slate-600 mt-0.5 leading-relaxed">
            Apaga todas as receitas e despesas de <strong>{companyName}</strong> ({total} lançamento(s)) para recomeçar os
            testes. Plano de contas, clientes, produtos, centros de resultado, contas bancárias, orçamento e equipe são
            mantidos. Antes de apagar, o sistema baixa um CSV de backup que pode ser reimportado em "Importar
            Lançamentos (CSV)".
          </p>
        </div>
      </div>

      {message && (
        <div
          className={`px-3 py-2 rounded-lg font-semibold ${
            message.kind === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-100 text-rose-700'
          }`}
        >
          {message.text}
        </div>
      )}

      {!open ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={downloadBackup}
            disabled={total === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg font-bold disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Baixar backup (CSV)
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setMessage(null);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-lg font-bold cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Resetar entradas e saídas
          </button>
        </div>
      ) : (
        <div className="space-y-2.5 bg-white border border-rose-200 rounded-lg p-3">
          <p className="text-slate-700">
            Esta ação não pode ser desfeita. Para confirmar, digite o nome da empresa:{' '}
            <strong className="select-all">{companyName}</strong>
          </p>
          <input
            type="text"
            value={typedName}
            onChange={(e) => setTypedName(e.target.value)}
            placeholder={companyName}
            autoFocus
            className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-300"
          />
          <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={clearAssistant}
              onChange={(e) => setClearAssistant(e.target.checked)}
            />
            Limpar também a conversa do Assistente de Lançamentos
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setTypedName('');
              }}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!nameMatches || running}
              className="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold disabled:opacity-50 cursor-pointer"
            >
              {running ? 'Apagando…' : `Apagar ${total} lançamento(s)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
