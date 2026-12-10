import React, { useEffect, useState } from 'react';
import {
  Bot,
  Building2,
  CheckCircle2,
  CreditCard,
  Filter,
  Gift,
  HeartPulse,
  LayoutDashboard,
  Layers,
  MessageCircle,
  ScrollText,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Company, User } from '../../types';
import { EditCompanyModal } from '../settings/EditCompanyModal';
import { AiUsageAdminSection } from './AiUsageAdminSection';
import { WhatsAppAdminSection } from './WhatsAppAdminSection';
import { AdminOverview, AdminSectionId } from './AdminOverview';
import { AdminCompanies } from './AdminCompanies';
import { AdminUsers } from './AdminUsers';
import { AdminBilling } from './AdminBilling';
import { AdminPlans } from './AdminPlans';
import { AdminAudit } from './AdminAudit';
import { AdminTestAccessSection } from './AdminTestAccessSection';
import { AdminHealth } from './AdminHealth';
import { AdminFunnel } from './AdminFunnel';

interface SystemAdminPanelProps {
  currentUser: User;
  allCompanies: Company[];
  selectedCompanyId: string;
  onSelectCompany?: (companyId: string) => void;
  onOpenAppForCompany: (companyId: string) => void;
  onAddCompany?: (comp: Omit<Company, 'id' | 'created_at'>) => void;
}

const SECTIONS: Array<{ id: AdminSectionId; label: string; group: string; icon: React.ReactNode; hint: string }> = [
  { id: 'overview', label: 'Visão geral', group: 'Painel', icon: <LayoutDashboard className="w-4 h-4" />, hint: 'Receita, base de clientes, uso e fila de ações.' },
  { id: 'companies', label: 'Empresas', group: 'Clientes', icon: <Building2 className="w-4 h-4" />, hint: 'Todas as empresas, plano, situação, membros e suporte.' },
  { id: 'users', label: 'Usuários', group: 'Clientes', icon: <Users className="w-4 h-4" />, hint: 'Usuários, empresas e papéis, acesso de System Admin.' },
  { id: 'health', label: 'Saúde e custo de IA', group: 'Clientes', icon: <HeartPulse className="w-4 h-4" />, hint: 'Quanto cada cliente paga, custa de IA e se está usando.' },
  { id: 'funnel', label: 'Funil', group: 'Clientes', icon: <Filter className="w-4 h-4" />, hint: 'Quem se cadastrou e não comprou.' },
  { id: 'trial', label: 'Acesso de teste', group: 'Clientes', icon: <Gift className="w-4 h-4" />, hint: 'Liberar uma empresa sem cobrança.' },
  { id: 'billing', label: 'Assinaturas e checkouts', group: 'Receita', icon: <CreditCard className="w-4 h-4" />, hint: 'Assinaturas do Asaas, atrasos, faturas e checkouts.' },
  { id: 'plans', label: 'Planos', group: 'Receita', icon: <Layers className="w-4 h-4" />, hint: 'Preços, limites e o que está à venda.' },
  { id: 'ai', label: 'Consumo de IA', group: 'Operação', icon: <Bot className="w-4 h-4" />, hint: 'Leituras, custo e limites por empresa.' },
  { id: 'whatsapp', label: 'WhatsApp', group: 'Operação', icon: <MessageCircle className="w-4 h-4" />, hint: 'Empresas liberadas e números vinculados.' },
  { id: 'audit', label: 'Auditoria', group: 'Operação', icon: <ScrollText className="w-4 h-4" />, hint: 'Registro das ações feitas no painel.' },
];

const HASH_PREFIX = '#admin-';

function sectionFromHash(): AdminSectionId {
  if (typeof window === 'undefined') return 'overview';
  const h = window.location.hash.startsWith(HASH_PREFIX) ? window.location.hash.slice(HASH_PREFIX.length) : '';
  return (SECTIONS.find((s) => s.id === h)?.id as AdminSectionId) || 'overview';
}

/**
 * Painel de administração do NOX4 (somente System Admin).
 * Navegação lateral por áreas; cada área lê os dados por funções admin_* que
 * conferem System Admin no banco.
 */
export const SystemAdminPanel: React.FC<SystemAdminPanelProps> = ({
  currentUser,
  selectedCompanyId,
  onSelectCompany,
  onOpenAppForCompany,
  onAddCompany,
}) => {
  const [section, setSection] = useState<AdminSectionId>(sectionFromHash);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const go = (s: AdminSectionId) => {
    setSection(s);
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${HASH_PREFIX}${s}`);
    } catch {
      // sem histórico: só troca a seção
    }
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onHash = () => setSection(sectionFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const current = SECTIONS.find((s) => s.id === section) || SECTIONS[0];
  const groups = Array.from(new Set(SECTIONS.map((s) => s.group)));

  return (
    <div className="space-y-4">
      {/* Cabeçalho */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-purple-950/40 via-slate-900 to-slate-900 border border-purple-800/40">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white tracking-tight">Administração do NOX4</h2>
              <p className="text-xs text-slate-400">
                {current.label} · {current.hint}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-emerald-400 font-semibold self-start sm:self-auto">
            <CheckCircle2 className="w-4 h-4" />
            System Admin{currentUser?.name ? ` · ${currentUser.name}` : ''}
          </span>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        {/* Navegação: lateral no desktop, rolagem horizontal no celular */}
        <nav aria-label="Áreas do painel de administração" className="lg:w-56 shrink-0">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible bg-slate-900 border border-slate-800 rounded-2xl p-2 lg:sticky lg:top-4">
            {groups.map((g) => (
              <React.Fragment key={g}>
                <p className="hidden lg:block px-2 pt-2 pb-1 text-[10px] uppercase tracking-wider text-slate-500 font-semibold">{g}</p>
                {SECTIONS.filter((s) => s.group === g).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => go(s.id)}
                    aria-current={section === s.id ? 'page' : undefined}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      section === s.id ? 'bg-purple-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {s.icon}
                    {s.label}
                  </button>
                ))}
              </React.Fragment>
            ))}
          </div>
        </nav>

        {/* Conteúdo */}
        <main className="flex-1 min-w-0 space-y-4">
          {section === 'overview' && <AdminOverview onNavigate={go} />}
          {section === 'companies' && (
            <AdminCompanies
              selectedCompanyId={selectedCompanyId}
              onSelectCompany={onSelectCompany}
              onOpenAppForCompany={onOpenAppForCompany}
              onCreateCompany={onAddCompany ? () => setIsCreateModalOpen(true) : undefined}
            />
          )}
          {section === 'users' && <AdminUsers currentUserId={currentUser?.id || ''} />}
          {section === 'health' && <AdminHealth />}
          {section === 'funnel' && <AdminFunnel />}
          {section === 'trial' && <AdminTestAccessSection />}
          {section === 'billing' && <AdminBilling />}
          {section === 'plans' && <AdminPlans />}
          {section === 'ai' && <AiUsageAdminSection />}
          {section === 'whatsapp' && <WhatsAppAdminSection />}
          {section === 'audit' && <AdminAudit />}
        </main>
      </div>

      {/* Criar empresa como System Admin */}
      {onAddCompany && (
        <EditCompanyModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onSave={(data) => {
            onAddCompany({
              name: data.name,
              document: data.cnpj,
              cnpj: data.cnpj,
              segment: data.segment,
              currency: data.currency,
            });
            setIsCreateModalOpen(false);
          }}
        />
      )}
    </div>
  );
};
