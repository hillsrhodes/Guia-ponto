import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Globe,
  Image as ImageIcon,
  Lock,
  Save,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useCategoriesCatalog } from '../../services/categoriesStore';
import {
  compressImageFileToDataUrl,
  normalizeCategoryName,
} from '../../utils/businessUrl';

export interface EditableAdData {
  id: string;
  title: string;
  category: string;
  subcategory?: string;
  price: string;
  status: 'Ativo' | 'Pausado' | 'Expirado';
  clicks: number;
  impressions: number;
  image: string;
  gallery?: string[];
  createdAt: string;
  description?: string;
}

interface EditAdModalProps {
  ad: EditableAdData | null;
  isDarkMode?: boolean;
  canUseCacildaAI?: boolean;
  onUpgradePlan?: () => void;
  onClose: () => void;
  onSave: (updated: EditableAdData) => void;
  onEditWithAI: (ad: EditableAdData) => void;
  onViewInDirectory?: (ad: EditableAdData) => void;
}

export function EditAdModal({
  ad,
  isDarkMode = false,
  canUseCacildaAI = true,
  onUpgradePlan,
  onClose,
  onSave,
  onEditWithAI,
  onViewInDirectory,
}: EditAdModalProps) {
  const { categoryNames } = useCategoriesCatalog();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [status, setStatus] = useState<'Ativo' | 'Pausado' | 'Expirado'>('Ativo');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!ad) return;
    setTitle(ad.title || '');
    const normalized = normalizeCategoryName(ad.category);
    setCategory(
      categoryNames.includes(ad.category)
        ? ad.category
        : categoryNames.includes(normalized)
        ? normalized
        : ad.category || categoryNames[0] || ''
    );
    setPrice(ad.price || '');
    setStatus(ad.status || 'Ativo');
    setDescription(ad.description || '');
    setImage(ad.image || '');
    setErrorMsg(null);
    setImageError(null);
  }, [ad, categoryNames]);

  if (!ad) return null;

  const categoryOptions = categoryNames.includes(category)
    ? categoryNames
    : category
    ? [category, ...categoryNames]
    : categoryNames;

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setImageError('Selecione uma imagem válida (JPG, PNG, WebP ou GIF).');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setImageError('A imagem deve ter no máximo 8 MB.');
      return;
    }

    setImageError(null);
    try {
      const compressedDataUrl = await compressImageFileToDataUrl(file);
      if (!compressedDataUrl || compressedDataUrl.length > 195_000) {
        setImageError('Não foi possível compactar a foto o suficiente. Tente uma imagem menor.');
        return;
      }
      setImage(compressedDataUrl);
    } catch {
      setImageError('Erro ao processar a imagem selecionada. Tente outro arquivo.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle.length < 4) {
      setErrorMsg('Informe um título com pelo menos 4 caracteres.');
      return;
    }
    const cleanCategory = categoryNames.includes(category)
      ? category
      : normalizeCategoryName(category || ad.category);
    onSave({
      ...ad,
      title: cleanTitle,
      category: cleanCategory,
      price: price.trim() || 'Sob Consulta',
      status,
      description: description.trim() || undefined,
      image: image.trim(),
    });
  };

  const modalSurface = isDarkMode
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';

  const inputSurface = isDarkMode
    ? 'bg-slate-950 border-slate-800 text-white placeholder:text-slate-500'
    : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white';

  const labelClass = `block text-xs font-bold mb-1.5 ${
    isDarkMode ? 'text-slate-300' : 'text-slate-700'
  }`;

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-ad-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl rounded-3xl border shadow-2xl overflow-hidden my-auto ${modalSurface}`}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 sm:px-6 border-b flex items-center justify-between gap-3 ${
            isDarkMode ? 'border-slate-800 bg-slate-950/60' : 'border-slate-100 bg-slate-50/80'
          }`}
        >
          <div className="min-w-0">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#FE3A18]">
              Edição Direta de Anúncio
            </span>
            <h3
              id="edit-ad-modal-title"
              className="text-base sm:text-lg font-extrabold truncate"
            >
              Editar Anúncio
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar edição"
            className={`p-2 rounded-xl transition-colors cursor-pointer ${
              isDarkMode
                ? 'hover:bg-slate-800 text-slate-400 hover:text-white'
                : 'hover:bg-slate-200 text-slate-500 hover:text-slate-900'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 max-h-[82dvh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          <div>
            <label htmlFor="edit-ad-title" className={labelClass}>
              Título do Anúncio *
            </label>
            <input
              id="edit-ad-title"
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Ex: Restaurante Sabor & Fogo - Almoço Executivo"
              className={`w-full px-4 py-3 rounded-2xl border text-sm font-semibold focus:ring-2 focus:ring-[#FE3A18] focus:outline-none ${inputSurface}`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-ad-category" className={labelClass}>
                Categoria
              </label>
              <select
                id="edit-ad-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={`w-full px-4 py-3 rounded-2xl border text-sm font-semibold focus:ring-2 focus:ring-[#FE3A18] focus:outline-none ${inputSurface}`}
              >
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="edit-ad-price" className={labelClass}>
                Preço / Condição da Oferta
              </label>
              <input
                id="edit-ad-price"
                type="text"
                maxLength={80}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Ex: R$ 39,90 ou Sob Consulta"
                className={`w-full px-4 py-3 rounded-2xl border text-sm font-semibold focus:ring-2 focus:ring-[#FE3A18] focus:outline-none ${inputSurface}`}
              />
            </div>
          </div>

          <div>
            <span className={labelClass}>Status do Anúncio</span>
            <div className="grid grid-cols-3 gap-2">
              {(['Ativo', 'Pausado', 'Expirado'] as const).map((st) => {
                const selected = status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatus(st)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      selected
                        ? 'bg-[#FE3A18] border-[#FE3A18] text-white shadow-sm'
                        : isDarkMode
                        ? 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    <span>{st}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="edit-ad-description" className={labelClass}>
              Descrição / Detalhes para o Cliente (opcional)
            </label>
            <textarea
              id="edit-ad-description"
              rows={3}
              maxLength={480}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva o diferencial do serviço, atendimento presencial ou chamada para WhatsApp..."
              className={`w-full px-4 py-3 rounded-2xl border text-sm focus:ring-2 focus:ring-[#FE3A18] focus:outline-none resize-y ${inputSurface}`}
            />
          </div>

          {/* Image Preview & Upload/URL */}
          <div
            className={`p-4 rounded-2xl border space-y-3 ${
              isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-[#FE3A18]" />
                Imagem do Anúncio
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImageFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-white'
                    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-800'
                }`}
              >
                <Upload className="w-3.5 h-3.5 text-[#FE3A18]" />
                <span>Enviar Foto</span>
              </button>
            </div>

            {imageError && (
              <p className="text-xs font-bold text-rose-500">{imageError}</p>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {image || ad.image ? (
                <img
                  src={image || ad.image}
                  alt={title || ad.title}
                  width={72}
                  height={72}
                  className="w-18 h-18 rounded-xl object-cover border border-slate-300/60 shrink-0"
                />
              ) : (
                <div className="w-18 h-18 rounded-xl border border-dashed border-slate-300 bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <label
                  htmlFor="edit-ad-image-url"
                  className={`block text-[11px] font-semibold mb-1 ${
                    isDarkMode ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  Ou cole a URL da imagem:
                </label>
                <input
                  id="edit-ad-image-url"
                  type="text"
                  value={image}
                  onChange={(e) => setImage(e.target.value)}
                  placeholder="https://..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs focus:ring-2 focus:ring-[#FE3A18] focus:outline-none ${inputSurface}`}
                />
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div
            className={`pt-4 border-t flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5 ${
              isDarkMode ? 'border-slate-800' : 'border-slate-100'
            }`}
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (!canUseCacildaAI) {
                    onUpgradePlan?.();
                    return;
                  }
                  onEditWithAI({
                    ...ad,
                    title: title.trim() || ad.title,
                    category: category.trim() || ad.category,
                    price: price.trim() || ad.price,
                    status,
                    description: description.trim() || ad.description,
                    image: image.trim() || ad.image,
                  });
                }}
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  !canUseCacildaAI
                    ? isDarkMode
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                      : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                    : isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-300'
                    : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800'
                }`}
              >
                {canUseCacildaAI ? (
                  <>
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>Reescrever com IA</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 shrink-0 text-[#FE3A18]" />
                    <span>Cacilda IA (Planos Pagos)</span>
                  </>
                )}
              </button>

              {onViewInDirectory && (
                <button
                  type="button"
                  onClick={() => {
                    onViewInDirectory({
                      ...ad,
                      title: title.trim() || ad.title,
                      category: category.trim() || ad.category,
                      price: price.trim() || ad.price,
                      status,
                      description: description.trim() || ad.description,
                      image: image.trim() || ad.image,
                    });
                  }}
                  className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    isDarkMode
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-900 text-white'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 text-[#FE3A18] shrink-0" />
                  <span>Visualizar no diretório</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                }`}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-none px-5 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white text-xs font-extrabold shadow-lg shadow-[#FE3A18]/25 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Save className="w-4 h-4 shrink-0" />
                <span>Salvar Alterações</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
