/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderPlus,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  createCategoryAsAdmin,
  createSubcategoryAsAdmin,
  renameCategoryAsAdmin,
  renameSubcategoryAsAdmin,
  useCategoriesCatalog,
} from '../../services/categoriesStore';
import { syncCategoriesCatalogToFirestore } from '../../services/firestoreSyncService';

interface AdminCategoriesManagerSectionProps {
  onNotify: (message: string) => void;
}

export function AdminCategoriesManagerSection({
  onNotify,
}: AdminCategoriesManagerSectionProps) {
  const { categories, isLoading, refresh } = useCategoriesCatalog();

  // Create Category state
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);

  // Create Subcategory state
  const [targetParentId, setTargetParentId] = useState<string>(
    () => categories[0]?.id || ''
  );
  const [newSubName, setNewSubName] = useState('');
  const [creatingSub, setCreatingSub] = useState(false);

  // Search & Accordion state
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCatId, setExpandedCatId] = useState<string | null>(null);

  // Inline Edit Category Name
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatValue, setEditingCatValue] = useState('');
  const [savingEditId, setSavingEditId] = useState<string | null>(null);

  // Inline Edit Subcategory Name
  const [editingSubKey, setEditingSubKey] = useState<string | null>(null);
  const [editingSubValue, setEditingSubValue] = useState('');

  // Error / Sync feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncingBase, setSyncingBase] = useState(false);

  const totalSubcategories = useMemo(
    () => categories.reduce((acc, c) => acc + c.subcategories.length, 0),
    [categories]
  );

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter(
      (cat) =>
        cat.name.toLowerCase().includes(q) ||
        cat.shortDescription.toLowerCase().includes(q) ||
        cat.subcategories.some((s) => s.name.toLowerCase().includes(q))
    );
  }, [categories, searchQuery]);

  const effectiveParentId =
    categories.some((c) => c.id === targetParentId)
      ? targetParentId
      : categories[0]?.id || '';

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    setErrorMsg(null);
    setCreatingCat(true);
    try {
      const created = await createCategoryAsAdmin({
        name: newCategoryName.trim(),
        shortDescription: newCategoryDesc.trim() || undefined,
      });
      setNewCategoryName('');
      setNewCategoryDesc('');
      setTargetParentId(created.id);
      setExpandedCatId(created.id);
      onNotify(
        `Categoria "${created.name}" criada e disponibilizada no cadastro, edição de anúncios e busca pública!`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao criar categoria.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleCreateSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveParentId || !newSubName.trim()) return;
    setErrorMsg(null);
    setCreatingSub(true);
    try {
      const created = await createSubcategoryAsAdmin({
        parentCategoryId: effectiveParentId,
        name: newSubName.trim(),
      });
      setNewSubName('');
      setExpandedCatId(effectiveParentId);
      onNotify(
        `Subcategoria "${created.name}" vinculada à categoria "${created.parentCategoryName}"!`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao criar subcategoria.');
    } finally {
      setCreatingSub(false);
    }
  };

  const handleSaveCategoryRename = async (categoryId: string) => {
    if (!editingCatValue.trim()) return;
    setErrorMsg(null);
    setSavingEditId(categoryId);
    try {
      const result = await renameCategoryAsAdmin({
        categoryId,
        newName: editingCatValue.trim(),
      });
      setEditingCatId(null);
      onNotify(
        `Categoria atualizada para "${editingCatValue.trim()}" (vínculos preservados: ${result.updatedBusinesses} negócio(s) e ${result.updatedAds} anúncio(s) sincronizados).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao renomear categoria.');
    } finally {
      setSavingEditId(null);
    }
  };

  const handleSaveSubcategoryRename = async (
    parentCategoryId: string,
    subcategoryId: string
  ) => {
    if (!editingSubValue.trim()) return;
    setErrorMsg(null);
    setSavingEditId(`${parentCategoryId}:${subcategoryId}`);
    try {
      await renameSubcategoryAsAdmin({
        parentCategoryId,
        subcategoryId,
        newName: editingSubValue.trim(),
      });
      setEditingSubKey(null);
      onNotify(`Subcategoria renomeada para "${editingSubValue.trim()}" com vínculos preservados!`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao renomear subcategoria.');
    } finally {
      setSavingEditId(null);
    }
  };

  const handleSyncBaseline = async () => {
    setSyncingBase(true);
    setErrorMsg(null);
    try {
      const res = await syncCategoriesCatalogToFirestore();
      await refresh();
      onNotify(
        `Catálogo base sincronizado no Firestore (${res.categoriesWritten} categorias e ${res.subcategoriesWritten} subcategorias).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível sincronizar o catálogo base no Firestore.');
    } finally {
      setSyncingBase(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Categorias Principais</span>
            <Layers className="w-4 h-4 text-[#FE3A18]" />
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2 font-mono tabular-nums">
            {categories.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Ativas no cadastro, anúncios e busca pública
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Subcategorias Vinculadas</span>
            <Tag className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-2 font-mono tabular-nums">
            {totalSubcategories}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Especialidades organizadas por categoria
          </div>
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs flex flex-col justify-between gap-2">
          <div className="text-xs font-bold text-slate-500">
            Sincronização Firestore
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void refresh()}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Recarregar</span>
            </button>
            <button
              type="button"
              disabled={syncingBase}
              onClick={() => void handleSyncBaseline()}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#FE3A18]" />
              <span>{syncingBase ? 'Sincronizando...' : 'Publicar Base'}</span>
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-600 hover:text-rose-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Creation Forms: Category + Subcategory */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Form 1: New Category */}
        <form
          onSubmit={handleCreateCategory}
          className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 space-y-4"
        >
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-[#FE3A18]">
              Nova Categoria Principal
            </span>
            <h3 className="text-base font-black text-slate-900 mt-0.5">
              Criar Categoria no Catálogo
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Aparece imediatamente no cadastro de negócios, na edição de anúncios e na busca pública.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nome da Categoria *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Ex: Energia Solar & Sustentabilidade"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-[#FE3A18] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Descrição Curta (opcional)
              </label>
              <input
                type="text"
                maxLength={280}
                value={newCategoryDesc}
                onChange={(e) => setNewCategoryDesc(e.target.value)}
                placeholder="Ex: Empresas de instalação fotovoltaica, baterias e eficiência energética."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-[#FE3A18] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={creatingCat}
              className="w-full py-2.5 px-4 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] disabled:opacity-60 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{creatingCat ? 'Salvando categoria...' : 'Criar Categoria'}</span>
            </button>
          </div>
        </form>

        {/* Form 2: New Subcategory */}
        <form
          onSubmit={handleCreateSubcategory}
          className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 space-y-4"
        >
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">
              Nova Subcategoria / Especialidade
            </span>
            <h3 className="text-base font-black text-slate-900 mt-0.5">
              Vincular Subcategoria a uma Categoria
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Selecione a categoria correta para adicionar uma nova especialidade ao catálogo.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Categoria Principal *
              </label>
              <select
                value={effectiveParentId}
                onChange={(e) => setTargetParentId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:bg-white focus:border-[#FE3A18] focus:outline-none cursor-pointer"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name} ({cat.subcategories.length})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nome da Subcategoria *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={newSubName}
                onChange={(e) => setNewSubName(e.target.value)}
                placeholder="Ex: Manutenção de Painéis Solares"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-[#FE3A18] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={creatingSub || !effectiveParentId}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#FE3A18]" />
              <span>{creatingSub ? 'Salvando subcategoria...' : 'Adicionar Subcategoria'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Interactive Catalog Explorer & Inline Rename */}
      <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900">
              Catálogo de Categorias e Subcategorias ({filteredCategories.length})
            </h3>
            <p className="text-xs text-slate-500">
              Ao editar o nome de uma categoria ou subcategoria, o vínculo dos negócios e anúncios já cadastrados é preservado automaticamente.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar categoria ou subcategoria..."
              className="w-full pl-10 pr-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:bg-white focus:border-[#FE3A18] focus:outline-none"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredCategories.map((cat) => {
            const isExpanded = expandedCatId === cat.id || Boolean(searchQuery.trim());
            const isEditingCat = editingCatId === cat.id;
            const visibleSubcats = searchQuery.trim()
              ? cat.subcategories.filter(
                  (s) =>
                    s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    cat.name.toLowerCase().includes(searchQuery.toLowerCase())
                )
              : cat.subcategories;

            return (
              <div key={cat.id} className="p-4 sm:px-6 hover:bg-slate-50/50 transition-colors">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCatId(isExpanded && !searchQuery.trim() ? null : cat.id)
                      }
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer shrink-0"
                      aria-label={isExpanded ? 'Recolher subcategorias' : 'Expandir subcategorias'}
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </button>

                    {isEditingCat ? (
                      <div className="flex flex-wrap items-center gap-2 flex-1">
                        <input
                          type="text"
                          value={editingCatValue}
                          onChange={(e) => setEditingCatValue(e.target.value)}
                          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl bg-white border border-[#FE3A18] text-sm font-bold text-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={savingEditId === cat.id}
                          onClick={() => void handleSaveCategoryRename(cat.id)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{savingEditId === cat.id ? 'Salvando...' : 'Salvar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-slate-900 text-sm">
                            {cat.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                            {cat.subcategories.length} subcategoria(s)
                          </span>
                          {cat.isCustom && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                              Criada no Master
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {cat.shortDescription}
                        </p>
                      </div>
                    )}
                  </div>

                  {!isEditingCat && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCatId(cat.id);
                          setEditingCatValue(cat.name);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Editar nome</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetParentId(cat.id);
                          setExpandedCatId(cat.id);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        + Subcategoria
                      </button>
                    </div>
                  )}
                </div>

                {isExpanded && (
                  <div className="mt-3 pl-9">
                    {visibleSubcats.length === 0 ? (
                      <p className="text-xs text-slate-400 italic">
                        Nenhuma subcategoria vinculada ainda. Use o formulário acima para adicionar.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {visibleSubcats.map((sub) => {
                          const key = `${cat.id}:${sub.id}`;
                          const isEditingSub = editingSubKey === key;
                          return (
                            <div
                              key={sub.id}
                              className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2"
                            >
                              {isEditingSub ? (
                                <div className="flex items-center gap-1.5 w-full">
                                  <input
                                    type="text"
                                    value={editingSubValue}
                                    onChange={(e) => setEditingSubValue(e.target.value)}
                                    className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-white border border-[#FE3A18] text-xs font-semibold text-slate-900 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingEditId === key}
                                    onClick={() =>
                                      void handleSaveSubcategoryRename(cat.id, sub.id)
                                    }
                                    className="p-1 rounded-lg bg-emerald-600 text-white cursor-pointer"
                                    title="Salvar"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingSubKey(null)}
                                    className="p-1 rounded-lg bg-slate-200 text-slate-700 cursor-pointer"
                                    title="Cancelar"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <span className="text-xs font-semibold text-slate-800 truncate">
                                    {sub.name}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSubKey(key);
                                      setEditingSubValue(sub.name);
                                    }}
                                    className="p-1 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 cursor-pointer shrink-0"
                                    title={`Editar nome de ${sub.name}`}
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
