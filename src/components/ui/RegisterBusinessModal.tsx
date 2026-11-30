import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Mail,
  Building2,
  MapPin,
  Phone,
  FileText,
  Clock,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Briefcase,
  LayoutDashboard,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageSquare,
  Tag,
} from 'lucide-react';
import {
  getOwnerEmailPreferences,
  saveOwnerEmailPreferences,
} from '../../services/notificationService';
import {
  saveAdToFirestore,
  saveBusinessToFirestore,
} from '../../services/firestoreSyncService';
import { formatCnpj } from '../../utils/cnpjValidator';
import { CepAddressFields } from './CepAddressFields';
import { useCategoriesCatalog } from '../../services/categoriesStore';
import {
  EMPTY_PHYSICAL_ADDRESS,
  PhysicalAddressFieldsValue,
  formatCityUf,
  formatFullPhysicalAddress,
  validatePhysicalAddress,
} from '../../utils/cepLookup';
import { buildFriendlyBusinessUrl } from '../../utils/businessUrl';

export interface RegisteredBusinessProfile {
  ownerName: string;
  email: string;
  businessName: string;
  category: string;
  subcategory?: string;
  document: string;
  cityRegion: string;
  uf?: string;
  neighborhood?: string;
  cep?: string;
  address: string;
  whatsapp: string;
  openingHours: string;
  description: string;
  createdAt: string;
}

export interface FirstAdDraftPayload {
  title: string;
  category: string;
  subcategory?: string;
  price: string;
  description: string;
}

interface RegisterBusinessModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDraft?: {
    businessName?: string;
    whatsapp?: string;
  } | null;
  onCompleteRegistration?: (
    profile: RegisteredBusinessProfile,
    firstAd?: FirstAdDraftPayload
  ) => void;
}

export const RegisterBusinessModal: React.FC<RegisterBusinessModalProps> = ({
  isOpen,
  onClose,
  initialDraft,
  onCompleteRegistration,
}) => {
  const { categories: liveCategoriesCatalog, categoryNames } = useCategoriesCatalog();

  // Step 1: Essential Fast-Start (Business Name, WhatsApp, Physical Address via CEP, Email)
  // Step 2: Category + Live 1st Ad Preview + Optional Details -> 1-Click Publish
  // Step 3: Live Confirmation with Instant Link Copy & Direct Panel Handoff
  const [step, setStep] = useState<'entry' | 'company_form' | 'completed'>('entry');

  // Step 1 fields
  const [businessName, setBusinessName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [physicalAddress, setPhysicalAddress] =
    useState<PhysicalAddressFieldsValue>(EMPTY_PHYSICAL_ADDRESS);
  const [email, setEmail] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [step1Error, setStep1Error] = useState('');

  // Step 2 fields
  const [category, setCategory] = useState(
    () => categoryNames[0] || 'Restaurantes & Gastronomia'
  );
  const [subcategory, setSubcategory] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adTitleEdited, setAdTitleEdited] = useState(false);
  const [adOffer, setAdOffer] = useState('Orçamento Rápido no WhatsApp');
  const [description, setDescription] = useState('');
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [document, setDocument] = useState('');
  const [openingHours, setOpeningHours] = useState(
    'Seg a Sex: 08h às 18h | Sáb: 09h às 13h'
  );
  const [step2Error, setStep2Error] = useState('');

  // Step 3 state
  const [savedProfile, setSavedProfile] =
    useState<RegisteredBusinessProfile | null>(null);
  const [publishedAd, setPublishedAd] = useState<FirstAdDraftPayload | null>(
    null
  );
  const [copiedLink, setCopiedLink] = useState(false);

  const cityRegion = useMemo(
    () => formatCityUf(physicalAddress.cidade, physicalAddress.uf),
    [physicalAddress.cidade, physicalAddress.uf]
  );

  const selectedCategoryMeta = useMemo(
    () => liveCategoriesCatalog.find((c) => c.name === category) || liveCategoriesCatalog[0],
    [liveCategoriesCatalog, category]
  );
  const availableSubcategories = selectedCategoryMeta?.subcategories || [];
  const selectedSubcategoryMeta = availableSubcategories.find(
    (s) => s.name === subcategory
  );

  // Keep category & subcategory valid when catalog changes
  useEffect(() => {
    if (categoryNames.length > 0 && !categoryNames.includes(category)) {
      setCategory(categoryNames[0]);
    }
  }, [categoryNames, category]);

  useEffect(() => {
    if (availableSubcategories.length === 0) {
      if (subcategory) setSubcategory('');
      return;
    }
    const stillValid = availableSubcategories.some((s) => s.name === subcategory);
    if (!stillValid) {
      setSubcategory(availableSubcategories[0].name);
    }
  }, [availableSubcategories, subcategory]);

  // Reset / hydrate prefill when modal opens
  useEffect(() => {
    if (isOpen) {
      setStep('entry');
      setStep1Error('');
      setStep2Error('');
      setShowOptionalDetails(false);
      setAdTitleEdited(false);
      setCopiedLink(false);
      if (initialDraft?.businessName) {
        setBusinessName(initialDraft.businessName);
      }
      if (initialDraft?.whatsapp) {
        setWhatsapp(initialDraft.whatsapp);
      }
    }
  }, [isOpen, initialDraft]);

  // Auto-generate crisp Amazon-ready Ad Title unless merchant manually customized it
  const suggestedAdTitle = useMemo(() => {
    const baseName = businessName.trim() || 'Sua Empresa';
    const specialty = subcategory || category;
    const region = cityRegion.trim();
    return region
      ? `${baseName} · ${specialty} em ${region}`
      : `${baseName} · ${specialty}`;
  }, [businessName, subcategory, category, cityRegion]);

  useEffect(() => {
    if (!adTitleEdited) {
      setAdTitle(suggestedAdTitle);
    }
  }, [suggestedAdTitle, adTitleEdited]);

  const effectiveDescription = useMemo(() => {
    if (description.trim()) return description.trim();
    const baseName = businessName.trim() || 'Nossa empresa';
    const specialty = subcategory || category;
    const region = cityRegion.trim() || 'todo o Brasil';
    return `${baseName} — Atendimento especializado em ${specialty} para ${region}. Fale direto no WhatsApp e solicite seu orçamento.`;
  }, [description, businessName, subcategory, category, cityRegion]);

  if (!isOpen) return null;

  const handleEntrySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedBiz = businessName.trim();
    const trimmedWhatsapp = whatsapp.trim();
    const trimmedEmail = email.trim();

    if (!trimmedBiz) {
      setStep1Error('Informe o nome do seu negócio para continuar.');
      return;
    }
    if (!trimmedWhatsapp) {
      setStep1Error('Informe o WhatsApp para receber contatos dos clientes.');
      return;
    }
    const addrErr = validatePhysicalAddress(physicalAddress);
    if (addrErr) {
      setStep1Error(addrErr);
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setStep1Error('Informe um e-mail válido para alertas de clientes.');
      return;
    }

    setStep1Error('');
    const currentPrefs = getOwnerEmailPreferences();
    saveOwnerEmailPreferences({
      ...currentPrefs,
      ownerEmail: trimmedEmail,
    });

    setStep('company_form');
  };

  const handlePublishFirstAd = (e: React.FormEvent) => {
    e.preventDefault();
    const addrErr = validatePhysicalAddress(physicalAddress);
    if (!businessName.trim() || !whatsapp.trim() || addrErr) {
      setStep2Error(addrErr || 'Verifique nome do negócio, WhatsApp e endereço físico.');
      return;
    }

    setStep2Error('');
    const derivedOwner =
      ownerName.trim() ||
      email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() ||
      businessName.trim();

    const cityResolved = formatCityUf(physicalAddress.cidade, physicalAddress.uf);
    const neighborhoodResolved = physicalAddress.bairro.trim();
    const fullAddressResolved = formatFullPhysicalAddress(physicalAddress);

    const profile: RegisteredBusinessProfile = {
      ownerName: derivedOwner,
      email: email.trim(),
      businessName: businessName.trim(),
      category,
      subcategory: subcategory || undefined,
      document: document.trim(),
      cityRegion: cityResolved,
      uf: physicalAddress.uf.trim().toUpperCase(),
      neighborhood: neighborhoodResolved,
      cep: physicalAddress.cep.trim(),
      address: fullAddressResolved,
      whatsapp: whatsapp.trim(),
      openingHours: openingHours.trim(),
      description: effectiveDescription,
      createdAt: new Date().toISOString(),
    };

    const firstAdPayload: FirstAdDraftPayload = {
      title: adTitle.trim() || suggestedAdTitle,
      category,
      subcategory: subcategory || undefined,
      price: adOffer.trim() || 'Atendimento via WhatsApp',
      description: effectiveDescription,
    };

    try {
      localStorage.setItem(
        'guiaponto_registered_business',
        JSON.stringify(profile)
      );
      localStorage.setItem(
        'guiaponto_first_ad',
        JSON.stringify(firstAdPayload)
      );
    } catch {
      // Ignore storage error
    }

    void (async () => {
      try {
        const createdBusinessId = await saveBusinessToFirestore({
          name: profile.businessName,
          category: profile.category,
          subcategory: profile.subcategory,
          description: profile.description,
          city: cityResolved,
          neighborhood: neighborhoodResolved,
          address: profile.address,
          whatsapp: profile.whatsapp,
          openingHours: profile.openingHours,
          document: profile.document,
          email: profile.email,
        });

        await saveAdToFirestore({
          businessId: createdBusinessId || undefined,
          businessName: profile.businessName,
          title: firstAdPayload.title,
          category: firstAdPayload.category,
          subcategory: firstAdPayload.subcategory,
          price: firstAdPayload.price,
          description: firstAdPayload.description,
          city: cityResolved,
          whatsapp: profile.whatsapp,
          status: 'Ativo',
          featured: false,
        });
      } catch (err) {
        console.error('Erro ao salvar negócio e anúncio no Firestore:', err);
      }
    })();

    setSavedProfile(profile);
    setPublishedAd(firstAdPayload);
    setStep('completed');
  };

  const handleGoToDashboard = () => {
    if (savedProfile && onCompleteRegistration) {
      onCompleteRegistration(savedProfile, publishedAd || undefined);
    }
    onClose();
  };

  const publicAdUrl = savedProfile
    ? buildFriendlyBusinessUrl(
        {
          city: savedProfile.cityRegion,
          category: savedProfile.category,
          subcategory: savedProfile.subcategory,
          name: savedProfile.businessName,
        },
        typeof window !== 'undefined'
          ? window.location.origin
          : 'https://www.guiaponto.com.br'
      )
    : '';

  const handleCopyAdUrl = () => {
    if (!publicAdUrl) return;
    navigator.clipboard?.writeText(publicAdUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-100 overflow-hidden max-h-[92dvh] my-auto flex flex-col">
        {/* Top Progress Header */}
        <div className="bg-slate-900 text-white px-4 sm:px-6 py-4 flex items-center justify-between gap-2 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#FE3A18] flex items-center justify-center text-white shrink-0 shadow-sm">
              {step === 'completed' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Building2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-orange-400">
                {step === 'entry'
                  ? 'Passo 1 de 2 · Dados Essenciais'
                  : step === 'company_form'
                  ? 'Passo 2 de 2 · Revisar & Publicar Anúncio'
                  : 'Anúncio Ativo no Guiaponto'}
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white leading-tight mt-0.5 truncate">
                {step === 'entry'
                  ? 'Cadastrar Negócio gratuitamente'
                  : step === 'company_form'
                  ? 'Confirme a categoria e publique em 1 clique'
                  : 'Seu 1º anúncio já está no ar!'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors shrink-0 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean Progress Bar */}
        <div className="bg-slate-50 px-4 sm:px-6 py-2.5 border-b border-slate-200/80 flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                step === 'entry'
                  ? 'bg-[#FE3A18] text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {step === 'entry' ? '1' : '✓'}
            </span>
            <span
              className={`text-xs font-bold ${
                step === 'entry' ? 'text-slate-900' : 'text-emerald-700'
              }`}
            >
              Negócio
            </span>
          </div>

          <div className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                step === 'entry'
                  ? 'w-1/2 bg-[#FE3A18]'
                  : step === 'company_form'
                  ? 'w-5/6 bg-[#FE3A18]'
                  : 'w-full bg-emerald-500'
              }`}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                step === 'company_form'
                  ? 'bg-[#FE3A18] text-white'
                  : step === 'completed'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200 text-slate-500'
              }`}
            >
              {step === 'completed' ? '✓' : '2'}
            </span>
            <span
              className={`text-xs font-bold ${
                step === 'company_form'
                  ? 'text-slate-900'
                  : step === 'completed'
                  ? 'text-emerald-700'
                  : 'text-slate-500'
              }`}
            >
              Publicar Anúncio
            </span>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-7 overflow-y-auto flex-1">
          {/* STEP 1: ESSENTIAL 4-FIELD ENTRY */}
          {step === 'entry' && (
            <form onSubmit={handleEntrySubmit} className="space-y-4">
              <p className="text-xs sm:text-sm text-slate-600">
                Preencha o básico abaixo. No próximo passo, já montamos a prévia do seu 1º anúncio pronta para publicar em 1 clique.
              </p>

              {step1Error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                  {step1Error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Nome do Negócio *
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoFocus={!businessName}
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Ex: Padaria Real, Clínica Vida, Oficina Silva..."
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white text-slate-900 font-medium text-sm focus:ring-2 focus:ring-[#FE3A18] focus:border-[#FE3A18] outline-none transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    WhatsApp para Clientes *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value)}
                      placeholder="(11) 99999-9999"
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white text-slate-900 font-medium text-sm focus:ring-2 focus:ring-[#FE3A18] focus:border-[#FE3A18] outline-none transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    E-mail para Alertas de Clientes *
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Ex: contato@seunegocio.com.br"
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white text-slate-900 font-medium text-sm focus:ring-2 focus:ring-[#FE3A18] focus:border-[#FE3A18] outline-none transition-all"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <CepAddressFields
                    value={physicalAddress}
                    onChange={setPhysicalAddress}
                    compact
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  className="w-full py-3.5 px-6 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white font-extrabold text-sm shadow-lg shadow-[#FE3A18]/25 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <span>Continuar e Ver Prévia do Anúncio</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-1 text-xs text-slate-500">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  100% gratuito · Sem cartão de crédito
                </span>
              </div>
            </form>
          )}

          {/* STEP 2: CATEGORY + INSTANT 1ST AD REVIEW + 1-CLICK PUBLISH */}
          {step === 'company_form' && (
            <form onSubmit={handlePublishFirstAd} className="space-y-5">
              {/* Compact Identity Summary Bar */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-extrabold text-slate-900">{businessName}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-600">{cityRegion}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-emerald-700 font-semibold">{whatsapp}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep('entry')}
                  className="text-xs font-bold text-[#FE3A18] hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Alterar
                </button>
              </div>

              {step2Error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                  {step2Error}
                </div>
              )}

              {/* Category & Specialty */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      Categoria *
                    </label>
                  </div>
                  <div className="relative">
                    <Briefcase className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <select
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                      }}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-slate-900 font-medium text-sm focus:ring-2 focus:ring-[#FE3A18] focus:border-[#FE3A18] outline-none bg-white"
                    >
                      {categoryNames.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedCategoryMeta && (
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                      {selectedCategoryMeta.shortDescription}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Especialidade ({availableSubcategories.length})
                  </label>
                  <select
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                    disabled={availableSubcategories.length === 0}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 font-medium text-sm focus:ring-2 focus:ring-[#FE3A18] focus:border-[#FE3A18] outline-none bg-white disabled:bg-slate-100"
                  >
                    {availableSubcategories.map((sub) => (
                      <option key={sub.id} value={sub.name}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                  {selectedSubcategoryMeta && (
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                      {selectedSubcategoryMeta.shortDescription}
                    </p>
                  )}
                </div>
              </div>

              {/* Simple Manual 1st Ad Preview (Free Plan — No AI) */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#FE3A18]" />
                    Seu 1º Anúncio Simples (Plano Gratuito · Sem IA)
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    Criação manual · 1 anúncio ativo grátis
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Título do Anúncio
                  </label>
                  <input
                    type="text"
                    value={adTitle}
                    onChange={(e) => {
                      setAdTitle(e.target.value);
                      setAdTitleEdited(true);
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-bold text-sm focus:ring-2 focus:ring-[#FE3A18] outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Oferta / Chamada Principal
                    </label>
                    <div className="relative">
                      <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={adOffer}
                        onChange={(e) => setAdOffer(e.target.value)}
                        placeholder="Ex: Avaliação Grátis, A partir de R$ 49"
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-medium text-xs sm:text-sm focus:ring-2 focus:ring-[#FE3A18] outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex items-end">
                    <div className="w-full px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="truncate">Botão WhatsApp: {whatsapp}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Descrição simples do que você oferece (opcional)
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={effectiveDescription}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-medium text-xs sm:text-sm focus:ring-2 focus:ring-[#FE3A18] outline-none resize-none"
                  />
                </div>
              </div>

              {/* Progressive Disclosure for Optional Details */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowOptionalDetails((prev) => !prev)}
                  className="w-full px-4 py-2.5 bg-white hover:bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer transition-colors"
                >
                  <span>
                    Adicionar horário, responsável ou CNPJ (opcional)
                  </span>
                  {showOptionalDetails ? (
                    <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                </button>

                {showOptionalDetails && (
                  <div className="p-4 bg-slate-50/70 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Seu Nome (opcional)
                      </label>
                      <input
                        type="text"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="Ex: Alexandre Oliveira"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-[#FE3A18]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        CNPJ (opcional no plano gratuito)
                      </label>
                      <div className="relative">
                        <FileText className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={document}
                          onChange={(e) => setDocument(formatCnpj(e.target.value))}
                          maxLength={18}
                          placeholder="00.000.000/0001-00"
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-[#FE3A18]"
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Horário de Atendimento
                      </label>
                      <div className="relative">
                        <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={openingHours}
                          onChange={(e) => setOpeningHours(e.target.value)}
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-[#FE3A18]"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Single Dominant 1-Click Publish Action */}
              <div className="pt-1 flex flex-col sm:flex-row items-center gap-3">
                <button
                  type="button"
                  onClick={() => setStep('entry')}
                  className="w-full sm:w-auto px-5 py-3.5 rounded-xl border border-slate-300 text-slate-700 font-bold text-sm hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  className="w-full sm:flex-1 py-3.5 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Publicar Meu 1º Anúncio Grátis Agora</span>
                </button>
              </div>
            </form>
          )}

          {/* STEP 3: PUBLISHED CONFIRMATION & 1-CLICK SHARE / MANAGE */}
          {step === 'completed' && savedProfile && publishedAd && (
            <div className="text-center space-y-5 py-2">
              <div className="w-16 h-16 rounded-2xl bg-emerald-100 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-9 h-9" />
              </div>

              <div>
                <h4 className="text-2xl font-extrabold text-slate-900">
                  Primeiro anúncio publicado!
                </h4>
                <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
                  A vitrine de <strong>{savedProfile.businessName}</strong> já está ativa em{' '}
                  <strong>{savedProfile.cityRegion}</strong> e os contatos vão direto para{' '}
                  <strong>{savedProfile.whatsapp}</strong>.
                </p>
              </div>

              {/* Quick Ad Summary + 1-Click Share */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left space-y-3 text-xs">
                <div>
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Anúncio Publicado
                  </span>
                  <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                    {publishedAd.title}
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    {publishedAd.category}
                    {savedProfile.subcategory ? ` · ${savedProfile.subcategory}` : ''} ·{' '}
                    <span className="font-semibold text-emerald-700">{publishedAd.price}</span>
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-600 truncate">
                    {publicAdUrl}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAdUrl}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-[#FE3A18] text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#FE3A18]" />
                    <span>{copiedLink ? 'Link Copiado!' : 'Copiar Link'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-5 py-3.5 rounded-xl border border-slate-300 text-slate-700 font-bold text-sm hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Voltar ao Guia
                </button>
                <button
                  type="button"
                  onClick={handleGoToDashboard}
                  className="w-full sm:flex-1 py-3.5 px-6 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <LayoutDashboard className="w-4 h-4 text-orange-400" />
                  <span>Gerenciar Meu Anúncio no Painel</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
