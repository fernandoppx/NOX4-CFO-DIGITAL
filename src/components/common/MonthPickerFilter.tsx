import React from 'react';
import { ChevronLeft, ChevronRight, Calendar, Sparkles } from 'lucide-react';
import { formatMonthYear, getPreviousMonth, getNextMonth, getCurrentYearMonth, formatShortMonth } from '../../lib/utils';

interface MonthPickerFilterProps {
  selectedMonth: string; // 'YYYY-MM' or 'ALL'
  onSelectMonth: (month: string) => void;
  allowAllMonths?: boolean;
  labelAllMonths?: string;
  size?: 'sm' | 'md';
  variant?: 'badge' | 'card' | 'minimal';
  className?: string;
}

const MONTH_NAMES = [
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

const buildYears = () => {
  const y = parseInt(getCurrentYearMonth().slice(0, 4), 10);
  return [y - 3, y - 2, y - 1, y, y + 1, y + 2].map(String);
};

export const MonthPickerFilter: React.FC<MonthPickerFilterProps> = ({
  selectedMonth,
  onSelectMonth,
  allowAllMonths = false,
  labelAllMonths = 'Ano Todo (Todos os Meses)',
  size = 'md',
  variant = 'badge',
  className = '',
}) => {
  const isAll = selectedMonth === 'ALL';
  const todayMonth = getCurrentYearMonth();

  // Parse current year and month
  let currentYear = todayMonth.slice(0, 4);
  let currentMonth = todayMonth.slice(5, 7);

  if (!isAll && selectedMonth && selectedMonth.includes('-')) {
    const parts = selectedMonth.split('-');
    currentYear = parts[0] || currentYear;
    currentMonth = parts[1] || currentMonth;
  }

  // Ensure year is in available list or prepend/append
  const AVAILABLE_YEARS = buildYears();
  const years = AVAILABLE_YEARS.includes(currentYear)
    ? AVAILABLE_YEARS
    : [...AVAILABLE_YEARS, currentYear].sort();

  const handleYearChange = (newYear: string) => {
    if (isAll) {
      onSelectMonth('ALL');
    } else {
      onSelectMonth(`${newYear}-${currentMonth}`);
    }
  };

  const handleMonthChange = (newMonthValue: string) => {
    if (newMonthValue === 'ALL') {
      onSelectMonth('ALL');
    } else {
      onSelectMonth(`${currentYear}-${newMonthValue}`);
    }
  };

  const handlePrev = () => {
    if (isAll) {
      onSelectMonth(todayMonth);
    } else {
      onSelectMonth(getPreviousMonth(selectedMonth));
    }
  };

  const handleNext = () => {
    if (isAll) {
      onSelectMonth(todayMonth);
    } else {
      onSelectMonth(getNextMonth(selectedMonth));
    }
  };

  const handleCurrentMonth = () => {
    onSelectMonth(todayMonth);
  };

  // Um controle só (Hick): anterior, mês, ano, próximo. "Hoje" aparece quando faz sentido.
  const h = size === 'sm' ? 'h-8' : 'h-8';
  const sel = 'appearance-none bg-transparent outline-none cursor-pointer text-[13px] font-medium text-slate-800 hover:text-slate-950 px-1';
  return (
    <div className={`inline-flex items-center gap-1 ${className}`}>
      <div className={`inline-flex items-center ${h} bg-white border border-slate-200 rounded-md`}>
        <button
          type="button"
          onClick={handlePrev}
          aria-label="Mês anterior"
          className={`${h} w-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-800 rounded-l-md`}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <select aria-label="Mês" value={isAll ? 'ALL' : currentMonth} onChange={(e) => handleMonthChange(e.target.value)} className={sel}>
          {allowAllMonths && <option value="ALL">{labelAllMonths}</option>}
          {MONTH_NAMES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        {!isAll && (
          <select aria-label="Ano" value={currentYear} onChange={(e) => handleYearChange(e.target.value)} className={`${sel} text-slate-500`}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={handleNext}
          aria-label="Próximo mês"
          className={`${h} w-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-800 rounded-r-md`}
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      {!isAll && selectedMonth !== todayMonth && (
        <button type="button" onClick={handleCurrentMonth} className={`${h} px-2 text-[13px] text-slate-500 hover:text-slate-900`}>
          Hoje
        </button>
      )}
    </div>
  );
};
