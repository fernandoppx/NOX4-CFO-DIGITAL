// Peças visuais do painel de administração (tema escuro, mesmo padrão das seções já existentes).
import React from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { STATUS_LABEL } from '../../lib/adminService';

export const AdminCard: React.FC<{ id?: string; className?: string; children: React.ReactNode }> = ({ id, className = '', children }) => (
  <div id={id} className={`bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden ${className}`}>{children}</div>
);

export const AdminCardHeader: React.FC<{
  icon?: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ icon, title, subtitle, actions }) => (
  <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div className="flex items-start gap-2 min-w-0">
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-white">{title}</h3>
        {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export const KpiCard: React.FC<{
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: 'default' | 'good' | 'warn' | 'bad';
  onClick?: () => void;
}> = ({ label, value, hint, icon, tone = 'default', onClick }) => {
  const toneCls =
    tone === 'good' ? 'text-emerald-300' : tone === 'warn' ? 'text-amber-300' : tone === 'bad' ? 'text-rose-300' : 'text-white';
  const Tag: any = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left p-4 rounded-xl bg-slate-900 border border-slate-800 ${onClick ? 'hover:border-purple-500/50 cursor-pointer' : ''}`}
    >
      <div className="flex items-center justify-between text-slate-400 text-xs mb-1 gap-2">
        <span>{label}</span>
        {icon}
      </div>
      <p className={`text-2xl font-bold ${toneCls}`}>{value}</p>
      {hint && <p className="text-[11px] text-slate-500 mt-1">{hint}</p>}
    </Tag>
  );
};

export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const s = String(status || '');
  const cls =
    s === 'active' || s === 'provisioned' || s === 'paid'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : s === 'past_due' || s === 'pending' || s === 'customer_created' || s === 'trialing'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : s === 'suspended' || s === 'failed'
          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
          : 'bg-slate-800 text-slate-400 border-slate-700';
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${cls}`}>
      {s ? STATUS_LABEL[s] || s : 'sem assinatura'}
    </span>
  );
};

export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({
  value,
  onChange,
  placeholder = 'Buscar...',
}) => (
  <div className="relative w-full sm:w-56">
    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full pl-8 pr-2 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-purple-500"
    />
  </div>
);

export const SelectFilter: React.FC<{
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  label: string;
}> = ({ value, onChange, options, label }) => (
  <select
    aria-label={label}
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="px-2 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-purple-500"
  >
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
);

export const ToolbarButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  icon?: 'refresh' | 'download';
  spinning?: boolean;
  children: React.ReactNode;
}> = ({ onClick, disabled, icon, spinning, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
  >
    {icon === 'refresh' && <RefreshCw className={`w-3.5 h-3.5 ${spinning ? 'animate-spin' : ''}`} />}
    {icon === 'download' && <Download className="w-3.5 h-3.5" />}
    <span>{children}</span>
  </button>
);

export const Toggle: React.FC<{
  on: boolean;
  onClick: () => void;
  disabled?: boolean;
  onLabel: string;
  offLabel: string;
  ariaLabel: string;
}> = ({ on, onClick, disabled, onLabel, offLabel, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={ariaLabel}
    onClick={onClick}
    disabled={disabled}
    className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-60 whitespace-nowrap ${
      on
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
        : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
    }`}
  >
    {on ? onLabel : offLabel}
  </button>
);

export const ErrorNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="p-4 text-xs text-rose-400" role="alert">
    {text}
  </p>
);

export const EmptyRow: React.FC<{ colSpan: number; text: string }> = ({ colSpan, text }) => (
  <tr>
    <td colSpan={colSpan} className="px-4 py-6 text-center text-xs text-slate-500">
      {text}
    </td>
  </tr>
);

export const Th: React.FC<{ children?: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`${right ? 'text-right' : 'text-left'} px-3 py-2 font-semibold whitespace-nowrap`}>{children}</th>
);

export const TableShell: React.FC<{ head: React.ReactNode; children: React.ReactNode; maxHeight?: string }> = ({
  head,
  children,
  maxHeight = 'max-h-[560px]',
}) => (
  <div className={`overflow-auto ${maxHeight}`}>
    <table className="w-full text-xs">
      <thead className="bg-slate-950/80 text-[10px] uppercase tracking-wider text-slate-500 sticky top-0 z-10">
        <tr>{head}</tr>
      </thead>
      <tbody className="divide-y divide-slate-800 text-slate-300">{children}</tbody>
    </table>
  </div>
);
