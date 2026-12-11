// Busca global (⌘K / Ctrl+K). Leva a qualquer tela, executa as ações mais
// comuns e encontra clientes pelo nome. Teclado primeiro: setas, Enter, Esc.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  keywords?: string;
  run: () => void;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Pontua por início de palavra antes de "contém" (resultado mais provável no topo). */
function score(item: CommandItem, q: string): number {
  if (!q) return 1;
  const label = norm(item.label);
  const hay = `${label} ${norm(item.keywords || '')} ${norm(item.hint || '')}`;
  if (label.startsWith(q)) return 3;
  if (label.split(/\s+/).some((w) => w.startsWith(q))) return 2;
  return hay.includes(q) ? 1 : 0;
}

export const CommandPalette: React.FC<{ open: boolean; onClose: () => void; items: CommandItem[] }> = ({ open, onClose, items }) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    const q = norm(query.trim());
    const ranked = items
      .map((it, i) => ({ it, s: score(it, q), i }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i);
    // Sem busca: mostra telas e ações; clientes só aparecem quando a pessoa digita.
    const list = (q ? ranked : ranked.filter((r) => r.it.group !== 'Clientes')).map((r) => r.it);
    return list.slice(0, 40);
  }, [items, query]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (it?: CommandItem) => {
    if (!it) return;
    onClose();
    it.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(results[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  // Agrupa mantendo a ordem dos resultados.
  const groups: Array<{ name: string; rows: Array<{ it: CommandItem; idx: number }> }> = [];
  results.forEach((it, idx) => {
    let g = groups.find((x) => x.name === it.group);
    if (!g) groups.push((g = { name: it.group, rows: [] }));
    g.rows.push({ it, idx });
  });

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4" role="dialog" aria-modal="true" aria-label="Buscar">
      <div className="absolute inset-0 bg-slate-900/20 backdrop-blur-[2px]" style={{ animation: 'nox-fade 140ms ease-out both' }} onClick={onClose} />
      <div className="nox-pop relative w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden" onKeyDown={onKey}>
        <div className="flex items-center gap-2.5 px-4 h-12 border-b border-slate-100">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar telas, ações ou clientes"
            className="flex-1 bg-transparent outline-none text-[14px] text-slate-900 placeholder:text-slate-400"
            aria-label="Buscar"
          />
          <kbd className="text-[11px] text-slate-400 border border-slate-200 rounded px-1.5 py-0.5">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-2">
          {!results.length && <p className="px-4 py-8 text-center text-[13px] text-slate-500">Nada encontrado para "{query}".</p>}
          {groups.map((g) => (
            <div key={g.name} className="pb-1">
              <p className="px-4 pt-2 pb-1 text-[11px] font-medium text-slate-400">{g.name}</p>
              {g.rows.map(({ it, idx }) => {
                const Icon = it.icon;
                const on = idx === active;
                return (
                  <button
                    key={it.id}
                    data-idx={idx}
                    type="button"
                    onMouseMove={() => setActive(idx)}
                    onClick={() => run(it)}
                    className={`w-full flex items-center gap-3 h-9 px-4 text-left text-[13px] ${on ? 'bg-slate-100 text-slate-900' : 'text-slate-700'}`}
                  >
                    {Icon ? <Icon className={`w-4 h-4 shrink-0 ${on ? 'text-blue-600' : 'text-slate-400'}`} strokeWidth={1.75} /> : <span className="w-4" />}
                    <span className="flex-1 truncate">{it.label}</span>
                    {it.hint && <span className="text-xs text-slate-400 truncate max-w-[40%]">{it.hint}</span>}
                    {on && <CornerDownLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
