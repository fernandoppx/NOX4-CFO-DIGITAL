import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, MessageCircle, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import {
  generateWhatsappLinkCode,
  isWhatsappEnabledForCompany,
  listMyWhatsappLinks,
  unlinkWhatsapp,
  WhatsappLinkCode,
  WhatsappLinkedNumber,
} from '../../lib/whatsappService';

interface WhatsAppTabProps {
  companyId: string;
  companyName?: string;
  isPreviewMode?: boolean;
  onActionIntercepted?: (msg: string) => void;
}

const formatDateTime = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Sao_Paulo',
      })
    : '—';

/** Configurações → WhatsApp: gerar código de vinculação e ver/remover números vinculados. */
export const WhatsAppTab: React.FC<WhatsAppTabProps> = ({ companyId, companyName, isPreviewMode, onActionIntercepted }) => {
  const [links, setLinks] = useState<WhatsappLinkedNumber[]>([]);
  const [loading, setLoading] = useState(false);
  const [code, setCode] = useState<WhatsappLinkCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [enabled, setEnabled] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    if (!companyId || isPreviewMode) return;
    setLoading(true);
    // null = não deu para conferir (ex.: migração pendente): mostra a tela normal.
    setEnabled(await isWhatsappEnabledForCompany(companyId));
    const res = await listMyWhatsappLinks(companyId);
    setLinks(res.data);
    if (res.error) setError(res.error);
    setLoading(false);
  }, [companyId, isPreviewMode]);

  useEffect(() => {
    setCode(null);
    setError(null);
    load();
  }, [load]);

  // Contagem regressiva do código e atualização da lista depois de vincular.
  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    const r = setInterval(load, 10000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [code, load]);

  const secondsLeft = code ? Math.max(0, Math.floor((Date.parse(code.expiresAt) - now) / 1000)) : 0;

  const handleGenerate = async () => {
    if (isPreviewMode) {
      onActionIntercepted?.('A vinculação do WhatsApp não está disponível no modo de visualização.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await generateWhatsappLinkCode(companyId);
    if (res.error) setError(res.error);
    setCode(res.data);
    setNow(Date.now());
    setBusy(false);
  };

  const handleUnlink = async (id: string) => {
    if (!window.confirm('Desvincular este número? Ele deixa de consultar os dados desta empresa pelo WhatsApp.')) return;
    setBusy(true);
    const res = await unlinkWhatsapp(id);
    if (res.error) setError(res.error);
    await load();
    setBusy(false);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 shadow-sm text-xs">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
          <MessageCircle className="w-4 h-4" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-slate-800 font-heading">Assistente no WhatsApp</h3>
          <p className="text-slate-500 mt-0.5">
            Vincule o seu número para consultar saldo, contas a pagar e a receber, gastos e lucro
            {companyName ? ` de ${companyName}` : ' desta empresa'} pelo WhatsApp e, se o seu perfil for Proprietário ou
            Financeiro, lançar despesas e receitas por comprovante ou mensagem — sempre com a sua confirmação — e receber
            todo dia às 8h o aviso das contas atrasadas ou vencendo. Cada pessoa vincula o próprio número.
          </p>
        </div>
      </div>

      {enabled === false && (
        <div className="border border-amber-200 bg-amber-50 text-amber-800 rounded-lg p-3">
          O WhatsApp ainda não foi liberado para {companyName || 'esta empresa'}. Fale com o suporte do NOX4 para ativar.
        </div>
      )}

      <div className={`border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50 ${enabled === false ? 'opacity-60' : ''}`}>
        <p className="font-semibold text-slate-700">Como vincular</p>
        <ol className="list-decimal list-inside space-y-1 text-slate-600">
          <li>Clique em “Gerar código”. O código vale 10 minutos e só pode ser usado uma vez.</li>
          <li>Do seu celular, envie ao número do NOX4 no WhatsApp: <span className="font-mono font-semibold">vincular</span> seguido do código.</li>
          <li>O número fica ligado ao seu usuário e a esta empresa. Para trocar de empresa, gere um código com a outra empresa ativa.</li>
        </ol>

        {code && secondsLeft > 0 ? (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="font-mono text-2xl font-bold tracking-[0.3em] text-slate-900 bg-white border border-slate-200 rounded-lg px-4 py-2">
              {code.code}
            </span>
            <div className="text-slate-600">
              <p>
                Envie: <span className="font-mono font-semibold">vincular {code.code}</span>
              </p>
              <p className="text-slate-500">
                Expira em {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
              </p>
            </div>
          </div>
        ) : code ? (
          <p className="text-amber-700">O código expirou. Gere outro.</p>
        ) : null}

        <button
          onClick={handleGenerate}
          disabled={busy || !companyId || enabled === false}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {code ? 'Gerar novo código' : 'Gerar código'}
        </button>
      </div>

      {error && <p className="text-red-600">{error}</p>}

      <div className="space-y-2">
        <p className="font-semibold text-slate-700">Seus números vinculados a esta empresa</p>
        {loading ? (
          <p className="text-slate-500 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando…
          </p>
        ) : links.length === 0 ? (
          <p className="text-slate-500">Nenhum número vinculado.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {links.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                  <div>
                    <p className="font-mono text-slate-800">{l.maskedNumber}</p>
                    <p className="text-slate-500">
                      Vinculado em {formatDateTime(l.createdAt)} · Último uso {formatDateTime(l.lastMessageAt)}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleUnlink(l.id)}
                  disabled={busy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:text-red-600 hover:border-red-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Desvincular
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-slate-400">
          Também dá para desvincular enviando “desvincular” pelo próprio WhatsApp.
        </p>
      </div>
    </div>
  );
};
