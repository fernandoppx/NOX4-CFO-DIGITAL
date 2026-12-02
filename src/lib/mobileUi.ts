import { useEffect, useState } from 'react';

/** "Bom dia" até 12h, "Boa tarde" até 18h, "Boa noite" depois (relógio do aparelho). */
export function getGreeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

/** Primeiro nome do cadastro ("Gabriel Turíbia" → "Gabriel"). Vazio se não houver nome. */
export function firstName(name?: string | null): string {
  const n = String(name || '').trim();
  if (!n || n.includes('@')) return '';
  return n.split(/\s+/)[0];
}

/** Saudação completa: "Bom dia, Gabriel" ou só "Bom dia". */
export function greetingFor(name?: string | null, now: Date = new Date()): string {
  const first = firstName(name);
  return first ? `${getGreeting(now)}, ${first}` : getGreeting(now);
}

function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // preferência só deste aparelho; sem armazenamento, vale só nesta sessão
  }
}

export type ThemePref = 'claro' | 'escuro' | 'auto';

/** Tema do app no celular: claro, escuro ou automático (segue o aparelho). */
export function useThemePreference(): { pref: ThemePref; setPref: (p: ThemePref) => void; isDark: boolean } {
  const [pref, setPrefState] = useState<ThemePref>(() => {
    const v = readPref('nox4_tema');
    return v === 'claro' || v === 'escuro' || v === 'auto' ? v : 'auto';
  });
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const setPref = (p: ThemePref) => {
    setPrefState(p);
    writePref('nox4_tema', p);
  };

  return { pref, setPref, isDark: pref === 'escuro' || (pref === 'auto' && systemDark) };
}

export type LayoutPref = 'auto' | 'desktop';

/**
 * Decide se mostra a interface de celular. Celular (tela < 768 px) usa a interface
 * de app; o usuário pode preferir a versão completa (computador) pelo menu "Mais".
 */
export function useMobileLayout(): {
  isMobile: boolean;
  isSmallScreen: boolean;
  layoutPref: LayoutPref;
  setLayoutPref: (p: LayoutPref) => void;
} {
  const [width, setWidth] = useState<number>(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const [layoutPref, setLayoutPrefState] = useState<LayoutPref>(() =>
    readPref('nox4_layout') === 'desktop' ? 'desktop' : 'auto'
  );

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const setLayoutPref = (p: LayoutPref) => {
    setLayoutPrefState(p);
    writePref('nox4_layout', p);
  };

  return { isMobile: width < 768 && layoutPref !== 'desktop', isSmallScreen: width < 768, layoutPref, setLayoutPref };
}
