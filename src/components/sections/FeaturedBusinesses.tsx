/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useMemo, useEffect } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import {
  Star,
  MapPin,
  MessageSquare,
  Sparkles,
  Building2,
  ArrowRight,
  LocateFixed,
  Navigation,
  ShieldCheck,
  Loader2,
  Compass,
  Search,
  X,
  RefreshCw
} from 'lucide-react';
import {
  SOROCABA_REGIONAL_HUBS,
  calculateHaversineDistanceKm,
  estimateTravelTimeMinutes,
  SorocabaHubPoint
} from '../../utils/sorocabaGeolocation';
import { useSorocabaGeolocationCenter } from '../../hooks/useSorocabaGeolocationCenter';
import { queryActiveBusinessesPaginated } from '../../services/firestoreSyncService';
import { BRAZIL_UFS, type DirectoryBusiness } from '../../data/directoryBusinessesData';
import {
  useCategoriesCatalog,
  resolveDynamicCategoryMatch
} from '../../services/categoriesStore';

function normalizeShowcaseSearch(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

interface FeaturedBusinessItem {
  id: string | number;
  name: string;
  category: string;
  rating: number;
  reviews: number;
  location: string;
  lat: number;
  lng: number;
  image: string;
  whatsapp: string;
  tags: string[];
  featured: boolean;
  verified?: boolean;
  directoryBusiness?: DirectoryBusiness;
}

interface FeaturedBusinessWithDistance extends FeaturedBusinessItem {
  distanceKm: number;
}

interface FeaturedBusinessesProps {
  onContactWhatsApp: (businessName: string, whatsapp?: string, businessId?: string) => void;
  onOpenDirectory?: (category?: string, search?: string, city?: string, uf?: string) => void;
  onOpenBusinessLanding?: (businessId: string, adminMode?: boolean) => void;
  onOpenBusinessObject?: (business: DirectoryBusiness, adminMode?: boolean) => void;
  onOpenRegisterModal?: () => void;
}

const FEATURED_SKELETON_COUNT = 6;


function resolveCoordinatesForBusiness(biz: DirectoryBusiness): { lat: number; lng: number } {
  const haystack = `${biz.neighborhood || ''} ${biz.city || ''} ${biz.location || ''}`.toLowerCase();
  const matchedHub = SOROCABA_REGIONAL_HUBS.find(
    (hub) =>
      haystack.includes(hub.name.toLowerCase()) ||
      haystack.includes(hub.neighborhood.toLowerCase()) ||
      haystack.includes(hub.city.toLowerCase())
  );
  if (matchedHub) {
    return { lat: matchedHub.lat, lng: matchedHub.lng };
  }
  return { lat: -23.5015, lng: -47.4526 };
}

function mapDirectoryBusinessToFeaturedItem(biz: DirectoryBusiness): FeaturedBusinessItem {
  const coords = resolveCoordinatesForBusiness(biz);
  return {
    id: biz.id,
    name: biz.name,
    category: biz.category,
    rating: biz.rating || 5.0,
    reviews: biz.reviewsCount || 0,
    location: biz.location || `${biz.city}, ${biz.state} - ${biz.neighborhood}`,
    lat: coords.lat,
    lng: coords.lng,
    image: biz.image,
    whatsapp: biz.whatsapp,
    tags: biz.tags && biz.tags.length > 0 ? biz.tags.slice(0, 3) : ['Atendimento Local', 'WhatsApp Direto'],
    featured: Boolean(biz.featured),
    verified: Boolean(biz.verified),
    directoryBusiness: biz,
  };
}

function BusinessCardSkeleton({ showLandingButton }: { showLandingButton: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="rounded-3xl bg-white border border-slate-200/85 shadow-sm overflow-hidden flex flex-col justify-between"
    >
      <div>
        {/* Image Header Skeleton (exact h-56 match) */}
        <div className="relative h-56 overflow-hidden gp-skeleton">
          {/* Left-edge badge placeholders */}
          <div className="absolute top-3.5 left-0 flex flex-col items-start gap-2">
            <div className="h-6 w-28 rounded-r-lg gp-skeleton-dark" />
            <div className="h-6 w-36 rounded-r-lg gp-skeleton-dark" />
          </div>

          {/* Bottom Strip: Category + Proximity + Star Rating */}
          <div className="absolute bottom-3.5 left-4 right-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="h-6 w-32 rounded-lg gp-skeleton-dark" />
              <div className="h-6 w-16 rounded-lg gp-skeleton-dark" />
            </div>
            <div className="h-6 w-16 rounded-lg gp-skeleton-dark shrink-0" />
          </div>
        </div>

        {/* Content Area Skeleton */}
        <div className="p-6">
          {/* Title */}
          <div className="h-6 w-4/5 rounded-lg gp-skeleton mb-2.5" />

          {/* Perceived-Value Authority Sub-Strip */}
          <div className="h-5 w-52 rounded-md gp-skeleton mb-3.5" />

          {/* Location + Travel Time Row */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="h-4 w-44 rounded-md gp-skeleton" />
            <div className="h-5 w-20 rounded-md gp-skeleton shrink-0" />
          </div>

          {/* Tags */}
          <div className="flex flex-wrap gap-1.5 mb-6">
            <div className="h-6 w-20 rounded-md gp-skeleton" />
            <div className="h-6 w-28 rounded-md gp-skeleton" />
            <div className="h-6 w-24 rounded-md gp-skeleton" />
          </div>
        </div>
      </div>

      {/* Action Footer Skeleton */}
      <div className="p-5 sm:p-6 pt-0 space-y-2">
        {showLandingButton && <div className="h-10 w-full rounded-xl gp-skeleton" />}
        <div className="h-11 w-full rounded-xl gp-skeleton" />
      </div>
    </div>
  );
}

function BusinessCard({
  biz,
  onContactWhatsApp,
  onOpenBusinessLanding,
  onOpenBusinessObject
}: {
  biz: FeaturedBusinessWithDistance;
  index: number;
  onContactWhatsApp: (name: string, whatsapp?: string, businessId?: string) => void;
  onOpenBusinessLanding?: (businessId: string, adminMode?: boolean) => void;
  onOpenBusinessObject?: (business: DirectoryBusiness, adminMode?: boolean) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: cardRef,
    offset: ["start 0.95", "start 0.65"]
  });

  const opacity = useTransform(scrollYProgress, [0, 1], [0.2, 1]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.88, 1]);
  const y = useTransform(scrollYProgress, [0, 1], [50, 0]);

  const handleOpenLanding = () => {
    if (biz.directoryBusiness && onOpenBusinessObject) {
      onOpenBusinessObject(biz.directoryBusiness, false);
      return;
    }
    if (onOpenBusinessLanding) {
      const normalizedId = String(biz.id).startsWith('b') ? String(biz.id) : `b${biz.id}`;
      onOpenBusinessLanding(normalizedId, false);
    }
  };

  const canOpenLanding = Boolean(
    (biz.directoryBusiness && onOpenBusinessObject) || onOpenBusinessLanding
  );

  return (
    <motion.div
      ref={cardRef}
      style={{ opacity, scale, y }}
      className={`gp-business-card group flex flex-col justify-between ${
        biz.featured ? 'gp-business-card--featured' : ''
      }`}
    >
      {/* Top-Right Diagonal CSS Corner Ribbon (Featured PRO vs Verified) */}
      <div className="gp-corner-ribbon-box" aria-hidden="true">
        {biz.featured ? (
          <div className="gp-corner-ribbon gp-corner-ribbon--featured">
            ★ Destaque
          </div>
        ) : (
          <div className="gp-corner-ribbon gp-corner-ribbon--verified">
            ✓ Verificado
          </div>
        )}
      </div>

      <div>
        {/* Image & CSS Flag Ribbons */}
        <div className="relative h-56 overflow-hidden bg-slate-100">
          <img
            src={biz.image}
            alt={biz.name}
            loading="lazy"
            decoding="async"
            width={800}
            height={560}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-900/15 to-transparent" />

          {/* Left-Edge CSS 3D Flag Ribbons with V-Notch Tail & Shimmer */}
          <div className="absolute top-3.5 left-0 flex flex-col items-start gap-1.5 z-10">
            {biz.featured && (
              <span className="gp-flag-ribbon gp-flag-ribbon--featured">
                <Sparkles className="w-3 h-3 text-amber-200 shrink-0" />
                <span>Destaque Pro</span>
              </span>
            )}
            <span className="gp-flag-ribbon gp-flag-ribbon--verified">
              <ShieldCheck className="w-3 h-3 text-emerald-100 shrink-0" />
              <span>Verificado Brasil</span>
            </span>
          </div>

          {/* Bottom Strip: Category + Proximity + Star Rating */}
          <div className="absolute bottom-3.5 left-4 right-4 flex items-center justify-between gap-2 text-white z-10">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md truncate">
                {biz.category}
              </span>
              <span className="bg-slate-950/85 backdrop-blur-md text-emerald-300 border border-emerald-500/35 text-[11px] font-black px-2 py-0.5 rounded-lg shadow flex items-center gap-1 shrink-0">
                <Navigation className="w-3 h-3 text-emerald-400" />
                <span>{biz.distanceKm.toFixed(1)} km</span>
              </span>
            </div>

            <div className="flex items-center gap-1 bg-amber-500 text-white px-2.5 py-1 rounded-lg text-xs font-bold shadow shrink-0">
              <Star className="w-3.5 h-3.5 fill-white" />
              <span>{biz.rating.toFixed(1)}</span>
              <span className="opacity-85 text-[10px]">({biz.reviews})</span>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-6">
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <h3
              onClick={handleOpenLanding}
              className="text-xl font-bold text-slate-900 group-hover:text-[#FE3A18] transition-colors cursor-pointer leading-snug"
            >
              {biz.name}
            </h3>
          </div>

          {/* Perceived-Value Authority Sub-Strip */}
          <div className="flex items-center gap-2 mb-3">
            {biz.featured ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#FE3A18] bg-orange-50 border border-[#FE3A18]/20 px-2.5 py-0.5 rounded-md">
                <Sparkles className="w-3 h-3 text-[#FE3A18]" />
                Vitrine Patrocinada · Prioridade no Topo
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
                <ShieldCheck className="w-3 h-3 text-emerald-600" />
                Empresa Auditada pelo Guiaponto
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-4">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <MapPin className="w-4 h-4 text-[#FE3A18] shrink-0" />
              <span className="truncate">{biz.location}</span>
            </div>
            <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap">
              ~{estimateTravelTimeMinutes(biz.distanceKm)} min daqui
            </span>
          </div>

          {/* Tags */}
          <div className="flex flex-wrap gap-1.5 mb-6">
            {biz.tags.map((tag: string, i: number) => (
              <span key={i} className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-slate-100 text-slate-600">
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="p-5 sm:p-6 pt-0 space-y-2">
        {canOpenLanding && (
          <button
            type="button"
            onClick={handleOpenLanding}
            className="gp-lift-interactive w-full py-2.5 px-3 sm:px-4 rounded-xl bg-slate-900 hover:bg-[#FE3A18] text-white font-semibold text-xs flex items-center justify-center gap-2 text-center cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            <span>Ver Landing Page Completa da Empresa</span>
          </button>
        )}
        <button
          onClick={() =>
            onContactWhatsApp(
              biz.name,
              biz.whatsapp,
              biz.directoryBusiness?.id ||
                (String(biz.id).startsWith('b') ? String(biz.id) : `b${biz.id}`)
            )
          }
          className="gp-lift-interactive w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-sm shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/30 flex items-center justify-center gap-2 group/btn cursor-pointer"
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span>Contato Direto via WhatsApp</span>
        </button>
      </div>
    </motion.div>
  );
}

export function FeaturedBusinesses({
  onContactWhatsApp,
  onOpenDirectory,
  onOpenBusinessLanding,
  onOpenBusinessObject,
  onOpenRegisterModal
}: FeaturedBusinessesProps) {
  const { categories: liveCategoriesCatalog, categoryNames: liveCategoryNames } =
    useCategoriesCatalog();
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [cityQuery, setCityQuery] = useState('');
  const [selectedUf, setSelectedUf] = useState('TODOS');
  const [sortByProximity, setSortByProximity] = useState<boolean>(true);
  const [firestoreBusinesses, setFirestoreBusinesses] = useState<FeaturedBusinessItem[]>([]);
  const [isLoadingFirestore, setIsLoadingFirestore] = useState<boolean>(true);

  const {
    userCoords,
    activeHubId,
    isLocating: isLocatingGps,
    statusMessage: gpsFeedback,
    selectHub,
    refreshGpsWithSorocabaLock
  } = useSorocabaGeolocationCenter({
    autoDetectOnMount: true,
    defaultHubId: 'sao-paulo',
    enforceRegionLock: false
  });
  const userOrigin = {
    lat: userCoords.lat,
    lng: userCoords.lng,
    label: userCoords.label,
    isGps: userCoords.isGpsActive
  };

  // Load active businesses from Cloud Firestore whenever the category filter changes
  useEffect(() => {
    let cancelled = false;
    setIsLoadingFirestore(true);

    const fetchFeaturedFromFirestore = async () => {
      try {
        const result = await queryActiveBusinessesPaginated({
          category: selectedCategory,
          sortBy: 'relevance',
          pageSize: 36,
          cursor: null
        });
        if (cancelled) return;
        setFirestoreBusinesses(result.items.map(mapDirectoryBusinessToFeaturedItem));
      } catch {
        if (!cancelled) {
          setFirestoreBusinesses([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingFirestore(false);
        }
      }
    };

    void fetchFeaturedFromFirestore();

    return () => {
      cancelled = true;
    };
  }, [selectedCategory]);

  const handleUseBrowserGps = async () => {
    await refreshGpsWithSorocabaLock();
    setSortByProximity(true);
  };

  const handleSelectHub = (hub: SorocabaHubPoint) => {
    selectHub(hub);
    setSortByProximity(true);
  };

  const categories = ['Todos', 'Restaurantes & Gastronomia', 'Casa de Repouso & Cuidado', 'Imobiliárias & Arquitetura', 'Saúde & Estética'];

  const hasActiveSearchFilters = Boolean(
    searchQuery.trim() ||
    cityQuery.trim() ||
    selectedUf !== 'TODOS' ||
    selectedCategory !== 'Todos'
  );

  const citySuggestions = useMemo(() => {
    const cities = new Set<string>([
      'São Paulo',
      'Rio de Janeiro',
      'Belo Horizonte',
      'Curitiba',
      'Porto Alegre',
      'Brasília',
      'Salvador',
      'Fortaleza',
      'Recife',
      'Florianópolis',
      'Goiânia',
      'Campinas',
      'Sorocaba',
      'Ribeirão Preto',
      'Manaus',
      'Vitória',
    ]);
    for (const item of firestoreBusinesses) {
      const c = item.directoryBusiness?.city?.trim();
      if (c && c.toLowerCase() !== 'brasil') {
        cities.add(c);
      }
    }
    return Array.from(cities).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [firestoreBusinesses]);

  const filteredBusinesses = useMemo<FeaturedBusinessWithDistance[]>(() => {
    const merged: FeaturedBusinessItem[] = [];
    const seenIds = new Set<string>();
    const seenNameKeys = new Set<string>();

    // Show only real active businesses fetched from Cloud Firestore (deduplicated by ID and normalized name)
    firestoreBusinesses.forEach((item) => {
      const idKey = String(item.id);
      const nameKey = normalizeShowcaseSearch(item.name);
      if (seenIds.has(idKey)) return;
      if (nameKey && seenNameKeys.has(nameKey)) return;
      seenIds.add(idKey);
      if (nameKey) seenNameKeys.add(nameKey);
      merged.push(item);
    });

    const normQuery = normalizeShowcaseSearch(searchQuery);
    const normCity = normalizeShowcaseSearch(cityQuery);
    const targetUf = selectedUf.toUpperCase();

    const matched = merged.filter((item) => {
      const biz = item.directoryBusiness;

      if (selectedCategory !== 'Todos' && biz) {
        const matchesCat = resolveDynamicCategoryMatch(
          biz,
          selectedCategory,
          'Todas',
          liveCategoriesCatalog
        );
        if (!matchesCat) return false;
      }

      if (normQuery) {
        const haystack = normalizeShowcaseSearch(
          [
            item.name,
            item.category,
            biz?.subcategory,
            biz?.description,
            item.location,
            biz?.city,
            biz?.neighborhood,
            biz?.state,
            ...(item.tags || []),
          ]
            .filter(Boolean)
            .join(' ')
        );
        if (!haystack.includes(normQuery)) return false;
      }

      if (normCity) {
        const cityHaystack = normalizeShowcaseSearch(
          [biz?.city, biz?.neighborhood, item.location, biz?.address]
            .filter(Boolean)
            .join(' ')
        );
        if (!cityHaystack.includes(normCity)) return false;
      }

      if (targetUf && targetUf !== 'TODOS') {
        const bizState = (biz?.state || '').toUpperCase();
        const locUpper = `${item.location || ''} ${biz?.address || ''}`.toUpperCase();
        const matchesUf =
          bizState === targetUf ||
          locUpper.includes(`- ${targetUf}`) ||
          locUpper.includes(`, ${targetUf}`) ||
          locUpper.includes(`/${targetUf}`);
        if (!matchesUf) return false;
      }

      return true;
    });

    const withDistance = matched.slice(0, hasActiveSearchFilters ? 12 : FEATURED_SKELETON_COUNT).map((b) => ({
      ...b,
      distanceKm: Math.max(0.2, calculateHaversineDistanceKm(userOrigin.lat, userOrigin.lng, b.lat, b.lng))
    }));

    if (sortByProximity) {
      return [...withDistance].sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return withDistance;
  }, [
    firestoreBusinesses,
    userOrigin.lat,
    userOrigin.lng,
    sortByProximity,
    searchQuery,
    cityQuery,
    selectedUf,
    selectedCategory,
    liveCategoriesCatalog,
    hasActiveSearchFilters,
  ]);

  const handleClearShowcaseFilters = () => {
    setSearchQuery('');
    setCityQuery('');
    setSelectedUf('TODOS');
    setSelectedCategory('Todos');
  };

  const handleShowcaseSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (onOpenDirectory && filteredBusinesses.length === 0 && hasActiveSearchFilters) {
      onOpenDirectory(
        selectedCategory !== 'Todos' ? selectedCategory : 'Todos',
        searchQuery.trim(),
        cityQuery.trim(),
        selectedUf
      );
    }
  };

  return (
    <section id="destaques" className="py-24 bg-slate-50 relative overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-8 gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FE3A18]/10 text-[#FE3A18] text-xs font-semibold mb-3">
              <Sparkles className="w-4 h-4 text-[#FE3A18]" />
              <span>Vitrine Nacional • Todo o Brasil</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900">
              Sugestões de Negócios em Todo o Brasil
            </h2>
            <p className="text-slate-600 mt-2 text-base">
              Ative sua localização automática para ordenar as sugestões pela distância real até você ou busque por qualquer cidade e estado do país.
            </p>
          </div>

          {/* Category Filter Tabs */}
          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`gp-lift-interactive px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#FE3A18] text-white shadow-md shadow-[#FE3A18]/20'
                    : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Structured Search Bar for Vitrine Nacional (Nome, Tipo de Negócio, Cidade, Estado) */}
        <form
          onSubmit={handleShowcaseSearchSubmit}
          role="search"
          aria-label="Pesquisar na vitrine de negócios"
          className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-xs mb-6 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-2 lg:col-span-4 min-w-0">
              <label
                htmlFor="vitrine-search-name"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Nome do negócio ou serviço
              </label>
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                <input
                  id="vitrine-search-name"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ex.: restaurante, clínica, eletricista ou nome..."
                  className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Limpar busca por nome"
                    className="absolute right-2.5 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="lg:col-span-3 min-w-0">
              <label
                htmlFor="vitrine-search-category"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Tipo de negócio
              </label>
              <select
                id="vitrine-search-category"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none cursor-pointer transition-colors"
              >
                <option value="Todos">Todos os tipos</option>
                {liveCategoryNames.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2 min-w-0">
              <label
                htmlFor="vitrine-search-city"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Cidade
              </label>
              <div className="relative flex items-center">
                <MapPin className="w-4 h-4 text-[#FE3A18] absolute left-3 pointer-events-none" />
                <input
                  id="vitrine-search-city"
                  type="text"
                  list="vitrine-city-suggestions"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="Ex.: São Paulo..."
                  className="w-full pl-9 pr-7 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none transition-colors"
                />
                {cityQuery && (
                  <button
                    type="button"
                    onClick={() => setCityQuery('')}
                    aria-label="Limpar cidade"
                    className="absolute right-2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <datalist id="vitrine-city-suggestions">
                {citySuggestions.map((city) => (
                  <option key={city} value={city} />
                ))}
              </datalist>
            </div>

            <div className="lg:col-span-2 min-w-0">
              <label
                htmlFor="vitrine-search-uf"
                className="block text-xs font-semibold text-slate-600 mb-1.5"
              >
                Estado (UF)
              </label>
              <select
                id="vitrine-search-uf"
                value={selectedUf}
                onChange={(e) => setSelectedUf(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none cursor-pointer transition-colors"
              >
                <option value="TODOS">Todos (BR)</option>
                {BRAZIL_UFS.map((st) => (
                  <option key={st.uf} value={st.uf}>
                    {st.uf} — {st.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-1">
              <button
                type="button"
                onClick={() => {
                  if (onOpenDirectory) {
                    onOpenDirectory(
                      selectedCategory !== 'Todos' ? selectedCategory : 'Todos',
                      searchQuery.trim(),
                      cityQuery.trim(),
                      selectedUf
                    );
                  }
                }}
                className="w-full px-4 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e53212] text-white font-bold text-sm transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                title="Pesquisar na vitrine completa"
              >
                <Search className="w-4 h-4 shrink-0" />
                <span className="lg:hidden xl:inline">Buscar</span>
              </button>
            </div>
          </div>

          {hasActiveSearchFilters && (
            <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span className="tabular-nums">
                <strong className="text-slate-900">{filteredBusinesses.length}</strong>{' '}
                {filteredBusinesses.length === 1 ? 'negócio encontrado na vitrine' : 'negócios encontrados na vitrine'}
                {cityQuery.trim() ? ` · Cidade: ${cityQuery.trim()}` : ''}
                {selectedUf !== 'TODOS' ? ` · Estado: ${selectedUf}` : ''}
              </span>
              <div className="flex items-center gap-3">
                {onOpenDirectory && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDirectory(
                        selectedCategory !== 'Todos' ? selectedCategory : 'Todos',
                        searchQuery.trim(),
                        cityQuery.trim(),
                        selectedUf
                      )
                    }
                    className="font-semibold text-slate-800 hover:text-[#FE3A18] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Ver todos os resultados →
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClearShowcaseFilters}
                  className="inline-flex items-center gap-1 font-semibold text-[#FE3A18] hover:text-[#d92f11] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Limpar filtros
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Automatic Geolocation Selector Bar for Featured Suggestions */}
        <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200/80 shadow-sm mb-10 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shrink-0">
                <Compass className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-900">
                    Centralizar Sugestões por Proximidade:
                  </span>
                  <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    {userOrigin.label}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {gpsFeedback || 'Use o GPS do navegador ou selecione um polo comercial no Brasil para recalcular as distâncias.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleUseBrowserGps}
                disabled={isLocatingGps}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm transition-all flex items-center gap-2 cursor-pointer"
              >
                {isLocatingGps ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LocateFixed className="w-4 h-4" />
                )}
                <span>{userOrigin.isGps ? 'GPS Brasil Ativo' : 'Localização Automática (GPS)'}</span>
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            <span className="text-[11px] font-bold text-slate-400 shrink-0">Capitais / Polos:</span>
            {SOROCABA_REGIONAL_HUBS.slice(0, 8).map((hub) => (
              <button
                key={hub.id}
                type="button"
                onClick={() => handleSelectHub(hub)}
                className={`px-3 py-1 rounded-xl text-[11px] font-bold transition-all shrink-0 cursor-pointer ${
                  activeHubId === hub.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                }`}
              >
                {hub.label}
              </button>
            ))}
          </div>
        </div>

        {/* Business Cards Grid (Skeleton Loading while fetching from Firestore) */}
        {isLoadingFirestore ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8"
          >
            <span className="sr-only">Carregando empresas em destaque...</span>
            {Array.from({ length: FEATURED_SKELETON_COUNT }).map((_, index) => (
              <BusinessCardSkeleton
                key={`featured-skeleton-${index}`}
                showLandingButton={Boolean(onOpenBusinessLanding || onOpenBusinessObject)}
              />
            ))}
          </div>
        ) : filteredBusinesses.length === 0 ? (
          <div className="rounded-3xl bg-white border border-slate-200/90 shadow-sm p-8 sm:p-12 text-center max-w-3xl mx-auto space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#FE3A18]/10 text-[#FE3A18] flex items-center justify-center mx-auto">
              <Building2 className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                {hasActiveSearchFilters
                  ? 'Nenhum negócio encontrado com esses filtros na vitrine'
                  : 'Seja uma das primeiras empresas em destaque'}
              </h3>
              <p className="text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                {hasActiveSearchFilters
                  ? 'Tente ajustar o nome, cidade, estado ou tipo de negócio, ou abra a busca completa para explorar todas as empresas cadastradas.'
                  : 'A vitrine oficial do Guiaponto exibe apenas empresas reais cadastradas e verificadas. Cadastre seu negócio agora gratuitamente para aparecer nas buscas locais com botão direto para o seu WhatsApp.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {hasActiveSearchFilters && onOpenDirectory && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenDirectory(
                      selectedCategory !== 'Todos' ? selectedCategory : 'Todos',
                      searchQuery.trim(),
                      cityQuery.trim(),
                      selectedUf
                    )
                  }
                  className="px-5 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm transition-colors inline-flex items-center gap-2 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  <span>Buscar na Vitrine Completa</span>
                </button>
              )}
              {hasActiveSearchFilters && (
                <button
                  type="button"
                  onClick={handleClearShowcaseFilters}
                  className="px-5 py-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm transition-colors cursor-pointer"
                >
                  Limpar Filtros
                </button>
              )}
              {onOpenRegisterModal && (
                <button
                  type="button"
                  onClick={onOpenRegisterModal}
                  className="px-6 py-3.5 rounded-xl bg-[#FE3A18] hover:bg-[#e53212] text-white font-extrabold text-sm shadow-lg shadow-[#FE3A18]/25 transition-all inline-flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Cadastrar Minha Empresa Grátis</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {filteredBusinesses.map((biz, index) => (
              <BusinessCard
                key={biz.id}
                biz={biz}
                index={index}
                onContactWhatsApp={onContactWhatsApp}
                onOpenBusinessLanding={onOpenBusinessLanding}
                onOpenBusinessObject={onOpenBusinessObject}
              />
            ))}
          </div>
        )}

        {/* View All Businesses in Directory Button */}
        {onOpenDirectory && (
          <div className="mt-14 text-center">
            <button
              onClick={() =>
                onOpenDirectory(
                  selectedCategory !== 'Todos' ? selectedCategory : undefined,
                  searchQuery.trim() || undefined,
                  cityQuery.trim() || undefined,
                  selectedUf !== 'TODOS' ? selectedUf : undefined
                )
              }
              className="w-full sm:w-auto px-5 sm:px-8 py-3.5 sm:py-4 rounded-2xl bg-white hover:bg-slate-900 text-slate-900 hover:text-white border-2 border-slate-900 font-extrabold text-sm shadow-md hover:shadow-xl transition-all inline-flex flex-wrap items-center justify-center gap-2 sm:gap-3 group cursor-pointer text-center"
            >
              <Building2 className="w-4 h-4 text-[#FE3A18] shrink-0" />
              <span>Buscar Todos os Negócios</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform shrink-0" />
            </button>
          </div>
        )}

      </div>
    </section>
  );
}
