/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  LayoutDashboard,
  Loader2,
  MousePointerClick,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { useFirebase } from '../../contexts/FirebaseContext';
import {
  FirestoreAdRecord,
  FirestoreAdStatus,
  GUIAPONTO_DATA_SYNC_EVENT,
  getUserAdsFromFirestore,
  getUserBusinessesFromFirestore,
  saveAdToFirestore,
  syncOwnerBusinessFromAdEdit,
} from '../../services/firestoreSyncService';
import { buildFriendlyBusinessUrl } from '../../utils/businessUrl';
import type {
  FirstAdDraftPayload,
  RegisteredBusinessProfile,
} from '../ui/RegisterBusinessModal';

interface HomeQuickAdDashboardProps {
  hasPaidPlan: boolean;
  registeredProfile?: RegisteredBusinessProfile | null;
  firstAdDraft?: FirstAdDraftPayload | null;
  onOpenFullDashboard: (tab?: 'overview' | 'ads') => void;
  onCreateFreeAd: () => void;
  onUpgradePlan: () => void;
  onViewAdInDirectory: (adInfo: {
    title: string;
    name?: string;
    city?: string;
    category?: string;
  }) => void;
}

const MAX_TITLE_LEN = 140;
const MAX_PRICE_LEN = 80;
const MAX_DESC_LEN = 1000;

interface StoredFirstAdFallback extends FirstAdDraftPayload {
  id?: string;
  businessName?: string;
  city?: string;
  whatsapp?: string;
  image?: string;
}

function readFallbackLocalAd(
  ownerUid: string,
  registeredProfile?: RegisteredBusinessProfile | null,
  firstAdDraft?: FirstAdDraftPayload | null
): FirestoreAdRecord | null {
  let draft: StoredFirstAdFallback | null = firstAdDraft ? { ...firstAdDraft } : null;
  if (!draft && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('guiaponto_first_ad');
      if (raw) {
        const parsed = JSON.parse(raw) as StoredFirstAdFallback;
        if (parsed && parsed.title) {
          draft = parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  if (!draft || !draft.title?.trim()) return null;

  const fallbackBusinessName =
    draft.businessName ||
    registeredProfile?.businessName ||
    'Meu Negócio';

  return {
    id: draft.id || `ad-${ownerUid.slice(0, 8)}-local`,
    ownerId: ownerUid,
    businessName: fallbackBusinessName,
    title: draft.title.trim(),
    category:
      draft.category ||
      registeredProfile?.category ||
      'Serviços Profissionais & B2B',
    ...(draft.subcategory ? { subcategory: draft.subcategory } : {}),
    price: draft.price?.trim() || 'Sob Consulta',
    description:
      draft.description?.trim() ||
      `Anúncio publicado por ${fallbackBusinessName} no Guiaponto.`,
    city: draft.city || registeredProfile?.cityRegion || 'Brasil',
    whatsapp: draft.whatsapp || registeredProfile?.whatsapp || '',
    image: draft.image || '',
    status: 'Ativo',
    featured: false,
    clicks: 0,
    impressions: 0,
    createdAtLabel: 'Hoje',
    createdAtIso: new Date().toISOString(),
    source: 'local',
  };
}

function syncLocalAdCaches(ad: FirestoreAdRecord) {
  if (typeof window === 'undefined') return;
  try {
    const rawFirst = window.localStorage.getItem('guiaponto_first_ad');
    if (rawFirst) {
      const parsed = JSON.parse(rawFirst);
      window.localStorage.setItem(
        'guiaponto_first_ad',
        JSON.stringify({
          ...parsed,
          id: ad.id,
          businessName: ad.businessName,
          title: ad.title,
          price: ad.price,
          description: ad.description,
          category: ad.category,
          city: ad.city,
          whatsapp: ad.whatsapp,
          image: ad.image,
        })
      );
    }
  } catch {
    // non-fatal
  }

  try {
    const rawPreview = window.localStorage.getItem('guiaponto_editor_preview_ad');
    if (rawPreview) {
      const parsed = JSON.parse(rawPreview);
      if (!parsed.id || parsed.id === ad.id) {
        window.localStorage.setItem(
          'guiaponto_editor_preview_ad',
          JSON.stringify({
            ...parsed,
            id: ad.id,
            title: ad.title,
            price: ad.price,
            description: ad.description,
            status: ad.status,
          })
        );
      }
    }
  } catch {
    // non-fatal
  }
}

function getStatusMeta(status: FirestoreAdStatus): {
  label: string;
  textClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (status) {
    case 'Ativo':
      return {
        label: 'Ativo',
        textClass: 'text-emerald-700',
        Icon: CheckCircle2,
      };
    case 'Pausado':
      return {
        label: 'Pausado',
        textClass: 'text-amber-700',
        Icon: PauseCircle,
      };
    case 'Expirado':
      return {
        label: 'Expirado',
        textClass: 'text-rose-700',
        Icon: AlertCircle,
      };
    default:
      return {
        label: 'Em análise',
        textClass: 'text-slate-600',
        Icon: Clock,
      };
  }
}

export const HomeQuickAdDashboard: React.FC<HomeQuickAdDashboardProps> = ({
  hasPaidPlan,
  registeredProfile,
  firstAdDraft,
  onOpenFullDashboard,
  onCreateFreeAd,
  onUpgradePlan,
  onViewAdInDirectory,
}) => {
  const { isAuthenticated, user, profile } = useFirebase();

  const [ads, setAds] = useState<FirestoreAdRecord[]>([]);
  const [ownerBusinessName, setOwnerBusinessName] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Inline text editing state
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftPrice, setDraftPrice] = useState<string>('');
  const [draftDescription, setDraftDescription] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [togglingStatus, setTogglingStatus] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const isEditingRef = useRef<boolean>(false);
  isEditingRef.current = isEditing;

  const feedbackTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setFeedbackMessage(msg);
    if (feedbackTimerRef.current) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedbackMessage(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadQuickDashboardData = useCallback(
    async (silent = false) => {
      if (!isAuthenticated || !user?.uid) {
        setAds([]);
        setLoading(false);
        return;
      }

      if (!silent) {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const [ownerAds, ownerBusinesses] = await Promise.all([
          getUserAdsFromFirestore(),
          getUserBusinessesFromFirestore().catch(() => []),
        ]);

        const primaryBusiness = ownerBusinesses[0] as Record<string, unknown> | undefined;
        const bizName =
          typeof primaryBusiness?.name === 'string' ? primaryBusiness.name.trim() : '';
        if (bizName) {
          setOwnerBusinessName(bizName);
        } else if (registeredProfile?.businessName) {
          setOwnerBusinessName(registeredProfile.businessName);
        }

        if (ownerAds.length > 0) {
          setAds(ownerAds);
        } else {
          const fallback = readFallbackLocalAd(user.uid, registeredProfile, firstAdDraft);
          setAds(fallback ? [fallback] : []);
        }
      } catch (err) {
        console.error('[HomeQuickAdDashboard] Erro ao carregar anúncio:', err);
        setLoadError('Não foi possível carregar o status do seu anúncio agora.');
      } finally {
        setLoading(false);
      }
    },
    [isAuthenticated, user?.uid, registeredProfile, firstAdDraft]
  );

  useEffect(() => {
    void loadQuickDashboardData(false);
  }, [loadQuickDashboardData]);

  // Keep synced with changes made in the full dashboard or registration modal
  useEffect(() => {
    if (!isAuthenticated) return;
    const handleSync = () => {
      if (!isEditingRef.current) {
        void loadQuickDashboardData(true);
      }
    };
    window.addEventListener(GUIAPONTO_DATA_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener(GUIAPONTO_DATA_SYNC_EVENT, handleSync);
    };
  }, [isAuthenticated, loadQuickDashboardData]);

  const primaryAd: FirestoreAdRecord | null = ads[0] || null;

  const friendlyUrl = useMemo(() => {
    if (!primaryAd) return '';
    return buildFriendlyBusinessUrl({
      city: primaryAd.city,
      category: primaryAd.category,
      subcategory: primaryAd.subcategory,
      name: primaryAd.businessName || primaryAd.title,
    });
  }, [primaryAd]);

  if (!isAuthenticated) {
    return null;
  }

  const displayName =
    ownerBusinessName ||
    primaryAd?.businessName ||
    registeredProfile?.businessName ||
    profile?.displayName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Sua conta';

  const planSummary = hasPaidPlan
    ? `Plano Pro · ${ads.length} ${ads.length === 1 ? 'anúncio ativo' : 'anúncios'}`
    : `Plano Gratuito · ${Math.min(ads.length, 1)} de 1 anúncio simples`;

  const handleStartEdit = () => {
    if (!primaryAd) return;
    setDraftTitle(primaryAd.title);
    setDraftPrice(primaryAd.price || '');
    setDraftDescription(primaryAd.description || '');
    setSaveError(null);
    setFeedbackMessage(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setSaveError(null);
  };

  const handleSaveInlineText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryAd) return;

    const cleanTitle = draftTitle.trim();
    const cleanPrice = draftPrice.trim() || 'Sob Consulta';
    const cleanDescription = draftDescription.trim();

    if (cleanTitle.length < 3) {
      setSaveError('Informe um título com pelo menos 3 caracteres.');
      return;
    }
    if (cleanDescription.length < 10) {
      setSaveError('Escreva uma descrição com pelo menos 10 caracteres.');
      return;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const savedId = await saveAdToFirestore({
        id: primaryAd.id,
        businessId: primaryAd.businessId,
        businessName: primaryAd.businessName,
        title: cleanTitle,
        category: primaryAd.category,
        subcategory: primaryAd.subcategory,
        price: cleanPrice,
        description: cleanDescription,
        city: primaryAd.city,
        whatsapp: primaryAd.whatsapp,
        image: primaryAd.image,
        gallery: primaryAd.gallery,
        status: primaryAd.status,
        featured: primaryAd.featured,
        clicks: primaryAd.clicks,
        impressions: primaryAd.impressions,
        enforcePlan: hasPaidPlan ? 'premium' : 'gratuito',
      });

      const updatedAd: FirestoreAdRecord = {
        ...primaryAd,
        id: savedId || primaryAd.id,
        title: cleanTitle,
        price: cleanPrice,
        description: cleanDescription,
      };

      setAds((prev) => [updatedAd, ...prev.slice(1)]);
      syncLocalAdCaches(updatedAd);

      // Keep business profile description in sync non-blockingly
      void syncOwnerBusinessFromAdEdit({
        businessId: updatedAd.businessId,
        businessName: updatedAd.businessName,
        category: updatedAd.category,
        city: updatedAd.city,
        description: cleanDescription,
        whatsapp: updatedAd.whatsapp,
        image: updatedAd.image,
      });

      setIsEditing(false);
      showFeedback('Texto do anúncio atualizado com sucesso.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('FREE_PLAN_AD_LIMIT')) {
        setSaveError('O plano gratuito permite apenas 1 anúncio ativo.');
      } else {
        setSaveError('Não foi possível salvar as alterações agora. Tente novamente.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!primaryAd || togglingStatus) return;
    const nextStatus: FirestoreAdStatus =
      primaryAd.status === 'Ativo' ? 'Pausado' : 'Ativo';

    setTogglingStatus(true);
    setSaveError(null);

    try {
      await saveAdToFirestore({
        id: primaryAd.id,
        businessId: primaryAd.businessId,
        businessName: primaryAd.businessName,
        title: primaryAd.title,
        category: primaryAd.category,
        subcategory: primaryAd.subcategory,
        price: primaryAd.price,
        description: primaryAd.description,
        city: primaryAd.city,
        whatsapp: primaryAd.whatsapp,
        image: primaryAd.image,
        gallery: primaryAd.gallery,
        status: nextStatus,
        featured: primaryAd.featured,
        clicks: primaryAd.clicks,
        impressions: primaryAd.impressions,
        enforcePlan: hasPaidPlan ? 'premium' : 'gratuito',
      });

      const updatedAd: FirestoreAdRecord = { ...primaryAd, status: nextStatus };
      setAds((prev) => [updatedAd, ...prev.slice(1)]);
      syncLocalAdCaches(updatedAd);
      showFeedback(
        nextStatus === 'Ativo'
          ? 'Anúncio reativado no diretório.'
          : 'Anúncio pausado temporariamente.'
      );
    } catch {
      setSaveError('Não foi possível alterar o status do anúncio.');
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleCopyLink = async () => {
    if (!friendlyUrl) return;
    try {
      await navigator.clipboard.writeText(friendlyUrl);
      setCopiedLink(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      // ignore clipboard restriction
    }
  };

  const statusMeta = primaryAd ? getStatusMeta(primaryAd.status) : null;

  return (
    <section
      aria-label="Quick Dashboard do seu anúncio"
      className="bg-slate-50 border-b border-slate-200/80 py-6 sm:py-8"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-white border border-slate-200 rounded-2xl shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
          {/* Top Header Bar */}
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500">
                <span className="font-semibold uppercase tracking-wider text-[#FE3A18]">
                  Quick Dashboard
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{planSummary}</span>
                {statusMeta && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${statusMeta.textClass}`}
                    >
                      <statusMeta.Icon className="w-3.5 h-3.5 shrink-0" />
                      {statusMeta.label}
                    </span>
                  </>
                )}
              </div>
              <h2 className="mt-1 text-base sm:text-lg font-bold text-slate-900 truncate">
                {displayName}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {primaryAd && !isEditing && (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FE3A18] hover:bg-[#e53212] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Edit3 className="w-4 h-4 shrink-0" />
                  Editar texto
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenFullDashboard(primaryAd ? 'ads' : 'overview')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutDashboard className="w-4 h-4 shrink-0 text-slate-500" />
                Painel completo
              </button>
            </div>
          </div>

          {/* Inline Success / Error Feedback Banner */}
          {feedbackMessage && (
            <div
              role="status"
              aria-live="polite"
              className="px-5 sm:px-6 py-2.5 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium text-emerald-800"
            >
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                {feedbackMessage}
              </span>
              <button
                type="button"
                onClick={() => setFeedbackMessage(null)}
                aria-label="Fechar aviso"
                className="text-emerald-700 hover:text-emerald-900 p-0.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Body Content */}
          <div className="px-5 sm:px-6 py-5">
            {loading ? (
              <div className="animate-pulse space-y-4" aria-busy="true">
                <div className="h-5 w-2/5 bg-slate-200 rounded" />
                <div className="h-4 w-3/4 bg-slate-100 rounded" />
                <div className="h-4 w-1/2 bg-slate-100 rounded" />
              </div>
            ) : loadError ? (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-1">
                <div className="flex items-start gap-2.5 text-sm text-rose-700">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{loadError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadQuickDashboardData(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tentar novamente
                </button>
              </div>
            ) : !primaryAd ? (
              /* Empty State: Logged in, no free ad published yet */
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div className="max-w-2xl">
                  <p className="text-sm font-semibold text-slate-900">
                    Você ainda não publicou seu anúncio gratuito.
                  </p>
                  <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                    {hasPaidPlan
                      ? 'Publique seu anúncio agora para começar a receber cliques e contatos pelo WhatsApp em todo o Brasil.'
                      : 'Seu plano gratuito inclui 1 anúncio simples com edição manual de texto (sem assistência de IA). Crie agora em menos de 1 minuto.'}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={onCreateFreeAd}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e53212] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    Criar meu anúncio gratuito
                  </button>
                </div>
              </div>
            ) : isEditing ? (
              /* Inline Manual Text Editor (No AI) */
              <form onSubmit={handleSaveInlineText} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-500">
                    Edição rápida do texto do anúncio · Salvamento direto sem abrir o painel completo
                    {!hasPaidPlan ? ' · Edição manual (Plano Gratuito)' : ''}
                  </p>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    disabled={saving}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                </div>

                {saveError && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-700 flex items-center gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{saveError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="quick-ad-title"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Título do anúncio
                      </label>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {draftTitle.length}/{MAX_TITLE_LEN}
                      </span>
                    </div>
                    <input
                      id="quick-ad-title"
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      maxLength={MAX_TITLE_LEN}
                      required
                      placeholder="Ex: Serviços de elétrica residencial 24h com orçamento rápido"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="quick-ad-price"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Preço ou oferta
                      </label>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {draftPrice.length}/{MAX_PRICE_LEN}
                      </span>
                    </div>
                    <input
                      id="quick-ad-price"
                      type="text"
                      value={draftPrice}
                      onChange={(e) => setDraftPrice(e.target.value)}
                      maxLength={MAX_PRICE_LEN}
                      placeholder="Ex: Sob Consulta ou R$ 99,00"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="quick-ad-description"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Descrição do anúncio
                    </label>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {draftDescription.length}/{MAX_DESC_LEN}
                    </span>
                  </div>
                  <textarea
                    id="quick-ad-description"
                    rows={4}
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    maxLength={MAX_DESC_LEN}
                    required
                    placeholder="Descreva seus serviços, diferenciais, região atendida e horários..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 resize-y"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    disabled={saving}
                    className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FE3A18] hover:bg-[#e53212] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        Salvando...
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4 shrink-0" />
                        Salvar texto
                      </>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              /* Read / Status View */
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Ad Text Summary */}
                <div className="lg:col-span-8 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500">
                    <span>{primaryAd.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{primaryAd.city}</span>
                    {primaryAd.price && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-800">{primaryAd.price}</span>
                      </>
                    )}
                  </div>

                  <h3 className="mt-1.5 text-base sm:text-lg font-bold text-slate-900 leading-snug">
                    {primaryAd.title}
                  </h3>

                  <p className="mt-2 text-sm text-slate-600 leading-relaxed whitespace-pre-line line-clamp-3">
                    {primaryAd.description}
                  </p>

                  {saveError && (
                    <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
                      {saveError}
                    </p>
                  )}

                  {/* Quick Secondary Links */}
                  <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() =>
                        onViewAdInDirectory({
                          title: primaryAd.title,
                          name: primaryAd.businessName,
                          city: primaryAd.city,
                          category: primaryAd.category,
                        })
                      }
                      className="inline-flex items-center gap-1 text-slate-700 hover:text-[#FE3A18] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      Ver no diretório
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="inline-flex items-center gap-1 text-slate-700 hover:text-[#FE3A18] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                          <span className="text-emerald-700">Link copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          Copiar link
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleStatus}
                      disabled={togglingStatus}
                      className="inline-flex items-center gap-1 text-slate-700 hover:text-[#FE3A18] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {primaryAd.status === 'Ativo' ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                          {togglingStatus ? 'Pausando...' : 'Pausar anúncio'}
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                          {togglingStatus ? 'Ativando...' : 'Reativar anúncio'}
                        </>
                      )}
                    </button>

                    {!hasPaidPlan && (
                      <button
                        type="button"
                        onClick={onUpgradePlan}
                        className="inline-flex items-center gap-1 text-[#FE3A18] hover:text-[#d92f11] transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:ml-auto"
                      >
                        Liberar múltiplos anúncios e IA
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact Metrics Column (Flat Divider, Tabular Nums) */}
                <div className="lg:col-span-4 lg:border-l lg:border-slate-100 lg:pl-6 grid grid-cols-3 lg:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      <MousePointerClick className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      Cliques
                    </div>
                    <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                      {primaryAd.clicks.toLocaleString('pt-BR')}
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      Impressões
                    </div>
                    <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                      {primaryAd.impressions.toLocaleString('pt-BR')}
                    </p>
                  </div>

                  <div className="lg:col-span-2 lg:pt-3 lg:border-t lg:border-slate-100">
                    <div className="text-xs font-medium text-slate-500">Publicado em</div>
                    <p className="mt-0.5 text-sm font-semibold text-slate-800 tabular-nums">
                      {primaryAd.createdAtLabel || 'Hoje'}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
