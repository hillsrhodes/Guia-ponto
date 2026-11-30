import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  Building2,
  Users,
  DollarSign,
  TrendingUp,
  Search,
  Check,
  X,
  Plus,
  Edit3,
  Trash2,
  ArrowLeft,
  Crown,
  Lock,
  Unlock,
  AlertTriangle,
  BarChart3,
  Settings,
  Bot,
  Star,
  MapPin,
  Download,
  RefreshCw,
  Sliders,
  Award,
  MessageSquare,
  CheckCircle2,
  Eye,
  Filter,
  BookOpen,
  Video,
  Menu,
  LogOut,
  GraduationCap,
  Megaphone,
  Layers,
  AlertCircle,
  Send,
  ChevronDown,
  ChevronUp,
  PauseCircle,
  PlayCircle,
  Clock
} from 'lucide-react';
import { SorocabaGrowthHeatmap } from './SorocabaGrowthHeatmap';
import {
  MercadoPagoCheckoutModal,
  MercadoPagoGatewayStatusPanel
} from '../ui/MercadoPagoCheckoutModal';
import { MasterBlogArticleEditor } from './MasterBlogArticleEditor';
import { AdminVideoSpotlight } from './AdminVideoSpotlight';
import { AdminGmbRequestsSection } from './AdminGmbRequestsSection';
import { AdminPlatformTutorialTab } from './AdminPlatformTutorialTab';
import { AdminAdsManagerSection, AdminManagedAd } from './AdminAdsManagerSection';
import { AdminAdEditorModal, AdminAdEditorPrefill } from './AdminAdEditorModal';
import { AdminCategoriesManagerSection } from './AdminCategoriesManagerSection';
import { CepAddressFields } from '../ui/CepAddressFields';
import { useCategoriesCatalog } from '../../services/categoriesStore';
import {
  BRAZIL_UF_OPTIONS,
  EMPTY_PHYSICAL_ADDRESS,
  PhysicalAddressFieldsValue,
  formatCityUf,
  formatFullPhysicalAddress,
  validatePhysicalAddress
} from '../../utils/cepLookup';
import {
  OfficialAnnouncementRecord,
  PromoCouponRecord,
  createPromoCoupon,
  deletePromoCoupon,
  fetchPromoCoupons,
  isCouponEligibleForBusiness,
  publishOfficialAnnouncement,
  readLocalGlobalSettings,
  subscribeOfficialAnnouncements,
  togglePromoCouponStatus,
  writeLocalGlobalSettings
} from '../../services/platformAdminDataService';
import {
  GUIAPONTO_DATA_SYNC_EVENT,
  createBusinessAsAdmin,
  deleteAdFromFirestore,
  deleteBusinessAsAdmin,
  getAllAdsForAdmin,
  getAllBusinessesForAdmin,
  getAllSubscriptionsForAdmin,
  syncCategoriesCatalogToFirestore,
  updateAdAsAdmin,
  updateBusinessAsAdmin
} from '../../services/firestoreSyncService';
import {
  GMB_UPDATED_EVENT,
  GmbServiceRequestRecord,
  listAllGmbServiceRequestsForAdmin,
  readCachedGmbRequests
} from '../../services/gmbServiceRequests';
import { useFirebase } from '../../contexts/FirebaseContext';
import {
  updatePanelPermissions,
  subscribeToPanelPermissions,
} from '../../services/panelPermissionsService';
import {
  runFirestoreConnectionTest,
  formatFirestoreDiagnosticReport,
  FirestoreDiagnosticReport
} from '../../utils/firestoreConnectionTester';
import {
  OFFICIAL_SITEMAP_ORIGIN,
  downloadSitemapXml,
  generateDynamicSitemap,
  GeneratedSitemapResult
} from '../../services/sitemapService';

export type AdminTabId =
  | 'overview'
  | 'businesses'
  | 'ads_manager'
  | 'categories_manager'
  | 'subscriptions'
  | 'moderation'
  | 'blog_editor'
  | 'video_spotlight'
  | 'ai_governance'
  | 'gmb_requests'
  | 'settings'
  | 'admin_tutorial';

export interface AdminManagedBusiness {
  id: string;
  ownerId?: string;
  name: string;
  ownerName: string;
  cnpj: string;
  category: string;
  subcategory?: string;
  neighborhood: string;
  city: string;
  address?: string;
  whatsapp: string;
  email: string;
  plan: 'Gratuito' | 'Pro' | 'Agência';
  billingCycle: 'Mensal' | 'Anual' | 'Isento';
  mrrContribution: number;
  status: 'Verificado' | 'Pendente Auditoria' | 'Suspenso';
  featuredInNeighborhood: boolean;
  monthlyClicks: number;
  whatsappLeads: number;
  rating: number;
  joinedAt: string;
  source?: 'firestore' | 'local' | 'demo';
}

const INITIAL_DEMO_ADMIN_ADS: AdminManagedAd[] = [];

export interface AdminSubscriptionInvoice {
  id: string;
  businessName: string;
  plan: 'Pro' | 'Agência';
  cycle: 'Anual' | 'Mensal';
  amount: number;
  paymentMethod: 'PIX Instantâneo' | 'Cartão 12x' | 'Boleto B2B';
  status: 'Pago' | 'Processando' | 'Atrasado';
  date: string;
}

export interface AdminModerationItem {
  id: string;
  type: 'Avaliação de Cliente' | 'Anúncio Criado com IA' | 'Cadastro de Nova Empresa';
  businessName: string;
  authorName: string;
  content: string;
  rating?: number;
  neighborhood: string;
  createdAt: string;
  aiRiskScore: 'Seguro (98%)' | 'Revisão Recomendada' | 'Possível Spam';
  status: 'Pendente' | 'Aprovado' | 'Rejeitado';
}

interface GeminiUsageMetricsResponse {
  startedAt: string;
  totalCalls: number;
  modules: {
    adOptimizer: number;
    copyAssistant: number;
    localTrends: number;
    smartCategories: number;
    ttsNarration: number;
  };
  lastUsedAt?: string | null;
  hasApiKeyConfigured?: boolean;
}

const EMPTY_GEMINI_METRICS: GeminiUsageMetricsResponse = {
  startedAt: '',
  totalCalls: 0,
  modules: {
    adOptimizer: 0,
    copyAssistant: 0,
    localTrends: 0,
    smartCategories: 0,
    ttsNarration: 0,
  },
  lastUsedAt: null,
};

const INITIAL_ADMIN_BUSINESSES: AdminManagedBusiness[] = [];

const INITIAL_INVOICES: AdminSubscriptionInvoice[] = [];

const INITIAL_MODERATION_QUEUE: AdminModerationItem[] = [];

interface MasterAdminPanelSPAProps {
  onBackToHome: () => void;
  onSwitchToMerchantDashboard: () => void;
}

export function MasterAdminPanelSPA({
  onBackToHome,
  onSwitchToMerchantDashboard
}: MasterAdminPanelSPAProps) {
  const { categories: liveCategoriesCatalog } = useCategoriesCatalog();
  const liveSubcategoriesCount = useMemo(
    () => liveCategoriesCatalog.reduce((acc, cat) => acc + cat.subcategories.length, 0),
    [liveCategoriesCatalog]
  );
  const initialGlobalSettings = useMemo(() => readLocalGlobalSettings(), []);

  const [activeTab, setActiveTab] = useState<AdminTabId>('overview');
  const [mobileAdminMenuOpen, setMobileAdminMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    if (!mobileAdminMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileAdminMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileAdminMenuOpen]);
  const [businesses, setBusinesses] = useState<AdminManagedBusiness[]>(INITIAL_ADMIN_BUSINESSES);
  const [adminAds, setAdminAds] = useState<AdminManagedAd[]>(INITIAL_DEMO_ADMIN_ADS);
  const [isSyncingLiveData, setIsSyncingLiveData] = useState<boolean>(false);
  const [confirmDeleteBizId, setConfirmDeleteBizId] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<AdminSubscriptionInvoice[]>(INITIAL_INVOICES);
  const [moderationQueue, setModerationQueue] = useState<AdminModerationItem[]>(
    INITIAL_MODERATION_QUEUE
  );
  const [coupons, setCoupons] = useState<PromoCouponRecord[]>([]);
  const [adminMpModalOpen, setAdminMpModalOpen] = useState<boolean>(false);
  const [adminMpPlanId, setAdminMpPlanId] = useState<'premium' | 'enterprise'>('premium');

  // Filters for Business Management
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [citySearchQuery, setCitySearchQuery] = useState<string>('');
  const [ufFilter, setUfFilter] = useState<string>('Todos');
  const [bizCategoryFilter, setBizCategoryFilter] = useState<string>('Todas');
  const [planFilter, setPlanFilter] = useState<string>('Todos');
  const [statusFilter, setStatusFilter] = useState<string>('Todos');

  // Per-company ads expansion & Admin Ad Editor modal state inside Negócios Cadastrados
  const [expandedBizAds, setExpandedBizAds] = useState<Record<string, boolean>>({});
  const [adEditorOpen, setAdEditorOpen] = useState<boolean>(false);
  const [editingAdInBusinessesTab, setEditingAdInBusinessesTab] = useState<AdminManagedAd | null>(null);
  const [adEditorPrefill, setAdEditorPrefill] = useState<AdminAdEditorPrefill | null>(null);
  const [busyAdId, setBusyAdId] = useState<string | null>(null);
  const [confirmDeleteAdId, setConfirmDeleteAdId] = useState<string | null>(null);

  // New Business Modal State (Endereço Físico via CEP)
  const [showAddBusinessModal, setShowAddBusinessModal] = useState<boolean>(false);
  const [newBizName, setNewBizName] = useState<string>('');
  const [newBizOwner, setNewBizOwner] = useState<string>('');
  const [newBizCategory, setNewBizCategory] = useState<string>(
    liveCategoriesCatalog[0]?.name || 'Restaurantes & Gastronomia'
  );
  const [newBizSubcategory, setNewBizSubcategory] = useState<string>('');
  const [newBizAddress, setNewBizAddress] =
    useState<PhysicalAddressFieldsValue>(EMPTY_PHYSICAL_ADDRESS);
  const [newBizWhatsapp, setNewBizWhatsapp] = useState<string>('');
  const [newBizEmail, setNewBizEmail] = useState<string>('');
  const [newBizPlan, setNewBizPlan] = useState<'Gratuito' | 'Pro' | 'Agência'>(
    'Pro'
  );
  const [addBizError, setAddBizError] = useState<string | null>(null);
  const [addBizSaving, setAddBizSaving] = useState<boolean>(false);

  // New Coupon Form State (Abrangência por Cidade + UF ou Todo o Brasil)
  const [newCouponCode, setNewCouponCode] = useState<string>('');
  const [newCouponDiscount, setNewCouponDiscount] = useState<number>(30);
  const [newCouponScope, setNewCouponScope] = useState<'city' | 'brazil'>('city');
  const [newCouponCity, setNewCouponCity] = useState<string>('');
  const [newCouponUf, setNewCouponUf] = useState<string>('SP');
  const [newCouponPlan, setNewCouponPlan] = useState<'Pro' | 'Agência' | 'Todos'>('Pro');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponSaving, setCouponSaving] = useState<boolean>(false);

  // Coupon Eligibility Tester (Validação por Cidade + UF)
  const [testCouponId, setTestCouponId] = useState<string>('');
  const [testBusinessCity, setTestBusinessCity] = useState<string>('');
  const [testBusinessUf, setTestBusinessUf] = useState<string>('SP');
  const [testBusinessNeighborhood, setTestBusinessNeighborhood] = useState<string>('');
  const [testCouponResult, setTestCouponResult] = useState<{
    eligible: boolean;
    reason: string;
  } | null>(null);

  // Real Gemini Usage Metrics State
  const [geminiMetrics, setGeminiMetrics] =
    useState<GeminiUsageMetricsResponse>(EMPTY_GEMINI_METRICS);
  const [loadingGeminiMetrics, setLoadingGeminiMetrics] = useState<boolean>(false);

  // Global Platform Settings State (Plano Gratuito & Ecossistema)
  const [freePlanAdLimit, setFreePlanAdLimit] = useState<number>(
    initialGlobalSettings.freePlanAdLimit
  );
  const [freePlanAiAssistantEnabled, setFreePlanAiAssistantEnabled] = useState<boolean>(
    initialGlobalSettings.freePlanAiAssistantEnabled
  );
  const [freePlanAiAssistantQuota, setFreePlanAiAssistantQuota] = useState<number>(
    initialGlobalSettings.freePlanAiAssistantQuota
  );
  const [freePlanAdOptimizerEnabled, setFreePlanAdOptimizerEnabled] = useState<boolean>(
    initialGlobalSettings.freePlanAdOptimizerEnabled
  );
  const [freePlanAdOptimizerQuota, setFreePlanAdOptimizerQuota] = useState<number>(
    initialGlobalSettings.freePlanAdOptimizerQuota
  );
  const [freePlanClickLimit, setFreePlanClickLimit] = useState<number>(
    initialGlobalSettings.freePlanClickLimit
  );
  const [freePlanPhotoLimit, setFreePlanPhotoLimit] = useState<number>(
    initialGlobalSettings.freePlanPhotoLimit
  );
  const [cityCentralizationEnabled, setCityCentralizationEnabled] = useState<boolean>(
    initialGlobalSettings.cityCentralizationEnabled
  );
  const [aiAutoModerationEnabled, setAiAutoModerationEnabled] = useState<boolean>(
    initialGlobalSettings.aiAutoModerationEnabled
  );
  const [savingGlobalSettings, setSavingGlobalSettings] = useState<boolean>(false);
  const [globalSettingsError, setGlobalSettingsError] = useState<string | null>(null);
  const [globalSettingsSuccess, setGlobalSettingsSuccess] = useState<string | null>(null);

  // Official Announcements State
  const [broadcastMessage, setBroadcastMessage] = useState<string>('');
  const [broadcastSending, setBroadcastSending] = useState<boolean>(false);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [officialAnnouncements, setOfficialAnnouncements] = useState<OfficialAnnouncementRecord[]>(
    []
  );

  const [adminToast, setAdminToast] = useState<string | null>(null);
  const { user: firebaseUser, profile: firebaseProfile, isAdmin, signInWithGoogle, signOut, isSigningIn } = useFirebase();
  const [catalogSyncing, setCatalogSyncing] = useState<boolean>(false);
  const [catalogSyncInfo, setCatalogSyncInfo] = useState<string | null>(null);
  const [sitemapGenerating, setSitemapGenerating] = useState<boolean>(false);
  const [sitemapResult, setSitemapResult] = useState<GeneratedSitemapResult | null>(null);
  const [diagRunning, setDiagRunning] = useState<boolean>(false);
  const [diagReport, setDiagReport] = useState<FirestoreDiagnosticReport | null>(null);
  const [showDiagLogs, setShowDiagLogs] = useState<boolean>(true);
  const [gmbRequests, setGmbRequests] = useState<GmbServiceRequestRecord[]>(() =>
    readCachedGmbRequests()
  );

  const availableNewBizSubcategories = useMemo(() => {
    const matched = liveCategoriesCatalog.find((c) => c.name === newBizCategory);
    return matched?.subcategories || [];
  }, [liveCategoriesCatalog, newBizCategory]);

  useEffect(() => {
    if (liveCategoriesCatalog.length === 0) return;
    if (!liveCategoriesCatalog.some((c) => c.name === newBizCategory)) {
      setNewBizCategory(liveCategoriesCatalog[0].name);
    }
  }, [liveCategoriesCatalog, newBizCategory]);

  const loadGeminiUsageMetrics = async () => {
    setLoadingGeminiMetrics(true);
    try {
      const resp = await fetch('/api/gemini/usage-metrics', { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as GeminiUsageMetricsResponse;
        if (data && data.modules) {
          setGeminiMetrics(data);
        }
      }
    } catch {
      // Keep zeroed metrics on network failure
    } finally {
      setLoadingGeminiMetrics(false);
    }
  };

  const refreshGmbRequests = async () => {
    const list = await listAllGmbServiceRequestsForAdmin(isAdmin);
    setGmbRequests(list);
  };

  const refreshAdminLiveEntities = async (forceRefresh = false) => {
    setIsSyncingLiveData(true);
    try {
      const [liveBusinesses, liveSubscriptions, liveCoupons] = await Promise.all([
        getAllBusinessesForAdmin(forceRefresh),
        getAllSubscriptionsForAdmin(forceRefresh),
        fetchPromoCoupons()
      ]);
      const liveAds = await getAllAdsForAdmin(liveBusinesses, forceRefresh);

      const mappedBusinesses: AdminManagedBusiness[] = liveBusinesses.map((rec) => {
        const planLabel: 'Gratuito' | 'Pro' | 'Agência' =
          rec.plan === 'enterprise' ? 'Agência' : rec.plan === 'premium' ? 'Pro' : 'Gratuito';
        const mrr =
          planLabel === 'Agência' ? 149.0 : planLabel === 'Pro' ? 24.75 : 0;
        const statusLabel: 'Verificado' | 'Pendente Auditoria' | 'Suspenso' =
          rec.status === 'suspended'
            ? 'Suspenso'
            : rec.status === 'active' || rec.verified
            ? 'Verificado'
            : 'Pendente Auditoria';
        return {
          id: rec.id,
          ownerId: rec.ownerId,
          name: rec.name,
          ownerName: rec.ownerName,
          cnpj: rec.document || 'Cadastro PF/MEI',
          category: rec.category,
          subcategory: rec.subcategory,
          neighborhood: rec.neighborhood,
          city: rec.city,
          address: rec.address,
          whatsapp: rec.whatsapp,
          email: rec.email || '',
          plan: planLabel,
          billingCycle: planLabel === 'Gratuito' ? 'Isento' : 'Anual',
          mrrContribution: mrr,
          status: statusLabel,
          featuredInNeighborhood: rec.featured,
          monthlyClicks: 0,
          whatsappLeads: 0,
          rating: rec.rating || 0,
          joinedAt: rec.joinedAt,
          source: rec.source,
        };
      });

      setBusinesses(mappedBusinesses);
      setCoupons(liveCoupons);

      setAdminAds(
        liveAds.map((ad) => ({
          ...ad,
          isDemo: false,
        }))
      );

      setInvoices(
        liveSubscriptions.map((sub) => ({
          id: sub.id,
          businessName: sub.businessName,
          plan: sub.planId === 'enterprise' ? 'Agência' : 'Pro',
          cycle: sub.billingCycle === 'monthly' ? 'Mensal' : 'Anual',
          amount: sub.amountBrl,
          paymentMethod:
            sub.paymentMethod === 'card'
              ? 'Cartão 12x'
              : sub.paymentMethod === 'boleto'
              ? 'Boleto B2B'
              : 'PIX Instantâneo',
          status: sub.status === 'in_process' ? 'Processando' : 'Pago',
          date: sub.dateLabel,
        }))
      );
    } catch (err) {
      console.error('Erro ao sincronizar negócios e anúncios no painel admin:', err);
    } finally {
      setIsSyncingLiveData(false);
    }
  };

  useEffect(() => {
    let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    void refreshGmbRequests();
    void refreshAdminLiveEntities(false);
    void loadGeminiUsageMetrics();
    const gmbHandler = () => {
      setGmbRequests(readCachedGmbRequests());
    };
    const syncHandler = () => {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      syncDebounceTimer = setTimeout(() => {
        void refreshAdminLiveEntities(false);
      }, 250);
    };
    const unsubAnnouncements = subscribeOfficialAnnouncements((list) => {
      setOfficialAnnouncements(list);
    });
    window.addEventListener(GMB_UPDATED_EVENT, gmbHandler);
    window.addEventListener(GUIAPONTO_DATA_SYNC_EVENT, syncHandler);
    return () => {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      unsubAnnouncements();
      window.removeEventListener(GMB_UPDATED_EVENT, gmbHandler);
      window.removeEventListener(GUIAPONTO_DATA_SYNC_EVENT, syncHandler);
    };
  }, [firebaseUser?.uid, isAdmin]);

  useEffect(() => {
    if (activeTab === 'ai_governance') {
      void loadGeminiUsageMetrics();
    }
  }, [activeTab]);

  const handleRunFirestoreDiagnostic = async () => {
    setDiagRunning(true);
    try {
      const report = await runFirestoreConnectionTest({
        source: 'admin-panel',
        verboseConsole: true
      });
      setDiagReport(report);
      setShowDiagLogs(true);
      if (report.overallStatus === 'healthy') {
        triggerToast(
          `Firestore 100% operacional! Leitura e escrita confirmadas em ${report.totalDurationMs} ms.`
        );
      } else if (report.overallStatus === 'partial') {
        triggerToast(
          `Leitura no Firestore OK (${report.totalDurationMs} ms). Entre com Google para testar escrita autenticada.`
        );
      } else {
        triggerToast('Falha detectada no diagnóstico do Firestore. Confira os logs detalhados.');
      }
    } catch (err: any) {
      triggerToast(err?.message || 'Erro ao executar diagnóstico do Firestore.');
    } finally {
      setDiagRunning(false);
    }
  };

  const handleCopyDiagLogs = async () => {
    if (!diagReport) return;
    try {
      await navigator.clipboard.writeText(formatFirestoreDiagnosticReport(diagReport));
      triggerToast('Logs de depuração copiados para a área de transferência!');
    } catch {
      triggerToast('Não foi possível copiar automaticamente. Veja os logs no console (F12).');
    }
  };

  const handleSyncCategoriesToFirestore = async () => {
    setCatalogSyncing(true);
    setCatalogSyncInfo(null);
    try {
      const summary = await syncCategoriesCatalogToFirestore();
      const msg = `Sincronizado no Firestore: ${summary.categoriesWritten} categorias principais e ${summary.subcategoriesWritten} subcategorias SEO.`;
      setCatalogSyncInfo(msg);
      triggerToast(msg);
    } catch (err: any) {
      const errMsg = err?.message || 'Erro ao sincronizar catálogo no Firestore.';
      setCatalogSyncInfo(errMsg);
      triggerToast(errMsg);
    } finally {
      setCatalogSyncing(false);
    }
  };

  const handleGenerateDynamicSitemap = async () => {
    setSitemapGenerating(true);
    try {
      const result = await generateDynamicSitemap();
      setSitemapResult(result);
      triggerToast(
        `Sitemap XML gerado: ${result.totalUrls} URLs (${result.activeFirestoreBusinessCount} empresas ativas no Firestore).`
      );
    } catch (err: any) {
      triggerToast(err?.message || 'Erro ao gerar sitemap dinâmico do Firestore.');
    } finally {
      setSitemapGenerating(false);
    }
  };

  useEffect(() => {
    const unsub = subscribeToPanelPermissions((perms) => {
      if (perms) {
        if (typeof perms.freePlanAdLimit === 'number') setFreePlanAdLimit(perms.freePlanAdLimit);
        if (typeof perms.freePlanAiQuota === 'number') setFreePlanAiAssistantQuota(perms.freePlanAiQuota);
        if (typeof perms.freePlanOptimizerQuota === 'number') setFreePlanAdOptimizerQuota(perms.freePlanOptimizerQuota);
        if (typeof perms.allowUserAiAssistant === 'boolean') setFreePlanAiAssistantEnabled(perms.allowUserAiAssistant);
        if (typeof perms.allowUserAiOptimizer === 'boolean') setFreePlanAdOptimizerEnabled(perms.allowUserAiOptimizer);
        if (typeof perms.freePlanClickLimit === 'number') setFreePlanClickLimit(perms.freePlanClickLimit);
        if (typeof perms.freePlanPhotoLimit === 'number') setFreePlanPhotoLimit(perms.freePlanPhotoLimit);
        if (typeof perms.cityCentralizationEnabled === 'boolean') {
          setCityCentralizationEnabled(perms.cityCentralizationEnabled);
        }
        if (typeof perms.aiAutoModerationEnabled === 'boolean') {
          setAiAutoModerationEnabled(perms.aiAutoModerationEnabled);
        }
        const prevLocal = readLocalGlobalSettings();
        writeLocalGlobalSettings({
          freePlanAdLimit:
            typeof perms.freePlanAdLimit === 'number'
              ? perms.freePlanAdLimit
              : prevLocal.freePlanAdLimit,
          freePlanAiAssistantEnabled:
            typeof perms.allowUserAiAssistant === 'boolean'
              ? perms.allowUserAiAssistant
              : prevLocal.freePlanAiAssistantEnabled,
          freePlanAiAssistantQuota:
            typeof perms.freePlanAiQuota === 'number'
              ? perms.freePlanAiQuota
              : prevLocal.freePlanAiAssistantQuota,
          freePlanAdOptimizerEnabled:
            typeof perms.allowUserAiOptimizer === 'boolean'
              ? perms.allowUserAiOptimizer
              : prevLocal.freePlanAdOptimizerEnabled,
          freePlanAdOptimizerQuota:
            typeof perms.freePlanOptimizerQuota === 'number'
              ? perms.freePlanOptimizerQuota
              : prevLocal.freePlanAdOptimizerQuota,
          freePlanClickLimit:
            typeof perms.freePlanClickLimit === 'number'
              ? perms.freePlanClickLimit
              : prevLocal.freePlanClickLimit,
          freePlanPhotoLimit:
            typeof perms.freePlanPhotoLimit === 'number'
              ? perms.freePlanPhotoLimit
              : prevLocal.freePlanPhotoLimit,
          cityCentralizationEnabled:
            typeof perms.cityCentralizationEnabled === 'boolean'
              ? perms.cityCentralizationEnabled
              : prevLocal.cityCentralizationEnabled,
          aiAutoModerationEnabled:
            typeof perms.aiAutoModerationEnabled === 'boolean'
              ? perms.aiAutoModerationEnabled
              : prevLocal.aiAutoModerationEnabled,
        });
      }
    });
    return () => unsub();
  }, []);

  const handleSaveGlobalSettings = async () => {
    setSavingGlobalSettings(true);
    setGlobalSettingsError(null);
    setGlobalSettingsSuccess(null);

    try {
      writeLocalGlobalSettings({
        freePlanAdLimit,
        freePlanAiAssistantEnabled,
        freePlanAiAssistantQuota,
        freePlanAdOptimizerEnabled,
        freePlanAdOptimizerQuota,
        freePlanClickLimit,
        freePlanPhotoLimit,
        cityCentralizationEnabled,
        aiAutoModerationEnabled,
      });

      if (!firebaseUser?.uid) {
        const msg =
          'Configurações salvas localmente, mas faça login com sua conta Admin Master para sincronizar no Firestore.';
        setGlobalSettingsError(msg);
        triggerToast(msg);
        return;
      }

      await updatePanelPermissions(firebaseUser.uid, {
        freePlanAdLimit,
        freePlanAiQuota: freePlanAiAssistantQuota,
        freePlanOptimizerQuota: freePlanAdOptimizerQuota,
        allowUserAiAssistant: freePlanAiAssistantEnabled,
        allowUserAiOptimizer: freePlanAdOptimizerEnabled,
        freePlanClickLimit,
        freePlanPhotoLimit,
        cityCentralizationEnabled,
        aiAutoModerationEnabled,
        requireLoginForUserPanel: true,
        requireVerifiedEmail: true,
      });

      const okMsg = `Configurações Globais salvas com sucesso! Centralização pela cidade cadastrada: ${
        cityCentralizationEnabled ? 'Ativada' : 'Desativada'
      }.`;
      setGlobalSettingsSuccess(okMsg);
      triggerToast(okMsg);
    } catch (err: any) {
      const detail = err?.message || 'Verifique sua conexão e permissões de administrador.';
      const errMsg = `Erro ao salvar Configurações Globais no Firestore: ${detail}`;
      setGlobalSettingsError(errMsg);
      triggerToast(errMsg);
    } finally {
      setSavingGlobalSettings(false);
    }
  };

  const triggerToast = (msg: string) => {
    setAdminToast(msg);
    setTimeout(() => setAdminToast(null), 4000);
  };

  // Computed Platform Metrics
  const metrics = useMemo(() => {
    const totalBusinesses = businesses.length;
    const verifiedCount = businesses.filter((b) => b.status === 'Verificado').length;
    const pendingCount = businesses.filter((b) => b.status === 'Pendente Auditoria').length;
    const freeCount = businesses.filter((b) => b.plan === 'Gratuito').length;
    const premiumCount = businesses.filter((b) => b.plan === 'Pro').length;
    const enterpriseCount = businesses.filter((b) => b.plan === 'Agência').length;
    const paidSubscribers = premiumCount + enterpriseCount;
    const conversionRatePct = Math.round(
      (paidSubscribers / Math.max(1, totalBusinesses)) * 100
    );

    const activeMrr = businesses.reduce((acc, b) => acc + b.mrrContribution, 0);
    const networkMrr = activeMrr;
    const totalMonthlyClicks = businesses.reduce((acc, b) => acc + b.monthlyClicks, 0);
    const totalWhatsappLeads = businesses.reduce((acc, b) => acc + b.whatsappLeads, 0);
    const pendingModerationCount = moderationQueue.filter(
      (m) => m.status === 'Pendente'
    ).length;

    return {
      totalBusinesses,
      verifiedCount,
      pendingCount,
      freeCount,
      premiumCount,
      enterpriseCount,
      paidSubscribers,
      conversionRatePct,
      networkMrr,
      totalMonthlyClicks,
      totalWhatsappLeads,
      pendingModerationCount
    };
  }, [businesses, moderationQueue]);

  const uniqueBusinessNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const b of businesses) {
      const trimmed = (b.name || '').trim();
      if (!trimmed) continue;
      const norm = trimmed.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      list.push(trimmed);
    }
    return list;
  }, [businesses]);

  // Associate every created ad to its parent company (by businessId, normalized businessName, or ownerId)
  const { adsByBusinessId, unlinkedAds } = useMemo(() => {
    const normalizeKey = (val?: string) =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    const map: Record<string, AdminManagedAd[]> = {};
    businesses.forEach((b) => {
      map[b.id] = [];
    });
    const orphans: AdminManagedAd[] = [];

    for (const ad of adminAds) {
      let targetBiz: AdminManagedBusiness | undefined;
      if (ad.businessId) {
        targetBiz = businesses.find((b) => b.id === ad.businessId);
      }
      if (!targetBiz && ad.businessName) {
        const normAdBiz = normalizeKey(ad.businessName);
        if (normAdBiz) {
          targetBiz = businesses.find((b) => normalizeKey(b.name) === normAdBiz);
        }
      }
      if (
        !targetBiz &&
        ad.ownerId &&
        ad.ownerId !== 'admin' &&
        ad.ownerId !== 'local-merchant'
      ) {
        targetBiz = businesses.find((b) => b.ownerId && b.ownerId === ad.ownerId);
      }

      if (targetBiz) {
        map[targetBiz.id].push(ad);
      } else {
        orphans.push(ad);
      }
    }

    return { adsByBusinessId: map, unlinkedAds: orphans };
  }, [businesses, adminAds]);

  const availableBusinessCities = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const b of businesses) {
      const clean = (b.city || '').trim();
      if (!clean) continue;
      const norm = clean.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      list.push(clean);
    }
    return list.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [businesses]);

  const availableBusinessCategories = useMemo(() => {
    const set = new Set<string>();
    liveCategoriesCatalog.forEach((c) => {
      if (c.name) set.add(c.name);
    });
    businesses.forEach((b) => {
      if (b.category) set.add(b.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [businesses, liveCategoriesCatalog]);

  const normalizeAdminSearch = (val?: string) =>
    String(val || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const filteredBusinesses = useMemo(() => {
    const q = normalizeAdminSearch(searchQuery);
    const cityQ = normalizeAdminSearch(citySearchQuery);
    const ufQ = ufFilter !== 'Todos' ? ufFilter.toUpperCase() : '';
    const catQ = bizCategoryFilter !== 'Todas' ? normalizeAdminSearch(bizCategoryFilter) : '';

    return businesses.filter((b) => {
      const bizAds = adsByBusinessId[b.id] || [];

      const matchesAd =
        !q ||
        bizAds.some(
          (ad) =>
            normalizeAdminSearch(ad.title).includes(q) ||
            normalizeAdminSearch(ad.category).includes(q) ||
            normalizeAdminSearch(ad.subcategory).includes(q) ||
            normalizeAdminSearch(ad.description).includes(q) ||
            normalizeAdminSearch(ad.city).includes(q)
        );

      const matchesSearch =
        !q ||
        normalizeAdminSearch(b.name).includes(q) ||
        normalizeAdminSearch(b.ownerName).includes(q) ||
        normalizeAdminSearch(b.category).includes(q) ||
        normalizeAdminSearch(b.subcategory).includes(q) ||
        normalizeAdminSearch(b.city).includes(q) ||
        normalizeAdminSearch(b.neighborhood).includes(q) ||
        normalizeAdminSearch(b.address).includes(q) ||
        normalizeAdminSearch(b.cnpj).includes(q) ||
        normalizeAdminSearch(b.email).includes(q) ||
        normalizeAdminSearch(b.whatsapp).includes(q) ||
        matchesAd;

      const matchesCity =
        !cityQ ||
        normalizeAdminSearch(b.city).includes(cityQ) ||
        normalizeAdminSearch(b.neighborhood).includes(cityQ) ||
        normalizeAdminSearch(b.address).includes(cityQ) ||
        bizAds.some((ad) => normalizeAdminSearch(ad.city).includes(cityQ));

      const locationUpper = `${b.city || ''} ${b.address || ''}`.toUpperCase();
      const matchesUf =
        !ufQ ||
        new RegExp(`(?:^|[\\s,\\-\\/])${ufQ}(?:$|[\\s,\\-\\/])`).test(locationUpper);

      const matchesCategory =
        !catQ ||
        normalizeAdminSearch(b.category) === catQ ||
        bizAds.some((ad) => normalizeAdminSearch(ad.category) === catQ);

      const matchesPlan = planFilter === 'Todos' || b.plan === planFilter;
      const matchesStatus = statusFilter === 'Todos' || b.status === statusFilter;

      return (
        matchesSearch &&
        matchesCity &&
        matchesUf &&
        matchesCategory &&
        matchesPlan &&
        matchesStatus
      );
    });
  }, [
    businesses,
    adsByBusinessId,
    searchQuery,
    citySearchQuery,
    ufFilter,
    bizCategoryFilter,
    planFilter,
    statusFilter,
  ]);

  const filteredUnlinkedAds = useMemo(() => {
    const q = normalizeAdminSearch(searchQuery);
    const cityQ = normalizeAdminSearch(citySearchQuery);
    const catQ = bizCategoryFilter !== 'Todas' ? normalizeAdminSearch(bizCategoryFilter) : '';
    return unlinkedAds.filter((ad) => {
      const matchesQ =
        !q ||
        normalizeAdminSearch(ad.title).includes(q) ||
        normalizeAdminSearch(ad.businessName).includes(q) ||
        normalizeAdminSearch(ad.category).includes(q) ||
        normalizeAdminSearch(ad.description).includes(q) ||
        normalizeAdminSearch(ad.city).includes(q);
      const matchesCity = !cityQ || normalizeAdminSearch(ad.city).includes(cityQ);
      const matchesCat = !catQ || normalizeAdminSearch(ad.category) === catQ;
      return matchesQ && matchesCity && matchesCat;
    });
  }, [unlinkedAds, searchQuery, citySearchQuery, bizCategoryFilter]);

  const hasActiveBusinessFilters =
    Boolean(searchQuery.trim()) ||
    Boolean(citySearchQuery.trim()) ||
    ufFilter !== 'Todos' ||
    bizCategoryFilter !== 'Todas' ||
    planFilter !== 'Todos' ||
    statusFilter !== 'Todos';

  const handleClearBusinessFilters = () => {
    setSearchQuery('');
    setCitySearchQuery('');
    setUfFilter('Todos');
    setBizCategoryFilter('Todas');
    setPlanFilter('Todos');
    setStatusFilter('Todos');
  };

  const isBizAdsExpanded = (bizId: string, adsCount: number): boolean => {
    if (bizId in expandedBizAds) {
      return expandedBizAds[bizId];
    }
    return adsCount > 0;
  };

  const handleToggleBizAdsExpanded = (bizId: string, currentExpanded: boolean) => {
    setExpandedBizAds((prev) => ({
      ...prev,
      [bizId]: !currentExpanded,
    }));
  };

  const handleOpenEditAdFromBusinesses = (ad: AdminManagedAd) => {
    setEditingAdInBusinessesTab(ad);
    setAdEditorPrefill(null);
    setAdEditorOpen(true);
  };

  const handleOpenCreateAdForBusiness = (biz: AdminManagedBusiness) => {
    setEditingAdInBusinessesTab(null);
    setAdEditorPrefill({
      businessId: biz.id,
      businessName: biz.name,
      category: biz.category,
      subcategory: biz.subcategory,
      city: biz.city,
      whatsapp: biz.whatsapp,
    });
    setAdEditorOpen(true);
  };

  const handleAdEditorSaved = (savedAd: AdminManagedAd, isNew: boolean) => {
    setAdminAds((prev) =>
      isNew
        ? [savedAd, ...prev.filter((item) => item.id !== savedAd.id)]
        : prev.map((item) => (item.id === savedAd.id ? savedAd : item))
    );
    if (savedAd.businessId) {
      setExpandedBizAds((prev) => ({ ...prev, [savedAd.businessId!]: true }));
    }
  };

  const handleAdminQuickToggleAdStatus = async (ad: AdminManagedAd) => {
    const nextStatus: 'Ativo' | 'Pausado' = ad.status === 'Ativo' ? 'Pausado' : 'Ativo';
    setBusyAdId(ad.id);
    setAdminAds((prev) =>
      prev.map((item) =>
        item.id === ad.id ? { ...item, status: nextStatus, source: 'firestore' } : item
      )
    );
    try {
      await updateAdAsAdmin(ad.id, {
        ownerId: ad.ownerId,
        businessId: ad.businessId,
        businessName: ad.businessName,
        title: ad.title,
        category: ad.category,
        subcategory: ad.subcategory,
        price: ad.price,
        description: ad.description,
        city: ad.city,
        whatsapp: ad.whatsapp,
        image: ad.image,
        gallery: ad.gallery,
        featured: ad.featured,
        status: nextStatus,
      });
      triggerToast(
        nextStatus === 'Ativo'
          ? `Anúncio "${ad.title}" aprovado/ativado pelo Admin.`
          : `Anúncio "${ad.title}" pausado pelo Admin.`
      );
    } catch (err) {
      console.error('Erro ao alterar status do anúncio:', err);
      triggerToast('Não foi possível atualizar o status do anúncio no Firestore.');
      void refreshAdminLiveEntities();
    } finally {
      setBusyAdId(null);
    }
  };

  const handleAdminQuickToggleAdFeatured = async (ad: AdminManagedAd) => {
    const nextFeatured = !ad.featured;
    setBusyAdId(ad.id);
    setAdminAds((prev) =>
      prev.map((item) =>
        item.id === ad.id ? { ...item, featured: nextFeatured, source: 'firestore' } : item
      )
    );
    try {
      await updateAdAsAdmin(ad.id, {
        ownerId: ad.ownerId,
        businessId: ad.businessId,
        businessName: ad.businessName,
        title: ad.title,
        category: ad.category,
        subcategory: ad.subcategory,
        price: ad.price,
        description: ad.description,
        city: ad.city,
        whatsapp: ad.whatsapp,
        image: ad.image,
        gallery: ad.gallery,
        status: ad.status,
        featured: nextFeatured,
      });
      triggerToast(
        nextFeatured
          ? `Anúncio "${ad.title}" marcado como Destaque pelo Admin.`
          : `Destaque removido do anúncio "${ad.title}".`
      );
    } catch (err) {
      console.error('Erro ao alternar destaque do anúncio:', err);
      triggerToast('Não foi possível atualizar o destaque do anúncio.');
      void refreshAdminLiveEntities();
    } finally {
      setBusyAdId(null);
    }
  };

  const handleAdminDeleteAdInline = async (ad: AdminManagedAd) => {
    setBusyAdId(ad.id);
    setConfirmDeleteAdId(null);
    try {
      await deleteAdFromFirestore(ad.id, {
        businessId: ad.businessId,
        businessName: ad.businessName,
        title: ad.title,
        source: ad.source,
      });
      setAdminAds((prev) => prev.filter((item) => item.id !== ad.id));
      if (ad.source === 'business' && ad.businessId) {
        setBusinesses((prev) => prev.filter((b) => b.id !== ad.businessId));
      }
      triggerToast(`Anúncio "${ad.title}" excluído permanentemente do banco de dados.`);
    } catch (err: any) {
      console.error('Erro ao excluir anúncio:', err);
      triggerToast(
        err?.message
          ? `Falha ao excluir anúncio: ${err.message}`
          : 'Erro ao excluir anúncio no banco de dados. Verifique sua sessão Admin.'
      );
      void refreshAdminLiveEntities();
    } finally {
      setBusyAdId(null);
    }
  };

  // Handlers (synced with Cloud Firestore + local registry)
  const handleVerifyBusiness = (id: string) => {
    const target = businesses.find((b) => b.id === id);
    setBusinesses((prev) =>
      prev.map((b) => (b.id === id ? { ...b, status: 'Verificado' } : b))
    );
    if (target && target.source !== 'demo') {
      void updateBusinessAsAdmin(id, { status: 'active', verified: true }).catch((err) => {
        console.error('Erro ao verificar empresa no Firestore:', err);
      });
    }
    triggerToast('Empresa auditada e selo Verificado concedido com sucesso!');
  };

  const handleToggleSuspendBusiness = (id: string) => {
    const target = businesses.find((b) => b.id === id);
    if (!target) return;
    const nextStatus = target.status === 'Suspenso' ? 'Verificado' : 'Suspenso';
    setBusinesses((prev) =>
      prev.map((b) => (b.id === id ? { ...b, status: nextStatus } : b))
    );
    if (target.source !== 'demo') {
      void updateBusinessAsAdmin(id, {
        status: nextStatus === 'Suspenso' ? 'suspended' : 'active',
        verified: nextStatus === 'Verificado',
      }).catch((err) => {
        console.error('Erro ao atualizar status da empresa no Firestore:', err);
      });
    }
    triggerToast(`Status de "${target.name}" alterado para ${nextStatus}.`);
  };

  const handleChangeBusinessPlan = (
    id: string,
    nextPlan: 'Gratuito' | 'Pro' | 'Agência'
  ) => {
    const target = businesses.find((b) => b.id === id);
    if (!target) return;
    const nextMrr =
      nextPlan === 'Agência'
        ? 149.0
        : nextPlan === 'Pro'
        ? 24.75
        : 0;
    const nextCycle = nextPlan === 'Gratuito' ? 'Isento' : 'Anual';
    const firestorePlan: 'free' | 'premium' | 'enterprise' =
      nextPlan === 'Agência' ? 'enterprise' : nextPlan === 'Pro' ? 'premium' : 'free';

    setBusinesses((prev) =>
      prev.map((b) =>
        b.id === id
          ? {
              ...b,
              plan: nextPlan,
              billingCycle: nextCycle,
              mrrContribution: nextMrr,
              featuredInNeighborhood: nextPlan !== 'Gratuito'
            }
          : b
      )
    );
    if (target.source !== 'demo') {
      void updateBusinessAsAdmin(id, {
        plan: firestorePlan,
        featured: nextPlan !== 'Gratuito',
      }).catch((err) => {
        console.error('Erro ao atualizar plano da empresa no Firestore:', err);
      });
    }
    triggerToast(`Plano de "${target.name}" atualizado para ${nextPlan}!`);
  };

  const handleToggleFeatured = (id: string) => {
    const target = businesses.find((b) => b.id === id);
    if (!target) return;
    const nextFeat = !target.featuredInNeighborhood;
    setBusinesses((prev) =>
      prev.map((b) => (b.id === id ? { ...b, featuredInNeighborhood: nextFeat } : b))
    );
    if (target.source !== 'demo') {
      void updateBusinessAsAdmin(id, { featured: nextFeat }).catch((err) => {
        console.error('Erro ao alternar destaque da empresa no Firestore:', err);
      });
    }
    triggerToast(
      nextFeat
        ? `"${target.name}" fixada no topo do bairro ${target.neighborhood}!`
        : `"${target.name}" removida do destaque patrocinado.`
    );
  };

  const handleDeleteBusiness = async (id: string) => {
    const target = businesses.find((b) => b.id === id);
    setConfirmDeleteBizId(null);
    try {
      if (!target || target.source !== 'demo') {
        await deleteBusinessAsAdmin(id, target?.name);
      }
      const normTargetName = (target?.name || '').trim().toLowerCase();
      setBusinesses((prev) => prev.filter((b) => b.id !== id));
      setAdminAds((prev) =>
        prev.filter((ad) => {
          if (ad.businessId && ad.businessId === id) return false;
          if (ad.id === `ad-biz-${id}`) return false;
          if (
            normTargetName &&
            !ad.businessId &&
            ad.businessName.trim().toLowerCase() === normTargetName
          ) {
            return false;
          }
          return true;
        })
      );
      triggerToast(
        `Empresa "${target?.name || ''}" e seus anúncios vinculados foram excluídos permanentemente.`
      );
    } catch (err: any) {
      console.error('Erro ao excluir empresa no Firestore:', err);
      triggerToast(
        err?.message
          ? `Falha ao excluir empresa: ${err.message}`
          : 'Não foi possível excluir a empresa no banco de dados. Verifique sua sessão Admin.'
      );
      void refreshAdminLiveEntities();
    }
  };

  const handleAddNewBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddBizError(null);

    if (!newBizName.trim()) {
      setAddBizError('Informe o nome do negócio.');
      return;
    }

    const addressValidationError = validatePhysicalAddress(newBizAddress);
    if (addressValidationError) {
      setAddBizError(addressValidationError);
      return;
    }

    setAddBizSaving(true);
    try {
      const mrr =
        newBizPlan === 'Agência'
          ? 149.0
          : newBizPlan === 'Pro'
          ? 24.75
          : 0;
      const firestorePlan: 'free' | 'premium' | 'enterprise' =
        newBizPlan === 'Agência' ? 'enterprise' : newBizPlan === 'Pro' ? 'premium' : 'free';
      const newId = `biz-admin-${Date.now()}`;
      const formattedCity = formatCityUf(newBizAddress.cidade, newBizAddress.uf);
      const formattedAddress = formatFullPhysicalAddress(newBizAddress);
      const cleanNeighborhood = newBizAddress.bairro.trim();

      const created: AdminManagedBusiness = {
        id: newId,
        name: newBizName.trim(),
        ownerName: newBizOwner.trim() || 'Responsável do Negócio',
        cnpj: 'Cadastro Verificado',
        category: newBizCategory,
        subcategory: newBizSubcategory || undefined,
        neighborhood: cleanNeighborhood,
        city: formattedCity,
        address: formattedAddress,
        whatsapp: newBizWhatsapp.trim() || '',
        email: newBizEmail.trim() || '',
        plan: newBizPlan,
        billingCycle: newBizPlan === 'Gratuito' ? 'Isento' : 'Anual',
        mrrContribution: mrr,
        status: 'Verificado',
        featuredInNeighborhood: newBizPlan !== 'Gratuito',
        monthlyClicks: 0,
        whatsappLeads: 0,
        rating: 5.0,
        joinedAt: 'Agora mesmo',
        source: 'firestore'
      };

      await createBusinessAsAdmin({
        id: newId,
        name: created.name,
        ownerName: created.ownerName,
        category: created.category,
        subcategory: created.subcategory,
        neighborhood: created.neighborhood,
        city: created.city,
        address: created.address || '',
        whatsapp: created.whatsapp,
        plan: firestorePlan,
        featured: created.featuredInNeighborhood,
      });

      setBusinesses((prev) => [created, ...prev]);
      setNewBizName('');
      setNewBizOwner('');
      setNewBizWhatsapp('');
      setNewBizEmail('');
      setNewBizSubcategory('');
      setNewBizAddress(EMPTY_PHYSICAL_ADDRESS);
      setShowAddBusinessModal(false);
      triggerToast(
        `Negócio "${created.name}" cadastrado em ${created.city} (${created.neighborhood})!`
      );
    } catch (err: any) {
      setAddBizError(
        err?.message || 'Não foi possível salvar o negócio no Firestore. Tente novamente.'
      );
    } finally {
      setAddBizSaving(false);
    }
  };

  const handleModerationDecision = (id: string, decision: 'Aprovado' | 'Rejeitado') => {
    setModerationQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: decision } : item))
    );
    triggerToast(`Item de moderação marcado como ${decision}.`);
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCouponError(null);
    const code = newCouponCode.trim().toUpperCase();
    if (code.length < 3) {
      setCouponError('Informe um código com pelo menos 3 caracteres.');
      return;
    }
    if (newCouponScope === 'city' && (!newCouponCity.trim() || !newCouponUf.trim())) {
      setCouponError('Informe a Cidade e a UF de abrangência do cupom.');
      return;
    }

    setCouponSaving(true);
    try {
      const created = await createPromoCoupon({
        code,
        discountPct: newCouponDiscount,
        targetPlan: newCouponPlan,
        scope: newCouponScope,
        city: newCouponScope === 'city' ? newCouponCity.trim() : undefined,
        uf: newCouponScope === 'city' ? newCouponUf.trim().toUpperCase() : undefined,
        maxUses: 100,
      });
      setCoupons((prev) => [created, ...prev]);
      setNewCouponCode('');
      setNewCouponCity('');
      triggerToast(
        created.scope === 'city'
          ? `Cupom ${created.code} (${created.discountPct}% OFF) criado para ${created.city} - ${created.uf} (todos os bairros)!`
          : `Cupom nacional ${created.code} (${created.discountPct}% OFF) criado para todo o Brasil!`
      );
    } catch (err: any) {
      setCouponError(err?.message || 'Erro ao salvar cupom promocional.');
    } finally {
      setCouponSaving(false);
    }
  };

  const handleToggleCoupon = async (coupon: PromoCouponRecord) => {
    const nextActive = !coupon.active;
    setCoupons((prev) =>
      prev.map((item) => (item.id === coupon.id ? { ...item, active: nextActive } : item))
    );
    try {
      await togglePromoCouponStatus(coupon.id, nextActive);
    } catch (err: any) {
      triggerToast(err?.message || 'Erro ao atualizar status do cupom.');
    }
  };

  const handleDeleteCoupon = async (couponId: string) => {
    setCoupons((prev) => prev.filter((item) => item.id !== couponId));
    try {
      await deletePromoCoupon(couponId);
      triggerToast('Cupom removido com sucesso.');
    } catch (err: any) {
      triggerToast(err?.message || 'Erro ao remover cupom.');
    }
  };

  const handleTestCouponEligibility = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = coupons.find((c) => c.id === testCouponId) || coupons[0];
    if (!chosen) {
      setTestCouponResult({
        eligible: false,
        reason: 'Cadastre pelo menos um cupom acima para testar a elegibilidade por Cidade + UF.',
      });
      return;
    }
    const res = isCouponEligibleForBusiness(chosen, {
      city: testBusinessCity,
      uf: testBusinessUf,
    });
    setTestCouponResult(res);
  };

  const handleSendOfficialBroadcast = async () => {
    const msg = broadcastMessage.trim();
    if (msg.length < 5) {
      setBroadcastError('Escreva uma mensagem com pelo menos 5 caracteres.');
      return;
    }
    setBroadcastSending(true);
    setBroadcastError(null);
    try {
      await publishOfficialAnnouncement({
        title: 'Comunicado Oficial Guiaponto',
        message: msg,
      });
      setBroadcastMessage('');
      triggerToast(
        `Comunicado oficial disparado para a central de notificações de todos os negócios cadastrados!`
      );
    } catch (err: any) {
      const errMsg =
        err?.message || 'Não foi possível enviar o comunicado oficial no momento.';
      setBroadcastError(errMsg);
      triggerToast(errMsg);
    } finally {
      setBroadcastSending(false);
    }
  };

  const adminNavItems = [
    {
      id: 'overview',
      label: 'Visão Geral & KPIs',
      icon: BarChart3,
      badge: null
    },
    {
      id: 'businesses',
      label: 'Negócios Cadastrados',
      icon: Building2,
      badge: `${metrics.totalBusinesses}`
    },
    {
      id: 'ads_manager',
      label: 'Gerenciador de Anúncios',
      icon: Megaphone,
      badge: `${adminAds.length}`
    },
    {
      id: 'categories_manager',
      label: 'Categorias e Subcategorias',
      icon: Layers,
      badge: `${liveCategoriesCatalog.length}`
    },
    {
      id: 'subscriptions',
      label: 'Assinaturas & Receita',
      icon: DollarSign,
      badge: 'MRR'
    },
    {
      id: 'moderation',
      label: 'Moderação & Auditoria',
      icon: AlertTriangle,
      badge:
        metrics.pendingModerationCount > 0
          ? `${metrics.pendingModerationCount}`
          : null
    },
    {
      id: 'blog_editor',
      label: 'Editor de Artigos (Blog)',
      icon: BookOpen,
      badge: 'BLOG'
    },
    {
      id: 'video_spotlight',
      label: 'Admin Video Spotlight',
      icon: Video,
      badge: 'OFICIAL'
    },
    {
      id: 'ai_governance',
      label: 'Motor Gemini IA & Cotas',
      icon: Bot,
      badge: 'IA'
    },
    {
      id: 'gmb_requests',
      label: 'Google Meu Negócio',
      icon: MapPin,
      badge: (() => {
        const pending = gmbRequests.filter(
          (r) =>
            r.status === 'requested' ||
            r.status === 'in_progress' ||
            r.status === 'awaiting_verification'
        ).length;
        return pending > 0 ? `${pending}` : null;
      })()
    },
    {
      id: 'settings',
      label: 'Configurações Globais',
      icon: Settings,
      badge: null
    },
    {
      id: 'admin_tutorial',
      label: 'Tutorial do Admin',
      icon: GraduationCap,
      badge: 'ADMIN'
    }
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col md:flex-row font-sans">
      {/* LEFT SIDEBAR NAVIGATION (Desktop fixed / Mobile drawer) */}
      <aside className="hidden md:flex md:w-72 md:sticky md:top-0 md:h-screen md:overflow-y-auto bg-slate-950 text-white border-r border-slate-800 flex-col justify-between shrink-0">
        <div className="p-6 space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#FE3A18] text-white flex items-center justify-center font-black shadow-lg">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <span className="text-base font-black tracking-tight text-white block">
                  Guiaponto Admin
                </span>
                <span className="text-[11px] text-amber-400 font-semibold block">
                  Console Master · Nível Brasil
                </span>
              </div>
            </div>
          </div>

          {/* Admin Navigation Links */}
          <nav className="space-y-1.5">
            {adminNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id as AdminTabId)}
                  className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#FE3A18] text-white shadow-lg shadow-[#FE3A18]/25'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {item.badge && (
                    <span
                      className={`ml-auto px-2 py-0.5 rounded-md text-[10px] font-mono font-black ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-800 text-amber-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Switcher & Back to Home */}
        <div className="p-5 border-t border-slate-800 space-y-2.5">
          {firebaseUser && (
            <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800">
              {firebaseUser.photoURL ? (
                <img
                  src={firebaseUser.photoURL}
                  alt={firebaseProfile?.displayName || 'Admin'}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-emerald-400 shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-emerald-600 text-white text-xs font-black flex items-center justify-center shrink-0">
                  {(firebaseProfile?.displayName || firebaseUser.email || 'A').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-white truncate">
                  {firebaseProfile?.displayName || firebaseUser.displayName || 'Administrador'}
                </span>
                <span className="block text-[10px] text-emerald-400 truncate">
                  {firebaseUser.email}
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onSwitchToMerchantDashboard}
            className="w-full py-3 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <Crown className="w-4 h-4" />
            <span>Ir para Painel do Usuário</span>
          </button>

          <button
            type="button"
            onClick={onBackToHome}
            className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar para a Home Pública</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await signOut();
              onBackToHome();
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-200 hover:text-white font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sair da Conta Admin</span>
          </button>
        </div>
      </aside>

      {/* MOBILE ADMIN DRAWER */}
      <AnimatePresence>
        {mobileAdminMenuOpen && (
          <motion.div
            key="master-admin-mobile-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="md:hidden fixed inset-0 z-[100] flex"
          >
            <div
              onClick={() => setMobileAdminMenuOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
              aria-hidden="true"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="relative z-10 w-[min(86vw,320px)] h-dvh bg-slate-950 text-white border-r border-slate-800 flex flex-col justify-between overflow-y-auto shadow-2xl"
            >
              <div className="p-5 space-y-5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#FE3A18] text-white flex items-center justify-center font-black shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-sm font-black text-white block truncate">
                        Guiaponto Admin
                      </span>
                      <span className="text-[10px] text-amber-400 font-semibold block truncate">
                        Console Master
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileAdminMenuOpen(false)}
                    className="p-2 rounded-xl bg-slate-900 text-slate-400 hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <nav className="space-y-1.5">
                  {adminNavItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id as AdminTabId);
                          setMobileAdminMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          isActive
                            ? 'bg-[#FE3A18] text-white shadow-lg shadow-[#FE3A18]/25'
                            : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                        {item.badge && (
                          <span
                            className={`ml-auto px-2 py-0.5 rounded-md text-[10px] font-mono font-black ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-800 text-amber-400'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className="p-4 border-t border-slate-800 space-y-2">
                {firebaseUser && (
                  <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-300 truncate">
                    <strong className="text-emerald-400">Admin:</strong> {firebaseUser.email}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileAdminMenuOpen(false);
                    onSwitchToMerchantDashboard();
                  }}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Crown className="w-4 h-4 shrink-0" />
                  <span>Ir para Painel do Usuário</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileAdminMenuOpen(false);
                    onBackToHome();
                  }}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span>Voltar para a Home Pública</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setMobileAdminMenuOpen(false);
                    await signOut();
                    onBackToHome();
                  }}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sair da Conta Admin</span>
                </button>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MAIN CONTENT VIEWPORT */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="min-h-16 sm:h-20 py-2.5 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-10 flex items-center justify-between gap-2.5 sm:gap-6 sticky top-0 z-40">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileAdminMenuOpen(true)}
              aria-label="Abrir menu administrativo"
              aria-expanded={mobileAdminMenuOpen}
              className="md:hidden p-2 rounded-xl bg-slate-900 text-white hover:bg-[#FE3A18] transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onBackToHome}
              title="Voltar à Home"
              className="px-2.5 sm:px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-[#FE3A18] text-slate-800 hover:text-white font-bold text-xs flex items-center gap-1.5 sm:gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Voltar à Home</span>
            </button>
            <div className="min-w-0 flex-1">
              <div className="hidden sm:block text-xs font-semibold text-slate-400 truncate">
                Administração Central · Diretório Nacional (Nível Brasil — 26 Estados + DF)
              </div>
              <h1 className="text-sm sm:text-xl font-black text-slate-900 truncate">
                {activeTab === 'overview' && 'Visão Geral da Plataforma & Operações'}
                {activeTab === 'businesses' && 'Negócios Cadastrados · Diretório Nacional'}
                {activeTab === 'ads_manager' && 'Gerenciador de Anúncios • Edição & Moderação de Fotos'}
                {activeTab === 'categories_manager' && 'Categorias e Subcategorias · Catálogo Master'}
                {activeTab === 'subscriptions' && 'Faturamento, Assinaturas & Cupons por Cidade'}
                {activeTab === 'moderation' && 'Fila de Moderação & Auditoria IA'}
                {activeTab === 'blog_editor' && 'Editor de Artigos do Blog • Business Insights'}
                {activeTab === 'video_spotlight' && 'Admin Video Spotlight • Gerenciador de Vídeos Oficiais'}
                {activeTab === 'ai_governance' && 'Governança Gemini IA & Consumo Real'}
                {activeTab === 'gmb_requests' && 'Fila Google Meu Negócio & Serviço Assistido'}
                {activeTab === 'settings' && 'Configurações Globais do Sistema'}
                {activeTab === 'admin_tutorial' && 'Tutorial de Gestão da Plataforma · Somente Admin'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAddBizError(null);
                setShowAddBusinessModal(true);
              }}
              className="px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white font-black text-[11px] sm:text-xs shadow-sm transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Cadastrar Negócio</span>
              <span className="sm:hidden">Cadastrar</span>
            </button>
          </div>
        </header>

        {/* Global Admin Toast Notification */}
        <AnimatePresence>
          {adminToast && (
            <motion.div
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="mx-4 sm:mx-10 mt-4 sm:mt-6 p-3.5 sm:p-4 rounded-2xl bg-slate-950 text-white border border-emerald-500/40 shadow-xl flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold text-emerald-400">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>{adminToast}</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminToast(null)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                ✕
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Workspace Container */}
        <main className="p-4 sm:p-10 space-y-6 sm:space-y-8 max-w-7xl w-full mx-auto">
          {/* ================= TAB 1: OVERVIEW & REGIONAL COMMAND ================= */}
          {activeTab === 'overview' && (
            <div className="space-y-8">
              {/* 4 Primary Executive KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                <div className="bg-white rounded-3xl p-6 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Receita Recorrente (MRR)</span>
                    <DollarSign className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="text-3xl font-black text-slate-900 font-mono tabular-nums">
                    R$ {metrics.networkMrr.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                  </div>
                  <div className="text-xs text-emerald-600 font-semibold">
                    +28,4% vs. mês anterior · ARR R$ {(metrics.networkMrr * 12).toLocaleString('pt-BR')}
                  </div>
                </div>

                <div className="bg-white rounded-3xl p-6 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Negócios Gerenciados</span>
                    <Building2 className="w-4 h-4 text-[#FE3A18]" />
                  </div>
                  <div className="text-3xl font-black text-slate-900 font-mono tabular-nums">
                    {metrics.totalBusinesses}
                  </div>
                  <div className="text-xs text-slate-500">
                    {metrics.verifiedCount} verificados ·{' '}
                    <strong className="text-amber-600">{metrics.pendingCount} pendentes</strong>
                  </div>
                </div>

                <div className="bg-white rounded-3xl p-6 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Conversão Freemium → Pro</span>
                    <Crown className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="text-3xl font-black text-slate-900 font-mono tabular-nums">
                    {metrics.conversionRatePct}%
                  </div>
                  <div className="text-xs text-slate-500">
                    {metrics.paidSubscribers} assinantes pagos ({metrics.premiumCount} Pro · {metrics.enterpriseCount} Agência)
                  </div>
                </div>

                <div className="bg-white rounded-3xl p-6 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Leads Gerados no WhatsApp</span>
                    <MessageSquare className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="text-3xl font-black text-slate-900 font-mono tabular-nums">
                    {metrics.totalWhatsappLeads.toLocaleString('pt-BR')}
                  </div>
                  <div className="text-xs text-emerald-600 font-semibold">
                    {metrics.totalMonthlyClicks.toLocaleString('pt-BR')} cliques auditados no Brasil
                  </div>
                </div>
              </div>

              {/* Pending Approvals & Moderation Quick Action Box */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Pending Business Verifications */}
                <div className="lg:col-span-7 min-w-0 bg-white rounded-3xl p-4 sm:p-7 border border-slate-200 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                    <div className="min-w-0">
                      <h3 className="text-base sm:text-lg font-black text-slate-900">
                        Negócios Aguardando Verificação Documental / CNPJ
                      </h3>
                      <p className="text-xs text-slate-500">
                        Aprove o cadastro para liberar o selo oficial de segurança no diretório Guiaponto Brasil.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('businesses')}
                      className="text-xs font-bold text-[#FE3A18] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Ver Todos →
                    </button>
                  </div>

                  {businesses.filter((b) => b.status === 'Pendente Auditoria').length === 0 ? (
                    <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center text-xs font-bold text-emerald-800">
                      Todos os negócios cadastrados no Brasil já foram auditados e verificados!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {businesses
                        .filter((b) => b.status === 'Pendente Auditoria')
                        .map((biz) => (
                          <div
                            key={biz.id}
                            className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-black text-sm text-slate-900">
                                  {biz.name}
                                </span>
                                <span className="text-xs text-slate-500">
                                  · {biz.neighborhood}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 font-mono break-words">
                                CNPJ: {biz.cnpj} · Resp: {biz.ownerName} · Plano: {biz.plan}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleVerifyBusiness(biz.id)}
                                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Aprovar CNPJ</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleChangeBusinessPlan(biz.id, 'Pro')
                                }
                                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold text-xs cursor-pointer"
                              >
                                Ativar Pro
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                {/* Plan Distribution Breakdown */}
                <div className="lg:col-span-5 min-w-0 bg-slate-950 text-white rounded-3xl p-4 sm:p-7 border border-slate-800 space-y-5 flex flex-col justify-between">
                  <div className="space-y-2">
                    <span className="text-xs font-bold text-amber-400">
                      DISTRIBUIÇÃO DA CARTEIRA DE ASSINATURAS
                    </span>
                    <h3 className="text-lg font-black text-white">
                      Funil de Monetização Ativo no Brasil
                    </h3>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold">
                        <span className="text-slate-300">Plano Gratuito (Porta de Entrada)</span>
                        <span className="font-mono text-slate-400">{metrics.freeCount} negócios</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-slate-400 rounded-full"
                          style={{
                            width: `${(metrics.freeCount / Math.max(1, metrics.totalBusinesses)) * 100}%`
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold">
                        <span className="text-amber-300">Plano Pro (R$ 24,75–49,90)</span>
                        <span className="font-mono text-amber-400">{metrics.premiumCount} negócios</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#FE3A18] rounded-full"
                          style={{
                            width: `${(metrics.premiumCount / Math.max(1, metrics.totalBusinesses)) * 100}%`
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold">
                        <span className="text-purple-300">Agência (Sob consulta)</span>
                        <span className="font-mono text-purple-400">{metrics.enterpriseCount} negócios</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-purple-500 rounded-full"
                          style={{
                            width: `${(metrics.enterpriseCount / Math.max(1, metrics.totalBusinesses)) * 100}%`
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('subscriptions')}
                    className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs transition-all cursor-pointer"
                  >
                    Gerenciar Faturas & Cupons de Desconto →
                  </button>
                </div>
              </div>

              {/* Integrated Brazil National Growth Heatmap */}
              <SorocabaGrowthHeatmap
                businessName="Rede Global Guiaponto Brasil"
                baseNeighborhood="São Paulo"
              />
            </div>
          )}

          {/* ================= TAB 2: NEGÓCIOS CADASTRADOS ================= */}
          {activeTab === 'businesses' && (
            <div className="space-y-6">
              {/* Info banner: Empresas + Anúncios criados */}
              <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-slate-900 tabular-nums">
                    Negócios Cadastrados ({filteredBusinesses.length}{' '}
                    {filteredBusinesses.length === 1 ? 'empresa' : 'empresas'} · {adminAds.length}{' '}
                    {adminAds.length === 1 ? 'anúncio criado' : 'anúncios criados'})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Visualize todas as empresas cadastradas e todos os anúncios criados por cada uma, com edição completa, moderação de fotos, status e destaque direto pelo Admin.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const nextState: Record<string, boolean> = {};
                      const anyCollapsed = filteredBusinesses.some(
                        (b) => !isBizAdsExpanded(b.id, (adsByBusinessId[b.id] || []).length)
                      );
                      filteredBusinesses.forEach((b) => {
                        nextState[b.id] = anyCollapsed;
                      });
                      setExpandedBizAds(nextState);
                    }}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Megaphone className="w-3.5 h-3.5 text-[#FE3A18]" />
                    <span>Expandir / Recolher anúncios</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddBizError(null);
                      setShowAddBusinessModal(true);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Cadastrar Negócio</span>
                  </button>
                </div>
              </div>

              {/* Dedicated Multi-Field Search & Filter Bar */}
              <div className="bg-white rounded-3xl p-4 sm:p-6 border border-slate-200 shadow-xs space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                  {/* Main Text Search */}
                  <div className="sm:col-span-2 lg:col-span-5">
                    <label
                      htmlFor="admin-businesses-search"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      Buscar negócio ou anúncio
                    </label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#FE3A18] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-businesses-search"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Nome da empresa, anúncio, responsável, CNPJ, e-mail ou WhatsApp..."
                        className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Limpar busca"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* City / Neighborhood Search */}
                  <div className="lg:col-span-3">
                    <label
                      htmlFor="admin-businesses-city-search"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      Cidade ou bairro
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-businesses-city-search"
                        type="text"
                        list="admin-businesses-city-suggestions"
                        value={citySearchQuery}
                        onChange={(e) => setCitySearchQuery(e.target.value)}
                        placeholder="Ex.: São Paulo, Sorocaba, Centro..."
                        className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FE3A18] focus:ring-2 focus:ring-[#FE3A18]/15 focus:outline-none"
                      />
                      <datalist id="admin-businesses-city-suggestions">
                        {availableBusinessCities.map((city) => (
                          <option key={city} value={city} />
                        ))}
                      </datalist>
                      {citySearchQuery && (
                        <button
                          type="button"
                          onClick={() => setCitySearchQuery('')}
                          aria-label="Limpar cidade"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* State (UF) Filter */}
                  <div className="lg:col-span-2">
                    <label
                      htmlFor="admin-businesses-uf-filter"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      Estado (UF)
                    </label>
                    <select
                      id="admin-businesses-uf-filter"
                      value={ufFilter}
                      onChange={(e) => setUfFilter(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-800 focus:bg-white focus:border-[#FE3A18] focus:outline-none cursor-pointer"
                    >
                      <option value="Todos">Todos (BR)</option>
                      {BRAZIL_UF_OPTIONS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Category Filter */}
                  <div className="lg:col-span-2">
                    <label
                      htmlFor="admin-businesses-category-filter"
                      className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5"
                    >
                      Categoria
                    </label>
                    <select
                      id="admin-businesses-category-filter"
                      value={bizCategoryFilter}
                      onChange={(e) => setBizCategoryFilter(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-semibold text-slate-800 focus:bg-white focus:border-[#FE3A18] focus:outline-none cursor-pointer"
                    >
                      <option value="Todas">Todas</option>
                      {availableBusinessCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Secondary Row: Plan, Status, Clear & Refresh */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">Plano:</span>
                    {['Todos', 'Gratuito', 'Pro', 'Agência'].map((plan) => (
                      <button
                        key={plan}
                        type="button"
                        onClick={() => setPlanFilter(plan)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          planFilter === plan
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        }`}
                      >
                        {plan}
                      </button>
                    ))}

                    <span className="text-xs font-bold text-slate-500 ml-1">Status:</span>
                    {['Todos', 'Verificado', 'Pendente Auditoria', 'Suspenso'].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          statusFilter === st
                            ? 'bg-[#FE3A18] text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasActiveBusinessFilters && (
                      <button
                        type="button"
                        onClick={handleClearBusinessFilters}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Limpar filtros</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void refreshAdminLiveEntities(true)}
                      disabled={isSyncingLiveData}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingLiveData ? 'animate-spin' : ''}`} />
                      <span>{isSyncingLiveData ? 'Atualizando...' : 'Atualizar lista'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Businesses Management Table with Per-Company Created Ads & Admin Editing */}
              <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                        <th className="py-4 px-5">Empresa & Anúncios</th>
                        <th className="py-4 px-5">Cidade / UF & Bairro</th>
                        <th className="py-4 px-5">Plano & Ciclo</th>
                        <th className="py-4 px-5">Status</th>
                        <th className="py-4 px-5 text-right">Cliques / Leads</th>
                        <th className="py-4 px-5 text-right">Ações Admin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                      {filteredBusinesses.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 px-5 text-center">
                            <p className="text-sm font-semibold text-slate-600">
                              Nenhum negócio cadastrado corresponde à busca ou aos filtros atuais.
                            </p>
                            {hasActiveBusinessFilters && (
                              <button
                                type="button"
                                onClick={handleClearBusinessFilters}
                                className="mt-3 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <X className="w-3.5 h-3.5" />
                                Limpar busca e filtros
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredBusinesses.map((biz) => {
                          const bizAds = adsByBusinessId[biz.id] || [];
                          const expanded = isBizAdsExpanded(biz.id, bizAds.length);
                          const aggregatedClicks =
                            biz.monthlyClicks > 0
                              ? biz.monthlyClicks
                              : bizAds.reduce((acc, item) => acc + (item.clicks || 0), 0);

                          return (
                            <React.Fragment key={biz.id}>
                              <tr className="hover:bg-slate-50/80 transition-colors">
                                <td className="py-4 px-5 align-top">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="font-black text-slate-900">{biz.name}</span>
                                    <span className="text-[11px] font-semibold text-slate-500">
                                      {biz.source === 'firestore'
                                        ? '· Firestore'
                                        : biz.source === 'local'
                                        ? '· Novo Cadastro'
                                        : ''}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-500 mt-0.5">
                                    Resp: {biz.ownerName} · <span className="font-mono">{biz.cnpj}</span>
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                                    WhatsApp: {biz.whatsapp || 'Não informado'}
                                  </div>
                                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleBizAdsExpanded(biz.id, expanded)}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                                        bizAds.length > 0
                                          ? 'bg-orange-50/80 border-[#FE3A18]/25 text-[#FE3A18] hover:bg-orange-100/70'
                                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      <Megaphone className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        {bizAds.length}{' '}
                                        {bizAds.length === 1 ? 'anúncio criado' : 'anúncios criados'}
                                      </span>
                                      {expanded ? (
                                        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                      ) : (
                                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenCreateAdForBusiness(biz)}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#FE3A18] cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      Novo anúncio
                                    </button>
                                  </div>
                                </td>

                                <td className="py-4 px-5 align-top">
                                  <div className="font-extrabold text-slate-900 flex items-center gap-1">
                                    <MapPin className="w-3.5 h-3.5 text-[#FE3A18] shrink-0" />
                                    <span>{biz.city || 'Cidade / UF não informada'}</span>
                                  </div>
                                  {biz.neighborhood && (
                                    <div className="text-xs text-slate-600 mt-0.5">
                                      Bairro: <strong className="font-semibold">{biz.neighborhood}</strong>
                                    </div>
                                  )}
                                  {biz.address && (
                                    <div
                                      className="text-[11px] text-slate-500 mt-0.5 max-w-xs truncate"
                                      title={biz.address}
                                    >
                                      {biz.address}
                                    </div>
                                  )}
                                  <div className="text-[11px] text-slate-500 mt-1">
                                    {biz.category}
                                    {biz.subcategory ? ` · ${biz.subcategory}` : ''}
                                  </div>
                                  {biz.featuredInNeighborhood && (
                                    <span className="text-[11px] font-bold text-[#FE3A18] block mt-0.5">
                                      ★ Destaque na Região
                                    </span>
                                  )}
                                </td>

                                <td className="py-4 px-5 align-top">
                                  <select
                                    value={biz.plan}
                                    onChange={(e) =>
                                      handleChangeBusinessPlan(
                                        biz.id,
                                        e.target.value as 'Gratuito' | 'Pro' | 'Agência'
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 font-bold text-xs text-slate-900 cursor-pointer focus:outline-none focus:border-[#FE3A18]"
                                  >
                                    <option value="Gratuito">Gratuito (R$ 0)</option>
                                    <option value="Pro">Pro (R$ 24,75)</option>
                                    <option value="Agência">Agência (Sob consulta)</option>
                                  </select>
                                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                                    MRR: R$ {biz.mrrContribution.toFixed(2).replace('.', ',')} ({biz.billingCycle})
                                  </div>
                                </td>

                                <td className="py-4 px-5 align-top">
                                  <span
                                    className={`font-bold text-xs ${
                                      biz.status === 'Verificado'
                                        ? 'text-emerald-700'
                                        : biz.status === 'Pendente Auditoria'
                                        ? 'text-amber-700'
                                        : 'text-rose-700'
                                    }`}
                                  >
                                    {biz.status}
                                  </span>
                                </td>

                                <td className="py-4 px-5 align-top text-right font-mono tabular-nums">
                                  <div className="font-bold text-slate-900">
                                    {aggregatedClicks.toLocaleString('pt-BR')} cliques
                                  </div>
                                  <div className="text-xs text-emerald-600 font-semibold">
                                    {biz.whatsappLeads} leads WhatsApp
                                  </div>
                                </td>

                                <td className="py-4 px-5 align-top text-right">
                                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    {biz.status === 'Pendente Auditoria' && (
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyBusiness(biz.id)}
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer whitespace-nowrap shrink-0"
                                        title="Aprovar e Verificar Empresa"
                                      >
                                        Verificar
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleToggleFeatured(biz.id)}
                                      className={`px-2.5 py-1.5 rounded-lg font-bold text-xs cursor-pointer border whitespace-nowrap shrink-0 ${
                                        biz.featuredInNeighborhood
                                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                                          : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                                      }`}
                                      title="Alternar destaque no topo do bairro"
                                    >
                                      {biz.featuredInNeighborhood ? 'Topo ★' : 'Destacar'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleSuspendBusiness(biz.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      {biz.status === 'Suspenso' ? 'Reativar' : 'Suspender'}
                                    </button>
                                    {confirmDeleteBizId === biz.id ? (
                                      <span className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteBusiness(biz.id)}
                                          className="text-[11px] font-extrabold text-rose-700 hover:underline cursor-pointer"
                                        >
                                          Excluir
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteBizId(null)}
                                          className="text-[11px] font-semibold text-slate-500 cursor-pointer"
                                        >
                                          Cancelar
                                        </button>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteBizId(biz.id)}
                                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                                        title="Excluir empresa"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {/* Expandable Per-Company Ads Listing & Admin Edit Controls */}
                              {expanded && (
                                <tr className="bg-slate-50/75">
                                  <td colSpan={6} className="px-5 py-4">
                                    <div className="space-y-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                                          <Megaphone className="w-3.5 h-3.5 text-[#FE3A18] shrink-0" />
                                          <span>
                                            Anúncios criados por <strong className="text-slate-900">{biz.name}</strong>{' '}
                                            <span className="text-slate-500 font-normal tabular-nums">
                                              ({bizAds.length})
                                            </span>
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenCreateAdForBusiness(biz)}
                                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                          Criar anúncio para esta empresa
                                        </button>
                                      </div>

                                      {bizAds.length === 0 ? (
                                        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                                          <span>Esta empresa ainda não possui anúncios publicados.</span>
                                          <button
                                            type="button"
                                            onClick={() => handleOpenCreateAdForBusiness(biz)}
                                            className="font-bold text-[#FE3A18] hover:underline cursor-pointer"
                                          >
                                            Criar primeiro anúncio →
                                          </button>
                                        </div>
                                      ) : (
                                        <div className="space-y-2">
                                          {bizAds.map((ad) => {
                                            const isBusy = busyAdId === ad.id;
                                            return (
                                              <div
                                                key={ad.id}
                                                className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                                              >
                                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                                  {ad.image ? (
                                                    <img
                                                      src={ad.image}
                                                      alt={ad.title}
                                                      referrerPolicy="no-referrer"
                                                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                                                    />
                                                  ) : (
                                                    <div className="w-12 h-12 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                                                      <Megaphone className="w-4 h-4" />
                                                    </div>
                                                  )}

                                                  <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                                      <span className="font-bold text-slate-900 text-xs sm:text-sm">
                                                        {ad.title}
                                                      </span>
                                                      <span
                                                        className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                                                          ad.status === 'Ativo'
                                                            ? 'text-emerald-700'
                                                            : ad.status === 'Pausado'
                                                            ? 'text-amber-700'
                                                            : ad.status === 'Expirado'
                                                            ? 'text-rose-700'
                                                            : 'text-slate-600'
                                                        }`}
                                                      >
                                                        {ad.status === 'Ativo' ? (
                                                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                                                        ) : ad.status === 'Pausado' ? (
                                                          <PauseCircle className="w-3 h-3 shrink-0" />
                                                        ) : (
                                                          <Clock className="w-3 h-3 shrink-0" />
                                                        )}
                                                        {ad.status}
                                                      </span>
                                                      {ad.featured && (
                                                        <span className="text-[11px] font-bold text-[#FE3A18]">
                                                          · ★ Destaque
                                                        </span>
                                                      )}
                                                    </div>

                                                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                                      <span>{ad.category}</span>
                                                      {ad.subcategory && (
                                                        <>
                                                          <span aria-hidden="true">·</span>
                                                          <span>{ad.subcategory}</span>
                                                        </>
                                                      )}
                                                      <span aria-hidden="true">·</span>
                                                      <span>{ad.city}</span>
                                                      <span aria-hidden="true">·</span>
                                                      <span className="font-semibold text-slate-700">
                                                        {ad.price}
                                                      </span>
                                                      <span aria-hidden="true">·</span>
                                                      <span className="tabular-nums">
                                                        {ad.clicks.toLocaleString('pt-BR')} cliques ·{' '}
                                                        {ad.impressions.toLocaleString('pt-BR')} impressões
                                                      </span>
                                                    </div>

                                                    {ad.description && (
                                                      <p className="text-xs text-slate-600 mt-1 line-clamp-1">
                                                        {ad.description}
                                                      </p>
                                                    )}
                                                  </div>
                                                </div>

                                                {/* Admin Edit & Moderation Controls for Each Ad */}
                                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                                  <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => handleOpenEditAdFromBusinesses(ad)}
                                                    className="px-3 py-1.5 rounded-lg bg-[#FE3A18] hover:bg-[#e33315] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                                                  >
                                                    <Edit3 className="w-3.5 h-3.5" />
                                                    Editar anúncio
                                                  </button>
                                                  <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => void handleAdminQuickToggleAdStatus(ad)}
                                                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                                                  >
                                                    {ad.status === 'Ativo' ? (
                                                      <>
                                                        <PauseCircle className="w-3.5 h-3.5" />
                                                        Pausar
                                                      </>
                                                    ) : (
                                                      <>
                                                        <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                                                        Ativar
                                                      </>
                                                    )}
                                                  </button>
                                                  <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => void handleAdminQuickToggleAdFeatured(ad)}
                                                    className={`px-2.5 py-1.5 rounded-lg font-bold text-xs border cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                                                      ad.featured
                                                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                                    }`}
                                                  >
                                                    {ad.featured ? 'Destaque ★' : 'Destacar'}
                                                  </button>
                                                  {confirmDeleteAdId === ad.id ? (
                                                    <span className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                                                      <button
                                                        type="button"
                                                        onClick={() => void handleAdminDeleteAdInline(ad)}
                                                        className="text-[11px] font-extrabold text-rose-700 hover:underline cursor-pointer"
                                                      >
                                                        Confirmar
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={() => setConfirmDeleteAdId(null)}
                                                        className="text-[11px] font-semibold text-slate-500 cursor-pointer"
                                                      >
                                                        Cancelar
                                                      </button>
                                                    </span>
                                                  ) : (
                                                    <button
                                                      type="button"
                                                      disabled={isBusy}
                                                      onClick={() => setConfirmDeleteAdId(ad.id)}
                                                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer disabled:opacity-60"
                                                      title="Excluir anúncio"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  )}
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Unlinked / Standalone Ads (ensures 100% of created ads are visible and editable here) */}
              {filteredUnlinkedAds.length > 0 && (
                <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-slate-900 tabular-nums">
                        Outros anúncios publicados sem ficha de empresa vinculada ({filteredUnlinkedAds.length}
                        {filteredUnlinkedAds.length !== unlinkedAds.length ? ` de ${unlinkedAds.length}` : ''})
                      </h3>
                      <p className="text-xs text-slate-500">
                        Anúncios criados diretamente no Firestore que o Admin também pode editar, moderar ou vincular a uma empresa.
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {filteredUnlinkedAds.map((ad) => (
                      <div
                        key={ad.id}
                        className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-bold text-slate-900 text-xs sm:text-sm">
                              {ad.title}
                            </span>
                            <span className="text-xs font-semibold text-slate-600">
                              · {ad.businessName}
                            </span>
                            <span
                              className={`text-[11px] font-bold ${
                                ad.status === 'Ativo'
                                  ? 'text-emerald-700'
                                  : ad.status === 'Pausado'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              · {ad.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {ad.category} · {ad.city} · {ad.price} ·{' '}
                            <span className="tabular-nums">{ad.clicks} cliques</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenEditAdFromBusinesses(ad)}
                            className="px-3 py-1.5 rounded-lg bg-[#FE3A18] hover:bg-[#e33315] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Editar anúncio
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAdminQuickToggleAdStatus(ad)}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {ad.status === 'Ativo' ? 'Pausar' : 'Ativar'}
                          </button>
                          {confirmDeleteAdId === ad.id ? (
                            <span className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                              <button
                                type="button"
                                onClick={() => void handleAdminDeleteAdInline(ad)}
                                className="text-[11px] font-extrabold text-rose-700 hover:underline cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAdId(null)}
                                className="text-[11px] font-semibold text-slate-500 cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAdId(ad.id)}
                              className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                              title="Excluir anúncio"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 2B: GERENCIADOR DE ANÚNCIOS (ADMIN) ================= */}
          {activeTab === 'ads_manager' && (
            <AdminAdsManagerSection
              ads={adminAds}
              businessNames={uniqueBusinessNames}
              isLoading={isSyncingLiveData}
              onRefresh={() => refreshAdminLiveEntities(true)}
              onAdsChange={setAdminAds}
              onNotify={triggerToast}
            />
          )}

          {/* ================= TAB 2C: CATEGORIAS E SUBCATEGORIAS (ADMIN MASTER) ================= */}
          {activeTab === 'categories_manager' && (
            <AdminCategoriesManagerSection onNotify={triggerToast} />
          )}

          {/* ================= TAB 3: FATURAMENTO, ASSINATURAS & CUPONS ================= */}
          {activeTab === 'subscriptions' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
                {/* Recent Invoices Ledger */}
                <div className="lg:col-span-7 min-w-0 bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-5">
                  <div>
                    <h3 className="text-lg font-black text-slate-900">
                      Faturas & Transações Recentes de Assinaturas
                    </h3>
                    <p className="text-xs text-slate-500">
                      Pagamentos processados via PIX Instantâneo, Cartão em 12x e Boleto B2B em todo o Brasil.
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                          <th className="py-3.5 px-4">Fatura / Data</th>
                          <th className="py-3.5 px-4">Negócio Assinante</th>
                          <th className="py-3.5 px-4">Plano / Método</th>
                          <th className="py-3.5 px-4 text-right">Valor</th>
                          <th className="py-3.5 px-4 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {invoices.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 px-4 text-center text-xs text-slate-500">
                              Nenhuma fatura registrada ainda.
                            </td>
                          </tr>
                        ) : (
                          invoices.map((inv) => (
                            <tr key={inv.id} className="hover:bg-slate-50">
                              <td className="py-3.5 px-4 font-mono">
                                <div className="font-bold text-slate-900">{inv.id}</div>
                                <div className="text-slate-400">{inv.date}</div>
                              </td>
                              <td className="py-3.5 px-4 font-bold text-slate-900">
                                {inv.businessName}
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="font-semibold text-slate-800">
                                  {inv.plan} ({inv.cycle})
                                </div>
                                <div className="text-slate-400">{inv.paymentMethod}</div>
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono font-black text-slate-900 tabular-nums">
                                R$ {inv.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                <span
                                  className={`font-bold ${
                                    inv.status === 'Pago'
                                      ? 'text-emerald-600'
                                      : 'text-amber-600'
                                  }`}
                                >
                                  {inv.status}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Promotional Coupons Manager (Por Cidade + UF ou Todo o Brasil) */}
                <div className="lg:col-span-5 min-w-0 bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-6">
                  <div>
                    <h3 className="text-lg font-black text-slate-900">
                      Cupons de Conversão por Cidade (Cidade + UF)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Configure cupons por Cidade + UF (válidos para todos os bairros da cidade escolhida) ou com abrangência nacional.
                    </p>
                  </div>

                  <form onSubmit={handleCreateCoupon} className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                    {couponError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{couponError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Código do Cupom *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Ex: CURITIBA30"
                          value={newCouponCode}
                          onChange={(e) => setNewCouponCode(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Desconto (%)
                        </label>
                        <input
                          type="number"
                          min="5"
                          max="80"
                          value={newCouponDiscount}
                          onChange={(e) => setNewCouponDiscount(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Abrangência
                        </label>
                        <select
                          value={newCouponScope}
                          onChange={(e) => setNewCouponScope(e.target.value as 'city' | 'brazil')}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold"
                        >
                          <option value="city">Por Cidade + UF (todos os bairros)</option>
                          <option value="brazil">Todo o Brasil (Nacional)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Plano Alvo
                        </label>
                        <select
                          value={newCouponPlan}
                          onChange={(e) =>
                            setNewCouponPlan(e.target.value as 'Pro' | 'Agência' | 'Todos')
                          }
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold"
                        >
                          <option value="Pro">Plano Pro</option>
                          <option value="Agência">Plano Agência</option>
                          <option value="Todos">Todos os Planos</option>
                        </select>
                      </div>
                    </div>

                    {newCouponScope === 'city' && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Cidade *
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="Ex: Curitiba, Campinas, Goiânia..."
                            value={newCouponCity}
                            onChange={(e) => setNewCouponCity(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            UF *
                          </label>
                          <select
                            value={newCouponUf}
                            onChange={(e) => setNewCouponUf(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold"
                          >
                            {BRAZIL_UF_OPTIONS.map((uf) => (
                              <option key={uf} value={uf}>
                                {uf}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={couponSaving}
                      className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-xs cursor-pointer"
                    >
                      {couponSaving ? 'Salvando Cupom...' : '+ Criar Cupom de Desconto'}
                    </button>
                  </form>

                  <div className="space-y-2.5">
                    {coupons.length === 0 ? (
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                        Nenhum cupom ativo no momento. Crie um cupom por Cidade + UF ou Nacional acima.
                      </div>
                    ) : (
                      coupons.map((c) => (
                        <div
                          key={c.id}
                          className="p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-black text-sm text-slate-900">
                                {c.code}
                              </span>
                              <span className="text-xs font-bold text-[#FE3A18]">
                                {c.discountPct}% OFF
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-700 font-semibold mt-0.5 flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-[#FE3A18] shrink-0" />
                              <span>
                                {c.scope === 'city' && c.city && c.uf
                                  ? `${c.city} - ${c.uf} (todos os bairros)`
                                  : 'Todo o Brasil'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                              Usos: {c.usesCount} / {c.maxUses} · Alvo: {c.targetPlan}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleCoupon(c)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                                c.active
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {c.active ? 'Ativo' : 'Pausado'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteCoupon(c.id)}
                              title="Remover cupom"
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Validador de Elegibilidade por Cidade + UF */}
                  {coupons.length > 0 && (
                    <form
                      onSubmit={handleTestCouponEligibility}
                      className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5"
                    >
                      <div className="text-xs font-black text-slate-900">
                        Validar Elegibilidade por Cidade + UF
                      </div>
                      <select
                        value={testCouponId || coupons[0]?.id || ''}
                        onChange={(e) => {
                          setTestCouponId(e.target.value);
                          setTestCouponResult(null);
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold"
                      >
                        {coupons.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} ({c.scope === 'city' ? `${c.city} - ${c.uf}` : 'Brasil'})
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={testBusinessCity}
                          onChange={(e) => {
                            setTestBusinessCity(e.target.value);
                            setTestCouponResult(null);
                          }}
                          placeholder="Cidade do negócio"
                          className="col-span-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                        />
                        <select
                          value={testBusinessUf}
                          onChange={(e) => {
                            setTestBusinessUf(e.target.value);
                            setTestCouponResult(null);
                          }}
                          className="px-2 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold"
                        >
                          {BRAZIL_UF_OPTIONS.map((uf) => (
                            <option key={uf} value={uf}>
                              {uf}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={testBusinessNeighborhood}
                          onChange={(e) => {
                            setTestBusinessNeighborhood(e.target.value);
                            setTestCouponResult(null);
                          }}
                          placeholder="Bairro (opcional, não restringe)"
                          className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                        />
                        <button
                          type="submit"
                          className="px-3.5 py-2 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white font-bold text-xs cursor-pointer shrink-0"
                        >
                          Validar
                        </button>
                      </div>
                      {testCouponResult && (
                        <div
                          className={`p-2.5 rounded-xl text-[11px] font-bold ${
                            testCouponResult.eligible
                              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border border-rose-200 text-rose-800'
                          }`}
                        >
                          {testCouponResult.reason}
                        </div>
                      )}
                    </form>
                  )}
                </div>
              </div>

              {/* Mercado Pago Gateway & Webhooks Monitor */}
              <MercadoPagoGatewayStatusPanel
                onOpenCheckout={(plan) => {
                  setAdminMpPlanId(plan || 'premium');
                  setAdminMpModalOpen(true);
                }}
              />
            </div>
          )}

          {/* ================= TAB 4: MODERAÇÃO DE ANÚNCIOS & AVALIAÇÕES ================= */}
          {activeTab === 'moderation' && (
            <div className="bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h3 className="text-lg font-black text-slate-900">
                    Central de Auditoria de Conteúdo, Avaliações e Anúncios IA
                  </h3>
                  <p className="text-xs text-slate-500">
                    Mantenha a qualidade e veracidade das avaliações e anúncios publicados no Guiaponto Brasil.
                  </p>
                </div>
                <span className="text-xs font-mono font-bold text-slate-600">
                  {metrics.pendingModerationCount} itens pendentes de revisão
                </span>
              </div>

              <div className="space-y-4">
                {moderationQueue.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 max-w-3xl min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-black text-[#FE3A18]">{item.type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-bold text-slate-900">{item.businessName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500">{item.neighborhood}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-400">{item.createdAt}</span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                        "{item.content}"
                      </p>
                      <div className="text-[11px] text-slate-500">
                        Autor: <strong>{item.authorName}</strong> · Filtro Gemini Safety:{' '}
                        <strong
                          className={
                            item.aiRiskScore === 'Possível Spam'
                              ? 'text-rose-600'
                              : 'text-emerald-600'
                          }
                        >
                          {item.aiRiskScore}
                        </strong>{' '}
                        · Status atual: <strong>{item.status}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleModerationDecision(item.id, 'Aprovado')}
                        className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer ${
                          item.status === 'Aprovado'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Aprovar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleModerationDecision(item.id, 'Rejeitado')}
                        className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer ${
                          item.status === 'Rejeitado'
                            ? 'bg-rose-600 text-white'
                            : 'bg-white border border-slate-200 hover:bg-rose-50 text-rose-700'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Bloquear / Spam</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================= TAB 5: GOVERNANÇA GEMINI IA & COTAS ================= */}
          {activeTab === 'ai_governance' && (
            <div className="space-y-6">
              <div className="bg-slate-950 text-white rounded-3xl p-4 sm:p-8 border border-slate-800 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
                  <div>
                    <span className="text-xs font-bold text-amber-400">
                      CONSUMO REAL E GOVERNANÇA DE INTELIGÊNCIA ARTIFICIAL
                    </span>
                    <h3 className="text-xl sm:text-2xl font-black text-white mt-1">
                      Consumo dos Módulos Gemini IA no Ecossistema Guiaponto
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Total real registrado no servidor: <strong className="text-white font-mono">{geminiMetrics.totalCalls}</strong> chamada(s). Sem dados ilustrativos ou percentuais estimados.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono text-emerald-400">
                      Proxy Server-Side Ativo (/api/gemini/*)
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadGeminiUsageMetrics()}
                      disabled={loadingGeminiMetrics}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingGeminiMetrics ? 'animate-spin' : ''}`} />
                      <span>Atualizar</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      module: 'Cacilda AI Ad Studio & Assistente IA',
                      count: Number(geminiMetrics.modules?.copyAssistant || 0),
                      unit: 'gerações registradas',
                      planAccess: freePlanAiAssistantEnabled
                        ? `Gratuito: ${freePlanAiAssistantQuota} uso(s) | Pro: Ilimitado`
                        : 'Exclusivo Pro & VIP'
                    },
                    {
                      module: 'Otimizador de Anúncios IA',
                      count: Number(geminiMetrics.modules?.adOptimizer || 0),
                      unit: 'análises registradas',
                      planAccess: freePlanAdOptimizerEnabled
                        ? `Gratuito: ${freePlanAdOptimizerQuota} análise(s) | Pro: Ilimitado`
                        : 'Exclusivo Pro & VIP'
                    },
                    {
                      module: 'Categorização Inteligente & Voz IA',
                      count:
                        Number(geminiMetrics.modules?.smartCategories || 0) +
                        Number(geminiMetrics.modules?.ttsNarration || 0),
                      unit: 'execuções registradas',
                      planAccess: 'Ativo na plataforma'
                    },
                    {
                      module: 'AI Local Trends Brasil',
                      count: Number(geminiMetrics.modules?.localTrends || 0),
                      unit: 'análises registradas',
                      planAccess: 'Exclusivo Pro & Agência'
                    }
                  ].map((mod) => (
                    <div
                      key={mod.module}
                      className="bg-slate-900 rounded-2xl p-5 border border-slate-800 space-y-2"
                    >
                      <div className="text-xs font-bold text-amber-400">{mod.module}</div>
                      <div className="text-2xl font-black text-white font-mono tabular-nums">
                        {mod.count.toLocaleString('pt-BR')}
                      </div>
                      <div className="text-xs text-slate-400 font-semibold">
                        {mod.count === 0 ? 'Sem uso registrado' : mod.unit}
                      </div>
                      <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800">
                        Regra: {mod.planAccess}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 5B: EDITOR DE ARTIGOS DO BLOG ================= */}
          {activeTab === 'blog_editor' && (
            <MasterBlogArticleEditor onNotify={triggerToast} />
          )}

          {/* ================= TAB 5C: ADMIN VIDEO SPOTLIGHT (CURADORIA OFICIAL) ================= */}
          {activeTab === 'video_spotlight' && (
            <div className="space-y-6">
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-2xl bg-[#FE3A18] text-white flex items-center justify-center font-black shadow-lg shrink-0">
                    <Video className="w-6 h-6" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] uppercase font-black tracking-widest text-[#FE3A18]">
                        Canal Oficial Master Admin
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        Transmissão Global
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-black text-white">
                      Gerenciamento do Admin Video Spotlight
                    </h3>
                    <p className="text-xs text-slate-400">
                      Conectado como administrador ({firebaseUser?.email || 'surfads01@gmail.com'}), seus novos tutoriais e comunicados aparecem automaticamente no Escritório Virtual de todos os negócios parceiros.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-3.5 py-1.5 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5 whitespace-nowrap">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    Permissão de Publicação Ativa
                  </span>
                </div>
              </div>

              <AdminVideoSpotlight
                isAdmin={isAdmin}
                isDarkMode={false}
                onAddXp={(points, reason) => {
                  triggerToast(`+${points} XP: ${reason}`);
                }}
              />
            </div>
          )}

          {/* ================= TAB 5B: GOOGLE MEU NEGÓCIO (FILA DE SERVIÇO ASSISTIDO) ================= */}
          {activeTab === 'gmb_requests' && (
            <AdminGmbRequestsSection
              requests={gmbRequests}
              onRefresh={refreshGmbRequests}
              onNotifyToast={triggerToast}
            />
          )}

          {/* ================= TAB 5D: TUTORIAL DE GESTÃO (SOMENTE ADMIN) ================= */}
          {activeTab === 'admin_tutorial' && (
            <AdminPlatformTutorialTab
              onNavigateTab={(tab) => setActiveTab(tab)}
              onOpenMerchantDashboard={onSwitchToMerchantDashboard}
              onNotify={triggerToast}
            />
          )}

          {/* ================= TAB 6: CONFIGURAÇÕES GLOBAIS DO SISTEMA ================= */}
          {activeTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
              <div className="lg:col-span-7 min-w-0 bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="min-w-0">
                    <span className="text-[11px] font-black uppercase tracking-wider text-[#FE3A18]">
                      Setup Global do Plano Gratuito (Freemium)
                    </span>
                    <h3 className="text-lg font-black text-slate-900">
                      Regras do Plano Gratuito (1 Anúncio Simples · Sem IA)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Padrão oficial: o Plano Gratuito permite 1 anúncio simples manual sem assistência da IA. Recursos de IA ficam reservados aos planos pagos.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFreePlanAdLimit(1);
                      setFreePlanAiAssistantEnabled(false);
                      setFreePlanAiAssistantQuota(0);
                      setFreePlanAdOptimizerEnabled(false);
                      setFreePlanAdOptimizerQuota(0);
                      triggerToast(
                        'Preset padrão aplicado: Plano Gratuito com 1 anúncio simples manual e sem assistência da IA!'
                      );
                    }}
                    className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold shrink-0 cursor-pointer text-center"
                  >
                    Restaurar Padrão (1 Anúncio · Sem IA)
                  </button>
                </div>

                <div className="space-y-4">
                  {/* 1. Limite de Criação de Anúncio no Plano Gratuito = 1 */}
                  <div className="p-4 rounded-2xl bg-orange-50/70 border-2 border-[#FE3A18]/30 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900 flex flex-wrap items-center gap-2">
                          <span>1. Limite de Criação de Anúncios (Plano Gratuito)</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#FE3A18] text-white text-[10px] font-black uppercase">
                            Setup Ativo: {freePlanAdLimit} {freePlanAdLimit === 1 ? 'Anúncio' : 'Anúncios'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Define quantos anúncios simultâneos o lojista pode criar e publicar gratuitamente na vitrine nacional.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {[1, 2, 3, 5].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setFreePlanAdLimit(num)}
                            className={`w-8 h-8 rounded-xl font-black text-xs transition-all cursor-pointer ${
                              freePlanAdLimit === num
                                ? 'bg-[#FE3A18] text-white shadow-md shadow-[#FE3A18]/30'
                                : 'bg-white border border-slate-200 text-slate-700 hover:border-[#FE3A18]'
                            }`}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      step="1"
                      value={freePlanAdLimit}
                      onChange={(e) => setFreePlanAdLimit(Number(e.target.value))}
                      className="w-full accent-[#FE3A18] cursor-pointer"
                    />
                  </div>

                  {/* 2. Assistente de IA no Plano Gratuito */}
                  <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-black text-slate-900 flex items-center gap-2">
                          <Bot className="w-4 h-4 text-indigo-600 shrink-0" />
                          <span>2. Assistente de IA no Plano Gratuito (Guiaponto IA Mentor & Studio)</span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Padrão desativado: no Plano Gratuito o lojista cria 1 anúncio simples manualmente, sem assistência da IA.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !freePlanAiAssistantEnabled;
                          setFreePlanAiAssistantEnabled(next);
                          setFreePlanAiAssistantQuota(next ? Math.max(1, freePlanAiAssistantQuota) : 0);
                        }}
                        className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl text-xs font-black shrink-0 cursor-pointer transition-all ${
                          freePlanAiAssistantEnabled
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {freePlanAiAssistantEnabled ? 'Liberado no Gratuito' : 'Bloqueado (Só Pro)'}
                      </button>
                    </div>

                    {freePlanAiAssistantEnabled && (
                      <div className="pt-2 border-t border-indigo-200/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-indigo-950">
                          Cota mensal do Assistente de IA no Plano Gratuito:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { label: '1 Geração/Consulta IA', val: 1 },
                            { label: '3 Consultas/mês', val: 3 },
                            { label: '5 Consultas/mês', val: 5 }
                          ].map((opt) => (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => setFreePlanAiAssistantQuota(opt.val)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                                freePlanAiAssistantQuota === opt.val
                                  ? 'bg-indigo-950 text-white'
                                  : 'bg-white border border-indigo-200 text-indigo-900 hover:bg-indigo-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. Otimizador de Anúncios IA no Plano Gratuito */}
                  <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-black text-slate-900 flex items-center gap-2">
                          <Sliders className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>3. Otimizador de Anúncios IA no Plano Gratuito (AI Ad Optimizer)</span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Padrão desativado: diagnóstico de copy, SEO local e sugestões com IA ficam exclusivos dos planos pagos.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !freePlanAdOptimizerEnabled;
                          setFreePlanAdOptimizerEnabled(next);
                          setFreePlanAdOptimizerQuota(next ? Math.max(1, freePlanAdOptimizerQuota) : 0);
                        }}
                        className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl text-xs font-black shrink-0 cursor-pointer transition-all ${
                          freePlanAdOptimizerEnabled
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {freePlanAdOptimizerEnabled ? 'Liberado no Gratuito' : 'Bloqueado (Só Pro)'}
                      </button>
                    </div>

                    {freePlanAdOptimizerEnabled && (
                      <div className="pt-2 border-t border-emerald-200/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-emerald-950">
                          Cota mensal do Otimizador de Anúncios no Plano Gratuito:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { label: '1 Otimização IA/mês', val: 1 },
                            { label: '2 Otimizações/mês', val: 2 },
                            { label: '3 Otimizações/mês', val: 3 }
                          ].map((opt) => (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => setFreePlanAdOptimizerQuota(opt.val)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all ${
                                freePlanAdOptimizerQuota === opt.val
                                  ? 'bg-emerald-800 text-white'
                                  : 'bg-white border border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Demais parâmetros operacionais */}
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
                      <span>Limite Mensal de Cliques no WhatsApp (Plano Gratuito)</span>
                      <span className="font-mono text-[#FE3A18]">{freePlanClickLimit} cliques/mês</span>
                    </div>
                    <input
                      type="range"
                      min="5"
                      max="50"
                      step="5"
                      value={freePlanClickLimit}
                      onChange={(e) => setFreePlanClickLimit(Number(e.target.value))}
                      className="w-full accent-[#FE3A18] cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800">
                      <span>Limite de Fotos na Galeria (Plano Gratuito)</span>
                      <span className="font-mono text-[#FE3A18]">{freePlanPhotoLimit} foto(s)</span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="5"
                      step="1"
                      value={freePlanPhotoLimit}
                      onChange={(e) => setFreePlanPhotoLimit(Number(e.target.value))}
                      className="w-full accent-[#FE3A18] cursor-pointer"
                    />
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">
                        Centralização pela cidade cadastrada
                      </div>
                      <div className="text-[11px] text-slate-500 leading-relaxed">
                        Usa a cidade e UF cadastradas do usuário como referência inicial na busca. Respeita qualquer cidade escolhida manualmente e permite que visitantes sem cidade definida naveguem livremente pelo Brasil.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCityCentralizationEnabled(!cityCentralizationEnabled);
                        setGlobalSettingsSuccess(null);
                      }}
                      className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                        cityCentralizationEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {cityCentralizationEnabled ? 'Ativado' : 'Desativado'}
                    </button>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">
                        Pré-Moderação Automática de Avaliações com Gemini IA
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Sinaliza automaticamente spam ou links suspeitos antes da publicação.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAiAutoModerationEnabled(!aiAutoModerationEnabled);
                        setGlobalSettingsSuccess(null);
                      }}
                      className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                        aiAutoModerationEnabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {aiAutoModerationEnabled ? 'Ativado' : 'Desativado'}
                    </button>
                  </div>

                  {globalSettingsError && (
                    <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{globalSettingsError}</span>
                    </div>
                  )}

                  {globalSettingsSuccess && (
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{globalSettingsSuccess}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={savingGlobalSettings}
                    onClick={() => void handleSaveGlobalSettings()}
                    className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] disabled:opacity-60 text-white font-black text-xs cursor-pointer shadow-lg shadow-[#FE3A18]/20 inline-flex items-center justify-center gap-2"
                  >
                    {savingGlobalSettings && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {savingGlobalSettings
                        ? 'Salvando Configurações...'
                        : 'Salvar Configurações Globais'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Right Column: Resumo do Setup Ativo + Global Broadcast */}
              <div className="lg:col-span-5 min-w-0 space-y-6">
                {/* Card Resumo das Regras Ativas do Plano Gratuito */}
                <div className="bg-slate-950 text-white rounded-3xl p-4 sm:p-7 border border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <div className="min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                        Resumo em Tempo Real
                      </span>
                      <h4 className="text-base font-black text-white">
                        Pacote Ativo do Plano Gratuito
                      </h4>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 text-[10px] font-black shrink-0">
                      SINCRONIZADO
                    </span>
                  </div>

                  <ul className="space-y-2.5 text-xs">
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-800/80">
                      <span className="text-slate-400">Criação de Anúncios:</span>
                      <strong className="text-white font-mono">
                        Até {freePlanAdLimit} {freePlanAdLimit === 1 ? 'anúncio simples' : 'anúncios simples'}
                      </strong>
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-800/80">
                      <span className="text-slate-400">Assistente de IA:</span>
                      <strong className={`font-mono ${freePlanAiAssistantEnabled ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {freePlanAiAssistantEnabled
                          ? `Ativo (${freePlanAiAssistantQuota} uso/mês)`
                          : 'Desativado (Sem IA)'}
                      </strong>
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-800/80">
                      <span className="text-slate-400">Otimizador de Anúncios IA:</span>
                      <strong className={`font-mono ${freePlanAdOptimizerEnabled ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {freePlanAdOptimizerEnabled
                          ? `Ativo (${freePlanAdOptimizerQuota} análise/mês)`
                          : 'Desativado (Sem IA)'}
                      </strong>
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-800/80">
                      <span className="text-slate-400">Cliques WhatsApp Rastreados:</span>
                      <strong className="text-white font-mono">{freePlanClickLimit}/mês</strong>
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-800/80">
                      <span className="text-slate-400">Fotos na Galeria:</span>
                      <strong className="text-white font-mono">{freePlanPhotoLimit} foto(s)</strong>
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="text-slate-400">Centralização pela cidade:</span>
                      <strong
                        className={`font-mono ${
                          cityCentralizationEnabled ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {cityCentralizationEnabled ? 'Ativada' : 'Desativada'}
                      </strong>
                    </li>
                  </ul>
                </div>

                {/* Global Broadcast to Businesses */}
                <div className="bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-5">
                  <div>
                    <h3 className="text-lg font-black text-slate-900">
                      Disparar comunicado oficial para empresas
                    </h3>
                    <p className="text-xs text-slate-500">
                      Envie um aviso diretamente para a central de notificações de todos os negócios.
                    </p>
                  </div>

                  {broadcastError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{broadcastError}</span>
                    </div>
                  )}

                  <textarea
                    rows={4}
                    value={broadcastMessage}
                    onChange={(e) => {
                      setBroadcastMessage(e.target.value);
                      if (broadcastError) setBroadcastError(null);
                    }}
                    placeholder="Ex: Nova campanha nacional no Guiaponto! Mantenha suas fotos, horários e WhatsApp atualizados para aparecer em destaque."
                    className="w-full p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm focus:bg-white focus:border-[#FE3A18] focus:outline-none"
                  />

                  <button
                    type="button"
                    disabled={broadcastSending}
                    onClick={() => void handleSendOfficialBroadcast()}
                    className="w-full py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-black text-xs cursor-pointer inline-flex items-center justify-center gap-2"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {broadcastSending ? 'Enviando Comunicado...' : 'Enviar Comunicado Global'}
                    </span>
                  </button>

                  {officialAnnouncements.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        Últimos comunicados enviados ({officialAnnouncements.length})
                      </div>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {officialAnnouncements.slice(0, 5).map((ann) => (
                          <div
                            key={ann.id}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px]"
                          >
                            <p className="text-slate-800 font-medium">{ann.message}</p>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {ann.createdAtLabel || new Date(ann.createdAtIso).toLocaleString('pt-BR')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* SEO Taxonomy Firestore Sync */}
                <div className="bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                        Taxonomia & SEO
                      </span>
                      <h3 className="text-base font-black text-slate-900 mt-1.5">
                        Catálogo Oficial de Categorias ({liveCategoriesCatalog.length} principais · {liveSubcategoriesCount} subcategorias)
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Publique ou atualize no Cloud Firestore todas as categorias principais, breves descrições e subcategorias otimizadas para SEO local.
                      </p>
                    </div>
                  </div>

                  {catalogSyncInfo && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700">
                      {catalogSyncInfo}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      disabled={catalogSyncing}
                      onClick={() => void handleSyncCategoriesToFirestore()}
                      className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${catalogSyncing ? 'animate-spin' : ''}`} />
                      <span>
                        {catalogSyncing
                          ? 'Sincronizando no Firestore...'
                          : 'Sincronizar Categorias SEO'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('categories_manager')}
                      className="py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Gerenciar Catálogo</span>
                    </button>
                  </div>
                </div>

                {/* Dynamic XML Sitemap Generator (Firestore Active Businesses) */}
                <div className="bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-0.5 rounded-full">
                        Google Search Console · Sitemap XML
                      </span>
                      <h3 className="text-base font-black text-slate-900 mt-1.5">
                        Sitemap Dinâmico (Domínio Oficial)
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Consulta negócios com status <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px]">active</code> no Firestore e gera todas as URLs usando exclusivamente o domínio oficial{' '}
                        <code className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-mono text-[11px] font-bold">
                          {OFFICIAL_SITEMAP_ORIGIN}/sitemap.xml
                        </code>
                        .
                      </p>
                    </div>
                  </div>

                  {sitemapResult && (
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-800">
                        <span>Total de URLs indexáveis: {sitemapResult.totalUrls}</span>
                        <span className="text-emerald-700">
                          {sitemapResult.activeFirestoreBusinessCount} negócios ativos no Firestore
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Domínio canônico: <strong>{OFFICIAL_SITEMAP_ORIGIN}</strong> · Gerado em {new Date(sitemapResult.generatedAt).toLocaleString('pt-BR')} · Inclui {sitemapResult.categoryRoutesCount} segmentos, {sitemapResult.subcategoryRoutesCount} especialidades e {sitemapResult.blogRoutesCount} artigos.
                      </p>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <button
                      type="button"
                      disabled={sitemapGenerating}
                      onClick={() => void handleGenerateDynamicSitemap()}
                      className="flex-1 py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${sitemapGenerating ? 'animate-spin' : ''}`} />
                      <span>
                        {sitemapGenerating
                          ? 'Consultando Firestore...'
                          : 'Gerar Sitemap XML Dinâmico'}
                      </span>
                    </button>

                    {sitemapResult && (
                      <button
                        type="button"
                        onClick={() => downloadSitemapXml(sitemapResult.xml)}
                        className="py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Baixar sitemap.xml</span>
                      </button>
                    )}

                    <a
                      href="/sitemap.xml?refresh=1"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-3 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#FE3A18]" />
                      <span>Abrir /sitemap.xml</span>
                    </a>
                  </div>
                </div>

                {/* Firestore Read/Write Connection Tester */}
                <div className="bg-white rounded-3xl p-4 sm:p-8 border border-slate-200 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                        Diagnóstico Firestore
                      </span>
                      <h3 className="text-base font-black text-slate-900 mt-1.5">
                        Utilitário de Teste: Leitura &amp; Escrita no Frontend
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Verifica conectividade com o servidor, leitura de coleções públicas e ciclo completo de escrita, atualização e limpeza com logs para depuração (também acessível no console via{' '}
                        <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px]">
                          window.runFirestoreConnectionTest()
                        </code>
                        ).
                      </p>
                    </div>
                  </div>

                  {!firebaseUser?.emailVerified && (
                    <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <p className="text-[11px] font-medium text-amber-900 leading-relaxed">
                        Você não está autenticado com Google verificado. A leitura será testada normalmente; faça login para validar escrita/update/delete.
                      </p>
                      <button
                        type="button"
                        disabled={isSigningIn}
                        onClick={() => void signInWithGoogle('merchant')}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {isSigningIn ? 'Conectando...' : 'Entrar com Google'}
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      disabled={diagRunning}
                      onClick={() => void handleRunFirestoreDiagnostic()}
                      className="flex-1 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${diagRunning ? 'animate-spin' : ''}`} />
                      <span>
                        {diagRunning
                          ? 'Executando Diagnóstico...'
                          : 'Testar Leitura & Escrita no Firestore'}
                      </span>
                    </button>

                    {diagReport && (
                      <button
                        type="button"
                        onClick={() => void handleCopyDiagLogs()}
                        className="px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer shrink-0"
                      >
                        Copiar Logs
                      </button>
                    )}
                  </div>

                  {diagReport && (
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`px-2.5 py-1 rounded-lg font-black uppercase text-[10px] ${
                            diagReport.overallStatus === 'healthy'
                              ? 'bg-emerald-100 text-emerald-800'
                              : diagReport.overallStatus === 'partial'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {diagReport.overallStatus === 'healthy'
                            ? 'Leitura & Escrita OK'
                            : diagReport.overallStatus === 'partial'
                            ? 'Leitura OK · Escrita Pendente Login'
                            : 'Erro Detectado'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          {diagReport.totalDurationMs} ms · {diagReport.steps.length} etapas
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {diagReport.steps.map((step) => (
                          <div
                            key={step.id}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-bold text-slate-900">{step.label}</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-[10px] text-slate-500">
                                  {step.latencyMs}ms
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${
                                    step.status === 'passed'
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : step.status === 'skipped'
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {step.status === 'passed'
                                    ? 'OK'
                                    : step.status === 'skipped'
                                    ? 'Ignorado'
                                    : 'Falha'}
                                </span>
                              </div>
                            </div>
                            <div className="text-slate-600 break-words">{step.detail}</div>
                          </div>
                        ))}
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => setShowDiagLogs(!showDiagLogs)}
                          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                        >
                          {showDiagLogs
                            ? `Ocultar Logs Detalhados (${diagReport.logs.length})`
                            : `Mostrar Logs Detalhados (${diagReport.logs.length})`}
                        </button>

                        {showDiagLogs && (
                          <pre className="mt-2 p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[10px] leading-relaxed max-h-64 overflow-y-auto overflow-x-auto whitespace-pre-wrap break-all">
                            {formatFirestoreDiagnosticReport(diagReport)}
                          </pre>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modal: Cadastrar Negócio (Endereço Físico via CEP) */}
      <AnimatePresence>
        {showAddBusinessModal && (
          <div
            onClick={() => setShowAddBusinessModal(false)}
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-start sm:items-center justify-center overflow-y-auto p-3 sm:p-4"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl sm:rounded-3xl max-w-2xl w-full p-4 sm:p-7 border border-slate-200 shadow-2xl space-y-5 max-h-[92dvh] my-auto overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900">
                    Cadastrar Negócio (Endereço Físico)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cadastro para negócios com atendimento presencial — o endereço físico é usado na geolocalização nacional.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddBusinessModal(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0 p-1"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={(e) => void handleAddNewBusiness(e)} className="space-y-4">
                {addBizError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{addBizError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nome do Negócio *
                  </label>
                  <input
                    type="text"
                    required
                    value={newBizName}
                    onChange={(e) => setNewBizName(e.target.value)}
                    placeholder="Ex: Clínica Vida Plena, Padaria Central..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Responsável
                    </label>
                    <input
                      type="text"
                      value={newBizOwner}
                      onChange={(e) => setNewBizOwner(e.target.value)}
                      placeholder="Nome do gestor"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      WhatsApp Comercial
                    </label>
                    <input
                      type="text"
                      value={newBizWhatsapp}
                      onChange={(e) => setNewBizWhatsapp(e.target.value)}
                      placeholder="(11) 99999-0000"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      E-mail de Contato
                    </label>
                    <input
                      type="email"
                      value={newBizEmail}
                      onChange={(e) => setNewBizEmail(e.target.value)}
                      placeholder="contato@negocio.com.br"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm"
                    />
                  </div>
                </div>

                {/* Endereço físico com preenchimento automático via CEP */}
                <CepAddressFields
                  value={newBizAddress}
                  onChange={setNewBizAddress}
                  compact
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Categoria *
                    </label>
                    <select
                      value={newBizCategory}
                      onChange={(e) => {
                        setNewBizCategory(e.target.value);
                        setNewBizSubcategory('');
                      }}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
                    >
                      {liveCategoriesCatalog.map((cat) => (
                        <option key={cat.id} value={cat.name}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Subcategoria
                    </label>
                    <select
                      value={newBizSubcategory}
                      onChange={(e) => setNewBizSubcategory(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
                    >
                      <option value="">Selecionar (opcional)</option>
                      {availableNewBizSubcategories.map((sub) => (
                        <option key={sub.id} value={sub.name}>
                          {sub.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Plano Inicial
                    </label>
                    <select
                      value={newBizPlan}
                      onChange={(e) =>
                        setNewBizPlan(
                          e.target.value as 'Gratuito' | 'Pro' | 'Agência'
                        )
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
                    >
                      <option value="Gratuito">Plano Gratuito</option>
                      <option value="Pro">Plano Pro</option>
                      <option value="Agência">Plano Agência</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowAddBusinessModal(false)}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer text-center"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={addBizSaving}
                    className="px-5 py-2.5 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] disabled:opacity-60 text-white font-black text-xs cursor-pointer text-center"
                  >
                    {addBizSaving ? 'Salvando Negócio...' : 'Salvar e Ativar no Diretório'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Admin Ad Editor Modal (accessible directly from Negócios Cadastrados) */}
      <AdminAdEditorModal
        isOpen={adEditorOpen}
        editingAd={editingAdInBusinessesTab}
        prefillBusiness={adEditorPrefill}
        businessNames={uniqueBusinessNames}
        onClose={() => {
          setAdEditorOpen(false);
          setEditingAdInBusinessesTab(null);
          setAdEditorPrefill(null);
        }}
        onSaved={handleAdEditorSaved}
        onNotify={triggerToast}
      />

      {/* Mercado Pago Checkout Modal from Admin Panel */}
      <MercadoPagoCheckoutModal
        isOpen={adminMpModalOpen}
        onClose={() => setAdminMpModalOpen(false)}
        initialPlanId={adminMpPlanId}
      />
    </div>
  );
}
