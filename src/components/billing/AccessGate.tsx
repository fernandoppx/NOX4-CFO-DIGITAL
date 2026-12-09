import React, { useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CreditCard, ExternalLink, Lock, LogOut, MessageCircle, QrCode, RefreshCw, X } from 'lucide-react';
import { NoxLogo } from '../brand/NoxLogo';
import {
  AccessStatus,
  AsaasStartCheckoutResponse,
  fetchAccessStatus,
  formatCurrencyBRL,
  invokeAnnualRenewal,
} from '../../lib/billingService';
import { SUPPORT_WHATSAPP_NUMBER } from '../../lib/support';
import { Company } from '../../types';

const formatDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });
};

const supportUrl = (companyName: string) =>
  `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    `Olá! Preciso regularizar o pagamento do NOX4 da empresa ${companyName}.`
  )}`;

/** Carrega a situação de acesso da empresa e confere de novo a cada 5 minutos. */
export function useAccessStatus(organizationId: string, enabled: boolean) {
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled || !organizationId) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    const load = () => fetchAccessStatus(organizationId).then((s) => !cancelled && setStatus(s));
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [organizationId, enabled, version]);
  return { status, refresh: () => setVersion((v) => v + 1) };
}

// ---------------------------------------------------------------------------
// Renovação do plano anual (Pix à vista ou cartão em 12x)
// ---------------------------------------------------------------------------
export const AnnualRenewalModal: React.FC<{
  isOpen: boolean;
  organizationId: string;
  onClose: () => void;
  onPaid: () => void;
}> = ({ isOpen, organizationId, onClose, onPaid }) => {
  const [option, setOption] = useState<'pix_yearly' | 'card_12x'>('card_12x');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AsaasStartCheckoutResponse | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setResult(null);
      setError(null);
    }
  }, [isOpen]);

  // Depois de gerar a cobrança, confere a cada 10 s se a renovação já entrou.
  useEffect(() => {
    if (!isOpen || !result) return;
    const timer = setInterval(async () => {
      const s = await fetchAccessStatus(organizationId);
      if (s && s.aviso !== 'renovacao' && !s.bloqueado) {
        clearInterval(timer);
        onPaid();
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [isOpen, result, organizationId]);

  if (!isOpen) return null;

  const generate = async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await invokeAnnualRenewal(organizationId, option);
    setLoading(false);
    if (err || !data) {
      setError(err || 'Não foi possível gerar a cobrança.');
      return;
    }
    setResult(data);
    if (data.paymentOption === 'card_12x' && data.invoiceUrl) {
      window.open(data.invoiceUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/70 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="renewal-title">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4 text-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="renewal-title" className="text-lg font-bold">Renovar plano anual</h2>
            <p className="text-xs text-slate-500 mt-0.5">O novo ano começa quando o atual terminar.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100" aria-label="Fechar">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!result ? (
          <>
            <div className="grid grid-cols-1 gap-2">
              {([
                { id: 'card_12x' as const, icon: <CreditCard className="w-4 h-4 text-blue-600" />, title: 'Cartão em 12x', note: 'Você digita o cartão na página segura do Asaas.' },
                { id: 'pix_yearly' as const, icon: <QrCode className="w-4 h-4 text-emerald-600" />, title: 'Pix à vista', note: 'Valor com 2 meses grátis.' },
              ]).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setOption(o.id)}
                  aria-pressed={option === o.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border text-left ${
                    option === o.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {o.icon}
                  <span>
                    <span className="block text-sm font-bold">{o.title}</span>
                    <span className="block text-xs text-slate-500">{o.note}</span>
                  </span>
                </button>
              ))}
            </div>
            {error && <p className="text-xs text-rose-600" role="alert">{error}</p>}
            <button
              type="button"
              onClick={generate}
              disabled={loading}
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {loading && <RefreshCw className="w-4 h-4 animate-spin" />}
              {loading ? 'Gerando cobrança...' : 'Gerar cobrança da renovação'}
            </button>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              <strong>
                {result.firstPayment?.installments && result.firstPayment.installments > 1
                  ? `${result.firstPayment.installments}x de ${formatCurrencyBRL(result.firstPayment.amount)}`
                  : formatCurrencyBRL(result.firstPayment?.amount ?? 0)}
              </strong>{' '}
              · acesso até {formatDate(result.firstPayment?.periodEnd)}
            </p>
            {result.pix?.encodedImage && (
              <div className="flex justify-center">
                <img src={`data:image/png;base64,${result.pix.encodedImage}`} alt="QR Code Pix" className="w-44 h-44" />
              </div>
            )}
            {result.pix?.payload && (
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(result.pix!.payload!)}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Copiar código Pix
              </button>
            )}
            {result.invoiceUrl && (
              <a
                href={result.invoiceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-2"
              >
                <ExternalLink className="w-4 h-4" />
                {result.paymentOption === 'card_12x' ? 'Pagar com cartão' : 'Abrir cobrança'}
              </a>
            )}
            <p className="text-xs text-slate-500">Assim que o pagamento for confirmado, o aviso some sozinho.</p>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Aviso no topo: atraso (até o bloqueio) ou renovação do anual chegando
// ---------------------------------------------------------------------------
export const AccessNoticeBanner: React.FC<{
  status: AccessStatus | null;
  canRenew: boolean;
  onRenew: () => void;
  floating?: boolean;
}> = ({ status, canRenew, onRenew, floating }) => {
  const [hidden, setHidden] = useState(false);
  if (!status || status.bloqueado || !status.aviso || hidden) return null;

  const atraso = status.aviso === 'atraso';
  const dias = status.dias_para_bloqueio ?? 0;
  const text = atraso
    ? `Há um pagamento do NOX4 em aberto. Regularize para não perder o acesso${
        dias > 0 ? ` (o acesso é bloqueado em ${dias} ${dias === 1 ? 'dia' : 'dias'})` : ''
      }.`
    : `Seu plano anual termina em ${formatDate(status.vence_em)}. Renove para continuar usando o NOX4.`;

  return (
    <div
      role="status"
      className={`${floating ? 'fixed top-2 left-2 right-2 z-[70] shadow-lg' : 'mb-4'} flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border text-xs ${
        atraso ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-900'
      }`}
    >
      <span className="flex items-start gap-2">
        {atraso ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CalendarClock className="w-4 h-4 shrink-0" />}
        {text}
      </span>
      <span className="flex items-center gap-2">
        {atraso && status.link_pagamento && (
          <a
            href={status.link_pagamento}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold"
          >
            Pagar agora
          </a>
        )}
        {!atraso && canRenew && status.renovacao_disponivel && (
          <button type="button" onClick={onRenew} className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold">
            Renovar
          </button>
        )}
        <button type="button" onClick={() => setHidden(true)} className="p-1 rounded hover:bg-black/5" aria-label="Fechar aviso">
          <X className="w-3.5 h-3.5" />
        </button>
      </span>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Tela de bloqueio (atraso há mais de 7 dias, renovação vencida ou cancelada)
// ---------------------------------------------------------------------------
export const AccessBlockedView: React.FC<{
  status: AccessStatus;
  company: Company | null;
  companies: Company[];
  canRenew: boolean;
  onRenew: () => void;
  onSelectCompany: (id: string) => void;
  onRefresh: () => void;
  onLogout: () => void;
}> = ({ status, company, companies, canRenew, onRenew, onSelectCompany, onRefresh, onLogout }) => {
  const name = company?.name || 'sua empresa';
  const title =
    status.motivo === 'renovacao_vencida'
      ? 'O plano anual venceu'
      : status.motivo === 'cancelada'
        ? 'A assinatura foi cancelada'
        : 'Acesso pausado por falta de pagamento';
  const text =
    status.motivo === 'renovacao_vencida'
      ? `O plano anual de ${name} terminou em ${formatDate(status.vence_em)}. Renove para voltar a usar o NOX4.`
      : status.motivo === 'cancelada'
        ? `A assinatura de ${name} foi cancelada e o período pago terminou em ${formatDate(status.vence_em)}. Fale com o suporte para contratar de novo.`
        : `Há um pagamento de ${name} em aberto desde ${formatDate(status.atraso_desde)}. Assim que ele for confirmado, o acesso volta sozinho.`;

  return (
    <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col items-center justify-center px-4 py-10">
      <NoxLogo size="md" layout="vertical" theme="dark" showSubtitle={true} />
      <div className="mt-8 w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 text-center">
        <div className="w-12 h-12 mx-auto rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-white">{title}</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{text}</p>
          <p className="text-xs text-slate-500">Seus dados continuam guardados e não foram apagados.</p>
        </div>

        <div className="space-y-2">
          {status.link_pagamento && status.motivo === 'pagamento_atrasado' && (
            <a
              href={status.link_pagamento}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              <ExternalLink className="w-4 h-4" /> Pagar a cobrança em aberto
            </a>
          )}
          {status.motivo === 'renovacao_vencida' && canRenew && (
            <button type="button" onClick={onRenew} className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold">
              Renovar o plano anual
            </button>
          )}
          {status.motivo === 'renovacao_vencida' && !canRenew && (
            <p className="text-xs text-slate-400">Peça ao Proprietário da empresa para renovar o plano.</p>
          )}
          <a
            href={supportUrl(name)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold flex items-center justify-center gap-2"
          >
            <MessageCircle className="w-4 h-4" /> Falar com o suporte no WhatsApp
          </a>
          <button type="button" onClick={onRefresh} className="w-full py-2 text-xs text-slate-400 hover:text-white flex items-center justify-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Já paguei, verificar de novo
          </button>
        </div>

        {companies.length > 1 && (
          <div className="pt-4 border-t border-slate-800 text-left space-y-2">
            <label htmlFor="blocked-switch-company" className="text-xs text-slate-400">Abrir outra empresa</label>
            <select
              id="blocked-switch-company"
              value={company?.id || ''}
              onChange={(e) => onSelectCompany(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        <button type="button" onClick={onLogout} className="text-xs text-slate-500 hover:text-rose-400 flex items-center justify-center gap-1.5 mx-auto">
          <LogOut className="w-3.5 h-3.5" /> Sair
        </button>
      </div>
    </div>
  );
};
