// Site de administração (admin.nox4.com.br).
//
// Entrada separada do app dos clientes. Fluxo:
//   1. login com e-mail e senha do NOX4;
//   2. só segue se o usuário for System Admin (conferido no banco);
//   3. exige o segundo fator (código do autenticador, MFA TOTP do Supabase):
//      na primeira vez cadastra o autenticador; depois pede o código a cada login;
//   4. com a sessão em nível aal2, mostra o painel.
// O banco também exige aal2 nas funções admin_* (migração 20261217120000).

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { isSystemAdmin } from '../lib/supabaseAuth';
import { SystemAdminPanel } from '../components/admin/SystemAdminPanel';
import type { User } from '../types';

const APP_URL = 'https://app.nox4.com.br';

type Stage =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'denied' }
  | { kind: 'enroll'; factorId: string; qr: string; secret: string }
  | { kind: 'verify'; factorId: string }
  | { kind: 'ready'; user: User };

const card = 'w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl';
const input =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-blue-500';
const button =
  'w-full rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 font-sans">
      <div className="flex flex-col items-center gap-6 w-full">
        <div className="flex items-center gap-3">
          <img src="/favicon.png" alt="" className="w-10 h-10" />
          <div>
            <div className="text-white font-bold leading-tight">NOX4 CFO Digital</div>
            <div className="text-xs text-slate-400">Administração do sistema</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function AdminApp() {
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolve = useCallback(async () => {
    setError(null);
    const { data: sess } = await supabase.auth.getSession();
    const authUser = sess.session?.user;
    if (!authUser) return setStage({ kind: 'login' });

    if (!(await isSystemAdmin(authUser.id))) {
      await supabase.auth.signOut();
      return setStage({ kind: 'denied' });
    }

    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== 'aal2') {
      const { data: factors, error: fErr } = await supabase.auth.mfa.listFactors();
      if (fErr) {
        setError('Não foi possível verificar o autenticador. Tente de novo.');
        return setStage({ kind: 'login' });
      }
      const verified = (factors?.totp || []).find((f) => f.status === 'verified');
      if (verified) return setStage({ kind: 'verify', factorId: verified.id });

      // Primeiro acesso: remove cadastros incompletos e cria um novo.
      for (const f of factors?.all || []) {
        if (f.factor_type === 'totp' && f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: enr, error: eErr } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'NOX4 Admin' });
      if (eErr || !enr) {
        setError('Não foi possível iniciar o cadastro do autenticador. Confirme se o MFA (TOTP) está ativo no Supabase.');
        return setStage({ kind: 'login' });
      }
      return setStage({ kind: 'enroll', factorId: enr.id, qr: enr.totp.qr_code, secret: enr.totp.secret });
    }

    const meta = (authUser.user_metadata || {}) as Record<string, any>;
    setStage({
      kind: 'ready',
      user: {
        id: authUser.id,
        name: String(meta.full_name || meta.name || authUser.email || ''),
        email: authUser.email || '',
        role: 'owner' as any,
        created_at: authUser.created_at,
      },
    });
  }, []);

  useEffect(() => {
    resolve();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') setStage({ kind: 'login' });
    });
    return () => sub.subscription.unsubscribe();
  }, [resolve]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setPassword('');
    setBusy(false);
    if (err) return setError('E-mail ou senha incorretos.');
    setStage({ kind: 'loading' });
    resolve();
  };

  const confirmCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stage.kind !== 'enroll' && stage.kind !== 'verify') return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: stage.factorId, code: code.replace(/\D/g, '') });
    setBusy(false);
    setCode('');
    if (err) return setError('Código inválido ou expirado. Use o código que aparece agora no autenticador.');
    setStage({ kind: 'loading' });
    resolve();
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setStage({ kind: 'login' });
  };

  if (stage.kind === 'loading') {
    return (
      <Shell>
        <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
      </Shell>
    );
  }

  if (stage.kind === 'denied') {
    return (
      <Shell>
        <div className={card}>
          <p className="text-sm text-slate-200">Este acesso é só para o administrador do sistema.</p>
          <a href={APP_URL} className="mt-4 block text-center text-sm text-blue-400 hover:underline">
            Ir para o NOX4
          </a>
          <button className={`${button} mt-3`} onClick={() => setStage({ kind: 'login' })}>
            Entrar com outra conta
          </button>
        </div>
      </Shell>
    );
  }

  if (stage.kind === 'login') {
    return (
      <Shell>
        <form className={card} onSubmit={login}>
          <label className="block text-xs text-slate-400 mb-1">E-mail</label>
          <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label className="block text-xs text-slate-400 mt-3 mb-1">Senha</label>
          <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
          <button className={`${button} mt-4`} disabled={busy}>
            {busy ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </Shell>
    );
  }

  if (stage.kind === 'enroll' || stage.kind === 'verify') {
    return (
      <Shell>
        <form className={card} onSubmit={confirmCode}>
          <div className="flex items-center gap-2 text-white font-semibold">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            {stage.kind === 'enroll' ? 'Cadastre o autenticador' : 'Código do autenticador'}
          </div>
          {stage.kind === 'enroll' ? (
            <>
              <p className="mt-2 text-xs text-slate-400">
                No Google Authenticator (ou Microsoft Authenticator), toque em “+” e leia o QR code. Depois digite o código de 6 dígitos.
              </p>
              <div className="mt-4 flex justify-center rounded-lg bg-white p-3">
                <img src={stage.qr} alt="QR code do autenticador" className="w-44 h-44" />
              </div>
              <p className="mt-3 text-[11px] text-slate-500 break-all">
                Sem câmera? Chave: <span className="font-mono text-slate-300">{stage.secret}</span>
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-slate-400">Abra o autenticador e digite o código de 6 dígitos do “NOX4 Admin”.</p>
          )}
          <input
            className={`${input} mt-4 text-center tracking-[0.4em] font-mono text-lg`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
            required
          />
          {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
          <button className={`${button} mt-4`} disabled={busy || code.replace(/\D/g, '').length !== 6}>
            {busy ? 'Conferindo…' : 'Confirmar'}
          </button>
          <button type="button" className="mt-3 w-full text-xs text-slate-400 hover:text-slate-200" onClick={logout}>
            Sair
          </button>
        </form>
      </Shell>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 font-sans">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <img src="/favicon.png" alt="" className="w-7 h-7" />
          <span className="text-sm font-semibold text-white">NOX4 · Administração</span>
        </div>
        <div className="flex items-center gap-3">
          <a href={APP_URL} target="_blank" rel="noreferrer" className="text-xs text-slate-400 hover:text-slate-200">
            Abrir o app
          </a>
          <button onClick={logout} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200">
            <LogOut className="w-3.5 h-3.5" /> Sair
          </button>
        </div>
      </header>
      <main className="p-4 lg:p-6">
        <SystemAdminPanel
          currentUser={stage.user}
          allCompanies={[]}
          selectedCompanyId=""
          onOpenAppForCompany={() => window.open(APP_URL, '_blank', 'noopener')}
        />
      </main>
    </div>
  );
}
