import React, { useState, useRef, useEffect } from 'react';
import { getRoleLabel as getSharedRoleLabel } from '../../lib/utils';
import {
  Building2,
  Plus,
  LogOut,
  Settings as SettingsIcon,
  ChevronDown,
  Shield,
  Camera,
  Menu,
} from 'lucide-react';
import { Company, User } from '../../types';
import { MonthPickerFilter } from '../common/MonthPickerFilter';
import { ProfilePhotoModal } from '../modals/ProfilePhotoModal';

interface HeaderProps {
  companies: Company[];
  currentCompanyId: string;
  onSelectCompany: (companyId: string) => void;
  selectedMonth: string; // YYYY-MM
  onSelectMonth: (month: string) => void;
  onOpenNewTransactionModal: () => void;
  activeTabTitle: string;
  currentUser?: User;
  onLogout?: () => void;
  onNavigateSettings?: () => void;
  onUpdateUser?: (updatedUser: User) => void;
  onOpenCreateCompany?: () => void;
  /** Abre o menu lateral no celular */
  onOpenMobileNav?: () => void;
  /** Mostra o filtro global de período (desligado nas telas que têm filtro próprio ou não dependem de período) */
  showPeriodFilter?: boolean;
  /** Papel efetivo na empresa ativa (mesmo usado na barra lateral) */
  currentUserRole?: string;
  isSystemAdmin?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentUserRole,
  showPeriodFilter = true,
  isSystemAdmin = false,
  companies,
  currentCompanyId,
  onSelectCompany,
  selectedMonth,
  onSelectMonth,
  onOpenNewTransactionModal,
  activeTabTitle,
  currentUser,
  onLogout,
  onNavigateSettings,
  onUpdateUser,
  onOpenCreateCompany,
  onOpenMobileNav,
}) => {
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const [isPhotoModalOpen, setIsPhotoModalOpen] = useState<boolean>(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getInitials = (name?: string) => {
    if (!name) return 'U';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  };

  const roleLabel = getSharedRoleLabel(currentUserRole || currentUser?.role, isSystemAdmin);

  return (
    <header className="h-14 bg-[var(--nox-canvas)]/85 backdrop-blur-md border-b border-slate-200/80 px-3 sm:px-6 flex items-center justify-between gap-2 z-10 sticky top-0">
      <div className="flex items-center gap-2 min-w-0">
        {onOpenMobileNav && (
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Abrir menu"
            className="lg:hidden p-2 -ml-1 rounded-md text-slate-600 hover:bg-slate-200/60 shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        <h1 className="text-[15px] font-semibold text-slate-900 truncate" title={activeTabTitle}>
          {activeTabTitle}
        </h1>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showPeriodFilter && <MonthPickerFilter selectedMonth={selectedMonth} onSelectMonth={onSelectMonth} />}

        <button
          id="header-btn-new-entry"
          onClick={onOpenNewTransactionModal}
          className="flex items-center gap-1.5 h-8 px-3 rounded-md text-[13px] font-medium bg-slate-900 hover:bg-slate-800 text-white shrink-0"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2.25} />
          <span className="hidden sm:inline">Novo lançamento</span>
          <span className="sm:hidden">Novo</span>
        </button>

        {currentUser && (
          <div className="relative" ref={menuRef}>
            <button
              id="header-btn-user-profile"
              type="button"
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
              aria-label="Conta"
              aria-expanded={isUserMenuOpen}
              className="flex items-center p-0.5 rounded-full hover:ring-2 hover:ring-slate-200"
            >
              {currentUser.avatar ? (
                <img src={currentUser.avatar} alt="" className="w-7 h-7 rounded-full object-cover" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-slate-300 text-slate-700 font-semibold text-[11px] flex items-center justify-center">
                  {getInitials(currentUser.name)}
                </div>
              )}
            </button>

            {isUserMenuOpen && (
              <div className="nox-pop absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50">
                <div className="px-3 py-2">
                  <p className="text-[13px] font-medium text-slate-900 truncate">{currentUser.name}</p>
                  <p className="text-xs text-slate-500 truncate">{currentUser.email}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{roleLabel}</p>
                </div>
                <div className="my-1 border-t border-slate-100" />
                {onUpdateUser && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setIsPhotoModalOpen(true);
                    }}
                    className="w-full h-8 px-3 text-left text-[13px] text-slate-700 hover:bg-slate-100 flex items-center gap-2.5"
                  >
                    <Camera className="w-4 h-4 text-slate-400" strokeWidth={1.75} />
                    Editar perfil
                  </button>
                )}
                {onNavigateSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onNavigateSettings();
                    }}
                    className="w-full h-8 px-3 text-left text-[13px] text-slate-700 hover:bg-slate-100 flex items-center gap-2.5"
                  >
                    <SettingsIcon className="w-4 h-4 text-slate-400" strokeWidth={1.75} />
                    Configurações
                  </button>
                )}
                {onLogout && (
                  <>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        onLogout();
                      }}
                      className="w-full h-8 px-3 text-left text-[13px] text-slate-700 hover:bg-slate-100 flex items-center gap-2.5"
                    >
                      <LogOut className="w-4 h-4 text-slate-400" strokeWidth={1.75} />
                      Sair
                    </button>
                  </>
                )}
              </div>
            )}

            {isPhotoModalOpen && onUpdateUser && (
              <ProfilePhotoModal
                isOpen={isPhotoModalOpen}
                onClose={() => setIsPhotoModalOpen(false)}
                currentUser={currentUser}
                onSaveProfile={(updatedUser) => onUpdateUser(updatedUser)}
              />
            )}
          </div>
        )}
      </div>
    </header>
  );
};
