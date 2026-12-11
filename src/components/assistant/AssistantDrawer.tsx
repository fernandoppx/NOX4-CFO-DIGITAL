import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import {
  BankAccount,
  Client,
  CostCenter,
  Expense,
  ExpenseCategory,
  Product,
  Revenue,
  RevenueCategory,
  User,
} from '../../types';
import { AssistantWorkspace } from './AssistantWorkspace';

interface AssistantDrawerProps {
  companyId: string;
  companyName: string;
  currentUser: User;
  currentUserRole: string;
  expenseCategories: ExpenseCategory[];
  revenueCategories: RevenueCategory[];
  costCenters: CostCenter[];
  clients: Client[];
  products: Product[];
  bankAccounts: BankAccount[];
  existingExpenses: Expense[];
  existingRevenues: Revenue[];
  hideFab?: boolean;
  onPersistExpense: (exp: Omit<Expense, 'id' | 'created_at'>) => Promise<Expense | null>;
  onPersistRevenue: (rev: Omit<Revenue, 'id' | 'created_at'>) => Promise<Revenue | null>;
  onUndoTransaction: (id: string, kind: 'expense' | 'revenue') => Promise<boolean>;
  onBankAccountCreated: (account: BankAccount) => void;
  onStatementBatchCommitted: (result: {
    insertedExpenses: Expense[];
    insertedRevenues: Revenue[];
    settledExpenseIds: string[];
    settledRevenueIds: string[];
    bankAccountId: string;
    totalOutflows: number;
    totalInflows: number;
  }) => void;
  onNavigateTab?: (
    tab: 'expenses' | 'revenues' | 'settings',
    options?: { competenceDate?: string; settingsSubTab?: 'assistant_rules' | 'categories' }
  ) => void;
  onPreviewAttachment?: (storagePath: string, title?: string) => void;
}

export const AssistantDrawer: React.FC<AssistantDrawerProps> = ({
  hideFab = false,
  ...workspaceProps
}) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      {!hideFab && !isOpen && (
        <button
          id="floating-assistant-trigger"
          type="button"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 h-10 pl-3.5 pr-4 rounded-full bg-white border border-slate-200 text-slate-800 text-[13px] font-medium shadow-lg hover:border-slate-300 cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-blue-600" />
          <span>Lançar pelo chat</span>
        </button>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs">
          {/* Backdrop click */}
          <div className="hidden sm:block flex-1" onClick={() => setIsOpen(false)} />

          {/* Drawer panel: full screen on mobile, right-side panel on desktop */}
          <div className="w-full sm:max-w-2xl h-full bg-white shadow-2xl flex flex-col border-l border-slate-200 animate-in slide-in-from-right duration-200">
            <div className="flex items-center justify-between px-4 py-2.5 bg-slate-900 text-white shrink-0">
              <div className="flex items-center gap-2 text-xs font-bold font-heading">
                <Sparkles className="w-4 h-4 text-blue-400" />
                <span>Assistente de Lançamentos Rápido</span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0">
              <AssistantWorkspace
                {...workspaceProps}
                compact={true}
                onNavigateTab={(tab, options) => {
                  setIsOpen(false);
                  workspaceProps.onNavigateTab?.(tab, options);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
