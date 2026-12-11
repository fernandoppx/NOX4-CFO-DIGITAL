import React from 'react';

const TONES = {
  done: { dot: 'bg-emerald-500', text: 'text-slate-600' },
  pending: { dot: 'bg-amber-400', text: 'text-slate-600' },
  // Só o atraso chama atenção (von Restorff): é a única situação que pede ação.
  overdue: { dot: 'bg-rose-500', text: 'text-rose-600 font-medium' },
  muted: { dot: 'bg-slate-300', text: 'text-slate-400' },
} as const;

export const StatusPill: React.FC<{ tone: keyof typeof TONES; label: string }> = ({ tone, label }) => (
  <span className={`inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap ${TONES[tone].text}`}>
    <span className={`w-1.5 h-1.5 rounded-full ${TONES[tone].dot}`} aria-hidden="true" />
    {label}
  </span>
);
