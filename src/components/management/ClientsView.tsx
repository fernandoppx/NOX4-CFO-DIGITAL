import React, { useState } from 'react';
import {
  Users,
  Plus,
  Upload,
  Search,
  Building2,
  Phone,
  Mail,
  TrendingUp,
  DollarSign,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
} from 'lucide-react';
import { Client, Revenue } from '../../types';
import { ClientImportModal } from './ClientImportModal';
import type { ImportClient } from '../../lib/clientImport';
import { formatCurrency, formatPercent, getTodayISO } from '../../lib/utils';
import { normalizeTransactionStatus } from '../../lib/financialEngine';
import {
  formatFinancialErrorMessage,
  formatNullableText,
} from '../../lib/financialErrorMessages';

const maskCpfCnpj = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 14);

  if (digits.length <= 11) {
    return digits
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4');
  }

  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})(\d)/, '$1.$2.$3/$4-$5');
};

const maskPhone = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 11);

  if (digits.length <= 2) {
    return digits.length > 0 ? `(${digits}` : '';
  }

  if (digits.length <= 6) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }

  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }

  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
};

interface ClientsViewProps {
  clients: Client[];
  revenues: Revenue[];
  onAddClient: (client: Omit<Client, 'id' | 'created_at'>) => void;
  onUpdateClient: (client: Client) => void;
  onDeleteClient: (id: string) => void;
  onImportClients?: (clients: ImportClient[]) => Promise<number>;
}

const STATUS_VIEW: Record<string, { label: string; dot: string }> = {
  active: { label: 'Ativo', dot: 'bg-emerald-500' },
  prospect: { label: 'Prospect', dot: 'bg-blue-400' },
  churned: { label: 'Cancelado', dot: 'bg-slate-300' },
  inactive: { label: 'Inativo', dot: 'bg-slate-300' },
};

export const ClientsView: React.FC<ClientsViewProps> = ({
  clients,
  revenues,
  onAddClient,
  onUpdateClient,
  onDeleteClient,
  onImportClients,
}) => {
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'prospect' | 'churned'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [clientToDelete, setClientToDelete] = useState<Client | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    document: '',
    email: '',
    phone: '',
    contract_start_date: '2026-01-01',
    contract_value: 0,
    mrr: 0,
    status: 'active' as 'active' | 'churned' | 'prospect',
  });

  const handleOpenModal = (client?: Client) => {
    setModalError(null);
    if (client) {
      setEditingClient(client);
      setFormData({
        name: client.name,
        document: client.document ? maskCpfCnpj(client.document) : '',
        email: client.email || '',
        phone: client.phone ? maskPhone(client.phone) : '',
        contract_start_date: client.contract_start_date || '2026-01-01',
        contract_value: client.contract_value || 0,
        mrr: client.mrr || 0,
        status: client.status,
      });
    } else {
      setEditingClient(null);
      setFormData({
        name: '',
        document: '',
        email: '',
        phone: '',
        contract_start_date: getTodayISO(),
        contract_value: 0,
        mrr: 0,
        status: 'active',
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      setModalError('Por favor, informe o nome da empresa ou cliente.');
      return;
    }

    if (formData.mrr < 0) {
      setModalError('O valor da mensalidade (MRR) não pode ser negativo.');
      return;
    }

    try {
      if (editingClient) {
        onUpdateClient({
          ...editingClient,
          name: trimmedName,
          document: formData.document.trim(),
          email: formData.email.trim(),
          phone: formData.phone.trim(),
          contract_start_date: formData.contract_start_date,
          contract_value: formData.contract_value,
          mrr: formData.mrr,
          status: formData.status,
        });
      } else {
        onAddClient({
          name: trimmedName,
          document: formData.document.trim(),
          email: formData.email.trim(),
          phone: formData.phone.trim(),
          contract_start_date: formData.contract_start_date,
          contract_value: formData.contract_value,
          mrr: formData.mrr,
          status: formData.status,
          company_id: 'comp_nox4',
        });
      }
      setIsModalOpen(false);
    } catch (err) {
      setModalError(
        formatFinancialErrorMessage(
          err,
          editingClient ? 'update' : 'create',
          'client'
        )
      );
    }
  };

  const handleConfirmDelete = () => {
    if (!clientToDelete) return;
    setFeedbackError(null);

    const linkedRevenues = revenues.filter((r) => r.client_id === clientToDelete.id);
    if (linkedRevenues.length > 0) {
      setFeedbackError(
        `Não é possível excluir o cliente "${clientToDelete.name}" porque existem ${linkedRevenues.length} faturamento(s) / contas a receber vinculadas a ele. Reatribua ou cancele esses lançamentos antes de excluir.`
      );
      setClientToDelete(null);
      return;
    }

    try {
      onDeleteClient(clientToDelete.id);
      setClientToDelete(null);
    } catch (err) {
      setFeedbackError(
        formatFinancialErrorMessage(err, 'delete', 'client')
      );
      setClientToDelete(null);
    }
  };

  const q = searchTerm.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const filteredClients = clients
    .filter((c) => statusFilter === 'all' || String(c.status).toLowerCase() === statusFilter)
    .filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (qDigits.length >= 3 && (c.document || '').replace(/\D/g, '').includes(qDigits))
    )
    .sort((x, y) => x.name.localeCompare(y.name, 'pt-BR'));

  const isActive = (c: Client) => String(c.status).toLowerCase() === 'active';
  const totalMRR = clients
    .filter(isActive)
    .reduce((sum, c) => sum + (c.mrr || 0), 0);
  const activeCount = clients.filter(isActive).length;

  return (
    <div className="space-y-6 pb-12">
      {/* Feedback Error Banner */}
      {feedbackError && (
        <div className="flex items-start gap-2.5 p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs shadow-xs animate-in fade-in duration-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <div className="flex-1 font-medium">{feedbackError}</div>
          <button
            onClick={() => setFeedbackError(null)}
            className="text-rose-500 hover:text-rose-700 text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}
      {/* Barra de ferramentas: busca à esquerda, ações à direita (uma primária) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar por nome, e-mail ou documento"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full h-9 pl-9 pr-3 bg-white border border-slate-200 rounded-md text-[13px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400"
          />
        </div>
        <div className="inline-flex h-9 p-0.5 bg-slate-200/60 rounded-md text-[13px]" role="tablist" aria-label="Situação">
          {(
            [
              ['all', 'Todos'],
              ['active', 'Ativos'],
              ['prospect', 'Prospects'],
              ['churned', 'Cancelados'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={statusFilter === k}
              onClick={() => setStatusFilter(k)}
              className={`px-3 rounded ${statusFilter === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          {onImportClients && (
            <button
              onClick={() => setIsImportOpen(true)}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white text-[13px] text-slate-700 hover:border-slate-300"
            >
              <Upload className="w-4 h-4 text-slate-400" strokeWidth={1.75} />
              Importar
            </button>
          )}
          <button
            onClick={() => handleOpenModal()}
            className="h-9 px-3 inline-flex items-center gap-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-medium"
          >
            <Plus className="w-4 h-4" strokeWidth={2.25} />
            Novo cliente
          </button>
        </div>
      </div>

      {/* Resumo da carteira em uma linha (sem três cartões competindo) */}
      <p className="text-[13px] text-slate-500">
        <span className="text-slate-900 font-medium tabular">{activeCount}</span> ativos de {clients.length}
        <span className="mx-2 text-slate-300">·</span>
        Mensalidades <span className="text-slate-900 font-medium tabular">{formatCurrency(totalMRR)}</span>
        <span className="mx-2 text-slate-300">·</span>
        Ticket médio <span className="text-slate-900 font-medium tabular">{formatCurrency(activeCount ? totalMRR / activeCount : 0)}</span>
      </p>

      {clients.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center">
          <Users className="w-6 h-6 text-slate-300 mx-auto" strokeWidth={1.5} />
          <h3 className="mt-3 text-[15px] font-semibold text-slate-900">Nenhum cliente ainda</h3>
          <p className="text-[13px] text-slate-500 mt-1 max-w-sm mx-auto">
            Cadastre um por um ou importe a planilha que você já usa. Os clientes ligam as receitas à carteira.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {onImportClients && (
              <button
                onClick={() => setIsImportOpen(true)}
                className="h-9 px-3 rounded-md border border-slate-200 bg-white text-[13px] text-slate-700 hover:border-slate-300"
              >
                Importar planilha
              </button>
            )}
            <button onClick={() => handleOpenModal()} className="h-9 px-3 rounded-md bg-slate-900 text-white text-[13px] font-medium">
              Cadastrar cliente
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[12px] text-slate-500">
                  <th className="px-5 h-10 font-medium">Cliente</th>
                  <th className="px-3 h-10 font-medium hidden md:table-cell">Contato</th>
                  <th className="px-3 h-10 font-medium">Situação</th>
                  <th className="px-3 h-10 font-medium text-right">Mensalidade</th>
                  <th className="px-3 h-10 font-medium text-right hidden lg:table-cell">Recebido</th>
                  <th className="w-20" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClients.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                      Nenhum cliente encontrado.
                    </td>
                  </tr>
                )}
                {filteredClients.map((client) => {
                  const totalPaidRevenue = revenues
                    .filter((r) => r.client_id === client.id && normalizeTransactionStatus(r.status) === 'received')
                    .reduce((sum, r) => sum + r.net_amount, 0);
                  const st = STATUS_VIEW[String(client.status).toLowerCase()] || STATUS_VIEW.active;
                  return (
                    <tr
                      key={client.id}
                      onClick={() => handleOpenModal(client)}
                      className="group cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{client.name}</p>
                        {client.document && <p className="text-[12px] text-slate-400 tabular">{client.document}</p>}
                      </td>
                      <td className="px-3 py-3 hidden md:table-cell text-slate-600">
                        <p className="truncate max-w-[220px]">{client.email || '—'}</p>
                        {client.phone && <p className="text-[12px] text-slate-400 tabular">{client.phone}</p>}
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex items-center gap-1.5 text-slate-700">
                          <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                          {st.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right tabular text-slate-900">{client.mrr ? formatCurrency(client.mrr) : '—'}</td>
                      <td className="px-3 py-3 text-right tabular text-slate-500 hidden lg:table-cell">
                        {totalPaidRevenue ? formatCurrency(totalPaidRevenue) : '—'}
                      </td>
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            onClick={() => handleOpenModal(client)}
                            title="Editar"
                            aria-label={`Editar ${client.name}`}
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-200/60"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setClientToDelete(client)}
                            title="Excluir"
                            aria-label={`Excluir ${client.name}`}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isImportOpen && onImportClients && (
        <ClientImportModal existing={clients} onClose={() => setIsImportOpen(false)} onImport={onImportClients} />
      )}

      {/* Modal Add/Edit Client */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-800 font-heading">
              {editingClient ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
            </h3>

            {/* Modal Error */}
            {modalError && (
              <div className="flex items-start gap-2.5 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs shadow-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="flex-1 font-medium">{modalError}</div>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Nome da Empresa / Cliente *</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                  placeholder="Ex: Matrix Fitness Unidade Jardins"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">CNPJ / CPF</label>
                  <input
                    type="text"
                    value={formData.document}
                    onChange={(e) => setFormData({ ...formData, document: maskCpfCnpj(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                    placeholder="000.000.000-00 ou 00.000.000/0001-00"
                    maxLength={18}
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none cursor-pointer"
                  >
                    <option value="active">Ativo</option>
                    <option value="churned">Cancelado</option>
                    <option value="prospect">prospect</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">E-mail</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Telefone</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: maskPhone(e.target.value) })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                    placeholder="(00) 00000-0000"
                    maxLength={15}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Valor Mensal (MRR) R$</label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.mrr || ''}
                    placeholder="Ex: 5000"
                    onChange={(e) => setFormData({ ...formData, mrr: parseFloat(e.target.value) || 0, contract_value: parseFloat(e.target.value) || 0 })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Início do Contrato</label>
                  <input
                    type="date"
                    value={formData.contract_start_date}
                    onChange={(e) => setFormData({ ...formData, contract_start_date: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-semibold hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 transition-colors shadow-xs cursor-pointer"
                >
                  Salvar Cliente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Client Confirmation Modal */}
      {clientToDelete && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 border border-rose-100 flex items-center justify-center mx-auto shadow-xs">
              <ShieldAlert className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-800 font-heading">
                Excluir Cliente?
              </h3>
              <p className="text-xs text-slate-500">
                Tem certeza que deseja remover o cliente{' '}
                <strong className="text-slate-800">{clientToDelete.name}</strong>?
              </p>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-100 rounded-xl text-[11px] text-rose-700 leading-relaxed">
              <strong>Atenção:</strong> A remoção deste cliente cancelará o cadastro no CRM de receitas. Verifique se não há notas pendentes.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setClientToDelete(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-semibold text-xs hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Sim, Apagar Cliente</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
