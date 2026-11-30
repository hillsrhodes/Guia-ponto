/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Utensils,
  HeartPulse,
  Home,
  Briefcase,
  ShoppingBag,
  Wrench,
  GraduationCap,
  Car,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  MapPin,
  Navigation,
  Stethoscope,
  PartyPopper,
  Dumbbell,
  PawPrint,
  HardHat,
  Plane,
  Layers,
  X,
  Search,
  type LucideIcon,
} from 'lucide-react';
import {
  MAIN_CATEGORIES,
  MainCategoryDefinition,
  CategoryIconName,
} from '../../data/categoriesCatalog';
import { normalizeCategoryText } from '../../data/categoriesTypes';

interface CategoryBentoGridProps {
  onSelectCategory: (
    categoryName: string,
    radiusKm?: number,
    subcategoryName?: string
  ) => void;
}

const CATEGORY_ICON_MAP: Record<CategoryIconName, LucideIcon> = {
  Utensils,
  Stethoscope,
  Sparkles,
  HeartPulse,
  Home,
  Car,
  Briefcase,
  ShoppingBag,
  Wrench,
  GraduationCap,
  PartyPopper,
  Dumbbell,
  PawPrint,
  HardHat,
  Plane,
};

const RADIUS_OPTIONS = [
  { value: 10, label: 'Até 10 km', sub: 'Raio Local (Bairro)' },
  { value: 50, label: 'Até 50 km', sub: 'Região Metropolitana' },
  { value: 250, label: 'Até 250 km', sub: 'Estadual / Regional' },
  { value: 1000, label: 'Todo o Brasil', sub: 'Busca Nacional (26 Estados)' },
];

export function CategoryBentoGrid({ onSelectCategory }: CategoryBentoGridProps) {
  const [selectedRadius, setSelectedRadius] = useState<number>(10);
  const [onlyVerifiedSorocaba, setOnlyVerifiedSorocaba] = useState<boolean>(true);
  const [taxonomyFilter, setTaxonomyFilter] = useState<string>('');
  const [activeCategoryModal, setActiveCategoryModal] =
    useState<MainCategoryDefinition | null>(null);
  const [modalSubFilter, setModalSubFilter] = useState<string>('');

  const filteredCategories = useMemo(() => {
    const q = normalizeCategoryText(taxonomyFilter);
    if (!q) return MAIN_CATEGORIES;
    return MAIN_CATEGORIES.filter((cat) => {
      if (
        normalizeCategoryText(cat.name).includes(q) ||
        normalizeCategoryText(cat.shortDescription).includes(q)
      ) {
        return true;
      }
      return cat.subcategories.some((sub) =>
        normalizeCategoryText(sub.name).includes(q)
      );
    });
  }, [taxonomyFilter]);

  const modalSubcategories = useMemo(() => {
    if (!activeCategoryModal) return [];
    const q = normalizeCategoryText(modalSubFilter);
    if (!q) return activeCategoryModal.subcategories;
    return activeCategoryModal.subcategories.filter(
      (s) =>
        normalizeCategoryText(s.name).includes(q) ||
        normalizeCategoryText(s.shortDescription).includes(q)
    );
  }, [activeCategoryModal, modalSubFilter]);

  return (
    <section id="categorias" className="py-24 bg-slate-50 relative overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-10 space-y-4">
          <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900">
            O que você procura?
          </h2>
          <p className="text-base sm:text-lg text-slate-600">
            Encontre negócios na sua cidade ou em todo o Brasil.
          </p>

          {/* Recognizable business examples */}
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 pt-1 text-sm sm:text-base font-bold text-slate-700">
            {[
              { label: 'Restaurantes', category: 'Restaurantes & Gastronomia' },
              { label: 'Academias', category: 'Esportes, Academias & Bem-Estar' },
              { label: 'Lojas', category: 'Lojas & Comércio Local' },
              { label: 'Oficinas', category: 'Oficinas & Automotivo' },
            ].map((item, idx) => (
              <span key={item.label} className="inline-flex items-center gap-2.5">
                {idx > 0 && (
                  <span className="text-slate-300 select-none" aria-hidden="true">
                    ·
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onSelectCategory(item.category, selectedRadius)}
                  className="text-slate-800 hover:text-[#FE3A18] transition-colors cursor-pointer underline-offset-4 hover:underline"
                >
                  {item.label}
                </button>
              </span>
            ))}
          </div>
        </div>

        {/* Regional Priority, Quick Taxonomy Filter & Radius Control Bar */}
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/90 shadow-md mb-10 space-y-4">
          <div className="flex flex-col lg:flex-row items-center justify-between gap-6">
            <div className="flex items-start sm:items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shrink-0">
                <Navigation className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-black text-slate-900">
                    Raio de Alcance da Busca Local
                  </h3>
                  <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    Cobertura Nacional · Todo o Brasil
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Selecione a distância máxima ou busque pelo tipo de negócio que você precisa:
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2 w-full lg:w-auto">
              {RADIUS_OPTIONS.map((opt) => {
                const isSelected = selectedRadius === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedRadius(opt.value)}
                    className={`px-3.5 py-2.5 rounded-2xl text-left transition-all cursor-pointer border ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 shadow-lg shadow-slate-900/15 scale-[1.02]'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <div className="text-xs font-black flex items-center gap-1.5">
                      <MapPin
                        className={`w-3.5 h-3.5 ${
                          isSelected ? 'text-[#FE3A18]' : 'text-slate-400'
                        }`}
                      />
                      <span>{opt.label}</span>
                    </div>
                    <div
                      className={`text-[10px] font-medium ${
                        isSelected ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {opt.sub}
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setOnlyVerifiedSorocaba(!onlyVerifiedSorocaba)}
                className={`px-3.5 py-2.5 rounded-2xl text-xs font-bold border transition-all flex items-center gap-2 cursor-pointer ${
                  onlyVerifiedSorocaba
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
                title="Priorizar negócios com selo Verificado Guiaponto"
              >
                <ShieldCheck
                  className={`w-4 h-4 ${
                    onlyVerifiedSorocaba ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span>Priorizar Verificado</span>
              </button>
            </div>
          </div>

          {/* Quick Category / Subcategory Finder */}
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={taxonomyFilter}
                onChange={(e) => setTaxonomyFilter(e.target.value)}
                placeholder="Buscar · Ex.: academia, pizzaria, loja de roupas"
                className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#FE3A18]"
              />
              {taxonomyFilter && (
                <button
                  type="button"
                  onClick={() => setTaxonomyFilter('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Limpar busca de negócios"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <span className="text-xs font-bold text-slate-500 shrink-0">
              Exibindo <strong className="text-slate-900">{filteredCategories.length}</strong> de{' '}
              {MAIN_CATEGORIES.length} segmentos
            </span>
          </div>
        </div>

        {/* Uniform Grid Model (4 columns on desktop, 2 on tablet, 1 on mobile) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
          {filteredCategories.map((cat, index) => {
            const Icon = CATEGORY_ICON_MAP[cat.iconName] || Briefcase;
            const displayedCount =
              selectedRadius <= 5
                ? `${cat.localCount} próximos na região`
                : `${cat.localCount + cat.regionalCount} em todo o Brasil`;

            const queryNorm = normalizeCategoryText(taxonomyFilter);
            const previewSubcategories = queryNorm
              ? cat.subcategories
                  .filter((s) => normalizeCategoryText(s.name).includes(queryNorm))
                  .slice(0, 3)
              : cat.subcategories.slice(0, 3);

            return (
              <motion.div
                key={cat.id}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.35, delay: Math.min(index * 0.03, 0.25) }}
                onClick={() => onSelectCategory(cat.name, selectedRadius)}
                className="group relative bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm hover:shadow-2xl hover:border-[#FE3A18]/50 transition-all duration-300 hover:-translate-y-1.5 cursor-pointer flex flex-col justify-between overflow-hidden h-full"
              >
                <div className="absolute inset-0 bg-gradient-to-br from-[#FE3A18]/5 via-rose-500/0 to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />

                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div
                      className={`w-12 h-12 rounded-2xl bg-gradient-to-tr ${cat.color} flex items-center justify-center text-white shadow-md group-hover:scale-110 transition-transform`}
                    >
                      <Icon className="w-6 h-6" />
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                        <Layers className="w-3 h-3 text-emerald-600" />
                        {cat.subcategories.length} especialidades
                      </span>
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 group-hover:bg-[#FE3A18] group-hover:text-white transition-colors">
                        {cat.badge}
                      </span>
                    </div>
                  </div>

                  <h3 className="text-lg font-bold text-slate-900 group-hover:text-[#FE3A18] transition-colors mb-1.5">
                    {cat.name}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 line-clamp-3 leading-relaxed mb-4">
                    {cat.shortDescription}
                  </p>

                  {/* Preview of Subcategories */}
                  <div className="space-y-2 pt-2.5 border-t border-slate-100">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <Layers className="w-3 h-3 text-[#FE3A18]" />
                      Especialidades populares:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {previewSubcategories.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectCategory(cat.name, selectedRadius, sub.name);
                          }}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-[#FE3A18] text-slate-700 hover:text-white transition-colors cursor-pointer"
                          title={sub.shortDescription}
                        >
                          {sub.name}
                        </button>
                      ))}
                      {cat.subcategories.length > 3 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setModalSubFilter('');
                            setActiveCategoryModal(cat);
                          }}
                          className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-[#FE3A18]/10 text-[#FE3A18] hover:bg-[#FE3A18] hover:text-white transition-colors cursor-pointer"
                        >
                          +{cat.subcategories.length - 3} ver todas
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <span className="text-xs font-black tracking-wide text-[#FE3A18] block">
                      {displayedCount}
                    </span>
                    <span className="text-[10px] text-slate-400 font-semibold">
                      Raio selecionado: até {selectedRadius} km
                    </span>
                  </div>
                  <div className="w-8 h-8 rounded-full bg-slate-100 group-hover:bg-[#FE3A18] text-slate-700 group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* Subcategories Explorer Modal */}
      <AnimatePresence>
        {activeCategoryModal && (
          <div
            className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-950/75 backdrop-blur-sm"
            onClick={() => setActiveCategoryModal(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] my-auto flex flex-col"
            >
              <div className="bg-slate-900 text-white p-4 sm:p-6 flex items-start justify-between gap-3 sm:gap-4 shrink-0">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#FE3A18] text-white">
                      {activeCategoryModal.subcategories.length} Especialidades
                    </span>
                    <span className="text-xs text-slate-300 font-semibold">
                      Raio de busca: até {selectedRadius} km
                    </span>
                  </div>
                  <h3 className="text-lg sm:text-2xl font-black text-white leading-snug">
                    {activeCategoryModal.name}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                    {activeCategoryModal.shortDescription}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveCategoryModal(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer shrink-0"
                  aria-label="Fechar lista de especialidades"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 sm:px-6 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-center gap-3">
                <div className="relative flex-1 w-full">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoFocus
                    value={modalSubFilter}
                    onChange={(e) => setModalSubFilter(e.target.value)}
                    placeholder={`Buscar dentro de ${activeCategoryModal.name}...`}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#FE3A18]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const catName = activeCategoryModal.name;
                    setActiveCategoryModal(null);
                    onSelectCategory(catName, selectedRadius);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <span>Explorar Todos os Negócios</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="p-4 sm:p-6 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {modalSubcategories.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      const catName = activeCategoryModal.name;
                      setActiveCategoryModal(null);
                      onSelectCategory(catName, selectedRadius, sub.name);
                    }}
                    className="text-left p-3.5 rounded-2xl border border-slate-200 hover:border-[#FE3A18] hover:bg-orange-50/40 transition-all cursor-pointer group flex flex-col justify-between gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-[#FE3A18] transition-colors">
                        {sub.name}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#FE3A18] shrink-0" />
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                      {sub.shortDescription}
                    </p>
                  </button>
                ))}
                {modalSubcategories.length === 0 && (
                  <div className="col-span-full py-10 text-center text-xs text-slate-500">
                    Nenhuma especialidade encontrada para &ldquo;{modalSubFilter}&rdquo;.
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </section>
  );
}
