import React, { useEffect, useState } from 'react';
import { Edit2, Loader2, Plus, Sparkles, Trash2, Check, X, ShieldAlert } from 'lucide-react';
import {
  Category,
  ClassificationRule,
  CostCenter,
  StandardPaymentMethod,
} from '../../types';
import {
  deleteClassificationRule,
  loadClassificationRules,
  updateClassificationRule,
  upsertClassificationRule,
} from '../../lib/assistantClient';
import { getPaymentMethodLabel, PAYMENT_METHOD_OPTIONS } from '../../lib/assistantUtils';

interface AssistantRulesTabProps {
  companyId: string;
  userId: string;
  currentUserRole: string;
  categories: Category[];
  costCenters: CostCenter[];
}

export const AssistantRulesTab: React.FC<AssistantRulesTabProps> = ({
  companyId,
  userId,
  currentUserRole,
  categories,
  costCenters,
}) => {
  const isViewer = currentUserRole === 'viewer';
  const [rules, setRules] = useState<ClassificationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ClassificationRule | null>(null);

  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({
    padrao: '',
    tipo: 'expense' as 'expense' | 'revenue',
    category_id: '',
    cost_center_id: '',
    cost_nature: 'VARIABLE',
    payment_method: 'unspecified' as StandardPaymentMethod,
  });

  const expenseCategories = categories.filter((c) => c.group !== 'revenue' && c.type !== 'REVENUE');
  const revenueCategories = categories.filter((c) => c.group === 'revenue' || c.type === 'REVENUE');

  useEffect(() => {
    let mounted = true;
    if (!companyId) return;
    setLoading(true);
    loadClassificationRules(companyId)
      .then((list) => {
        if (mounted) {
          setRules(list);
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [companyId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isViewer) return;
    setError(null);
    if (!newForm.padrao.trim() || !newForm.category_id) {
      setError('Informe o padrão (fornecedor/descrição) e a categoria DRE.');
      return;
    }
    try {
      const saved = await upsertClassificationRule({
        companyId,
        userId,
        padrao: newForm.padrao,
        tipo: newForm.tipo,
        categoryId: newForm.category_id,
        costCenterId: newForm.cost_center_id || null,
        costNature: newForm.tipo === 'expense' ? newForm.cost_nature : null,
        paymentMethod: newForm.payment_method || null,
      });
      if (saved) {
        setRules((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
      }
      setShowNew(false);
      setNewForm({
        padrao: '',
        tipo: 'expense',
        category_id: '',
        cost_center_id: '',
        cost_nature: 'VARIABLE',
        payment_method: 'unspecified',
      });
    } catch (err: any) {
      setError(err?.message || 'Erro ao criar regra.');
    }
  };

  const handleSaveEdit = async () => {
    if (!editForm || isViewer) return;
    setError(null);
    try {
      const updated = await updateClassificationRule(editForm);
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setEditingId(null);
      setEditForm(null);
    } catch (err: any) {
      setError(err?.message || 'Erro ao atualizar regra.');
    }
  };

  const handleDelete = async (ruleId: string) => {
    if (isViewer) return;
    setError(null);
    try {
      await deleteClassificationRule(ruleId, companyId);
      setRules((prev) => prev.filter((r) => r.id !== ruleId));
    } catch (err: any) {
      setError(err?.message || 'Erro ao excluir regra.');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-sm text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-800 font-heading flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <span>Regras Aprendidas do Assistente de Lançamentos</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Sempre que um fornecedor, cliente ou descrição contiver o padrão abaixo, o assistente aplicará automaticamente a categoria e centro configurados antes de consultar a IA.
          </p>
        </div>

        {!isViewer && (
          <button
            type="button"
            onClick={() => {
              setNewForm((prev) => ({
                ...prev,
                category_id: prev.category_id || expenseCategories[0]?.id || '',
              }));
              setShowNew((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold font-heading cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Regra</span>
          </button>
        )}
      </div>

      {isViewer && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Perfil Visualizador: somente leitura das regras da empresa.</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl font-medium">
          {error}
        </div>
      )}

      {showNew && !isViewer && (
        <form
          onSubmit={handleCreate}
          className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Padrão (Texto/Fornecedor) *</label>
              <input
                type="text"
                required
                placeholder="Ex: Meta Ads, AWS, Vivo"
                value={newForm.padrao}
                onChange={(e) => setNewForm({ ...newForm, padrao: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Tipo</label>
              <select
                value={newForm.tipo}
                onChange={(e) => {
                  const t = e.target.value as 'expense' | 'revenue';
                  const list = t === 'expense' ? expenseCategories : revenueCategories;
                  setNewForm({ ...newForm, tipo: t, category_id: list[0]?.id || '' });
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none cursor-pointer"
              >
                <option value="expense">Despesa</option>
                <option value="revenue">Receita</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Categoria DRE *</label>
              <select
                required
                value={newForm.category_id}
                onChange={(e) => setNewForm({ ...newForm, category_id: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none cursor-pointer"
              >
                <option value="">Selecione...</option>
                {(newForm.tipo === 'expense' ? expenseCategories : revenueCategories).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Centro de Resultado</label>
              <select
                value={newForm.cost_center_id}
                onChange={(e) => setNewForm({ ...newForm, cost_center_id: e.target.value })}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg outline-none cursor-pointer"
              >
                <option value="">Geral</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-3 py-1.5 rounded-lg bg-slate-200 text-slate-700 font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-bold cursor-pointer"
            >
              Salvar Regra
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Carregando regras de classificação...</span>
        </div>
      ) : rules.length === 0 ? (
        <div className="py-10 text-center bg-slate-50 border border-slate-200 rounded-xl text-slate-500 space-y-1">
          <p className="font-semibold text-slate-700">Nenhuma regra automática cadastrada ainda.</p>
          <p className="text-[11px]">
            Ao corrigir uma categoria sugerida pelo Assistente de Lançamentos, ele perguntará se deseja salvar uma regra.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                <th className="py-2.5 px-3">Padrão</th>
                <th className="py-2.5 px-3">Tipo</th>
                <th className="py-2.5 px-3">Categoria DRE</th>
                <th className="py-2.5 px-3">Centro</th>
                <th className="py-2.5 px-3">Pagamento</th>
                {!isViewer && <th className="py-2.5 px-3 text-center">Ações</th>}
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => {
                const isEditing = editingId === rule.id && editForm;
                const catList = rule.tipo === 'expense' ? expenseCategories : revenueCategories;
                const cat = categories.find((c) => c.id === rule.category_id);
                const cc = costCenters.find((c) => c.id === rule.cost_center_id);

                return (
                  <tr key={rule.id} className="border-b border-slate-100 hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-semibold text-slate-800">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.padrao}
                          onChange={(e) => setEditForm({ ...editForm, padrao: e.target.value })}
                          className="px-2 py-1 border border-slate-200 rounded bg-white w-full"
                        />
                      ) : (
                        rule.padrao
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          rule.tipo === 'expense'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {rule.tipo === 'expense' ? 'Despesa' : 'Receita'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {isEditing ? (
                        <select
                          value={editForm.category_id}
                          onChange={(e) =>
                            setEditForm({ ...editForm, category_id: e.target.value })
                          }
                          className="px-2 py-1 border border-slate-200 rounded bg-white"
                        >
                          {catList.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        cat?.name || 'Categoria removida'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {isEditing ? (
                        <select
                          value={editForm.cost_center_id || ''}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              cost_center_id: e.target.value || null,
                            })
                          }
                          className="px-2 py-1 border border-slate-200 rounded bg-white"
                        >
                          <option value="">Geral</option>
                          {costCenters.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        cc?.name || 'Geral'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {isEditing ? (
                        <select
                          value={editForm.payment_method || 'unspecified'}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              payment_method: e.target.value as StandardPaymentMethod,
                            })
                          }
                          className="px-2 py-1 border border-slate-200 rounded bg-white"
                        >
                          {PAYMENT_METHOD_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        getPaymentMethodLabel(rule.payment_method)
                      )}
                    </td>
                    {!isViewer && (
                      <td className="py-2.5 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={handleSaveEdit}
                                className="p-1.5 rounded bg-emerald-600 text-white cursor-pointer"
                                title="Salvar"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditForm(null);
                                }}
                                className="p-1.5 rounded bg-slate-200 text-slate-700 cursor-pointer"
                                title="Cancelar"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(rule.id);
                                  setEditForm({ ...rule });
                                }}
                                className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                title="Editar Regra"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(rule.id)}
                                className="p-1.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                                title="Excluir Regra"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
