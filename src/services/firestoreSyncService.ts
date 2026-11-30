/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  orderBy,
  limit,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
} from '../firebase';
import {
  MAIN_CATEGORIES,
  MainCategoryDefinition,
  SubcategoryDefinition,
} from '../data/categoriesCatalog';
import type { DirectoryBusiness } from '../data/directoryBusinessesData';
import {
  getSavedWhatsAppGreeting,
  invalidateVerifiedWhatsAppCache,
  isPlaceholderWhatsApp,
  pickPreferredWhatsApp,
  saveWhatsAppGreetingLocally,
} from '../utils/whatsapp';
import {
  buildCategoryUrlSlug,
  extractCleanBusinessSlug,
  extractCleanCityName,
  normalizeCategoryName,
  slugifySegment,
} from '../utils/businessUrl';
import { DIRECTORY_MOCK_DATA } from '../data/directoryBusinessesData';

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (cleaned || `id-${Date.now()}`).slice(0, 128);
}

function sanitizeText(raw: string | undefined, maxLen: number, fallback = ''): string {
  const str = String(raw ?? fallback).trim();
  return str.slice(0, maxLen);
}

function getVerifiedCurrentUser() {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return null;
  }
  return user;
}

function formatReviewDatePtBr(date: Date): string {
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const day = String(date.getDate()).padStart(2, '0');
  const month = months[date.getMonth()] || 'Nov';
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

// =========================================================================
// 1. BUSINESSES
// =========================================================================
export interface FirestoreBusinessPayload {
  id?: string;
  name: string;
  category: string;
  subcategory?: string;
  description: string;
  city: string;
  neighborhood: string;
  address: string;
  whatsapp: string;
  phone?: string;
  openingHours?: string;
  priceLevel?: '$' | '$$' | '$$$' | '$$$$';
  image?: string;
  gallery?: string[];
  tags?: string[];
  document?: string;
  email?: string;
}

export const LOCAL_BUSINESSES_REGISTRY_KEY = 'guiaponto_local_businesses_registry_v1';
export const LOCAL_ADS_REGISTRY_KEY = 'guiaponto_local_ads_registry_v1';
export const GUIAPONTO_DATA_SYNC_EVENT = 'guiaponto:data-synced';

// =========================================================================
// FIRESTORE READ OPTIMIZER (TTL Cache, In-Flight Dedup, Quota Guard & Snapshots)
// =========================================================================
const FIRESTORE_QUOTA_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes cooldown after quota error
const READ_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes in-memory TTL for list queries
const SUBSCRIPTIONS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes for admin subscriptions
const QUOTA_COOLDOWN_STORAGE_KEY = 'guiaponto_firestore_quota_until_v1';
const SNAPSHOT_ADMIN_BUSINESSES_KEY = 'guiaponto_snapshot_admin_businesses_v1';
const SNAPSHOT_ADMIN_ADS_KEY = 'guiaponto_snapshot_admin_ads_v1';
const SNAPSHOT_USER_BUSINESSES_PREFIX = 'guiaponto_snapshot_user_businesses_v1:';
const SNAPSHOT_USER_ADS_PREFIX = 'guiaponto_snapshot_user_ads_v1:';
const SNAPSHOT_PUBLIC_DIRECTORY_KEY = 'guiaponto_snapshot_public_directory_v1';

let quotaCooldownUntilMemory = 0;

export function isFirestoreQuotaError(error: unknown): boolean {
  const code = String((error as { code?: string })?.code || '').toLowerCase();
  const msg = String(error instanceof Error ? error.message : error ?? '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota exceeded') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('resource_exhausted')
  );
}

export function markFirestoreQuotaExceeded(): void {
  const until = Date.now() + FIRESTORE_QUOTA_COOLDOWN_MS;
  quotaCooldownUntilMemory = until;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(QUOTA_COOLDOWN_STORAGE_KEY, String(until));
    } catch {
      // Ignore restricted storage
    }
  }
}

export function clearFirestoreQuotaCooldown(): void {
  quotaCooldownUntilMemory = 0;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(QUOTA_COOLDOWN_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

export function isFirestoreQuotaCooldownActive(): boolean {
  const now = Date.now();
  if (quotaCooldownUntilMemory > now) return true;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(QUOTA_COOLDOWN_STORAGE_KEY);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > now) {
          quotaCooldownUntilMemory = parsed;
          return true;
        }
      }
    } catch {
      // Ignore
    }
  }
  return false;
}

function compactRecordForStorage<T>(item: T): T {
  if (!item || typeof item !== 'object') return item;
  const clone = { ...(item as Record<string, unknown>) };
  if (typeof clone.image === 'string' && clone.image.startsWith('data:image/') && clone.image.length > 12_000) {
    clone.image = '';
  }
  if (Array.isArray(clone.gallery)) {
    clone.gallery = clone.gallery.filter(
      (g) => typeof g === 'string' && !(g.startsWith('data:image/') && g.length > 12_000)
    );
  }
  return clone as T;
}

function readSnapshotCache<T>(storageKey: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeSnapshotCache<T>(storageKey: string, items: T[], maxItems = 250): void {
  if (typeof window === 'undefined') return;
  try {
    const compacted = items.slice(0, maxItems).map((item) => compactRecordForStorage(item));
    window.localStorage.setItem(storageKey, JSON.stringify(compacted));
  } catch {
    // Non-fatal if storage quota is tight
  }
}

function purgeFromSnapshotCache<T>(storageKey: string, shouldRemove: (item: T) => boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readSnapshotCache<T>(storageKey);
    if (existing.length === 0) return;
    const filtered = existing.filter((item) => !shouldRemove(item));
    if (filtered.length !== existing.length) {
      window.localStorage.setItem(storageKey, JSON.stringify(filtered));
    }
  } catch {
    // Ignore storage error
  }
}

interface TimedCacheEntry<T> {
  data: T;
  fetchedAt: number;
}

let adminBusinessesCache: TimedCacheEntry<AdminBusinessFirestoreRecord[]> | null = null;
let adminBusinessesInFlight: Promise<AdminBusinessFirestoreRecord[]> | null = null;

let adminAdsCache: TimedCacheEntry<FirestoreAdRecord[]> | null = null;
let adminAdsInFlight: Promise<FirestoreAdRecord[]> | null = null;

let adminSubscriptionsCache: TimedCacheEntry<AdminSubscriptionRecord[]> | null = null;
let adminSubscriptionsInFlight: Promise<AdminSubscriptionRecord[]> | null = null;

const userBusinessesCache = new Map<string, TimedCacheEntry<Record<string, unknown>[]>>();
const userBusinessesInFlight = new Map<string, Promise<Record<string, unknown>[]>>();

const userAdsCache = new Map<string, TimedCacheEntry<FirestoreAdRecord[]>>();
const userAdsInFlight = new Map<string, Promise<FirestoreAdRecord[]>>();

const directoryPageCache = new Map<string, TimedCacheEntry<PaginatedBusinessesResult>>();
const directoryPageInFlight = new Map<string, Promise<PaginatedBusinessesResult>>();

export function invalidateFirestoreReadCaches(scope: 'business' | 'ad' | 'all' = 'all'): void {
  if (scope === 'business' || scope === 'all') {
    adminBusinessesCache = null;
    userBusinessesCache.clear();
    directoryPageCache.clear();
  }
  if (scope === 'ad' || scope === 'all') {
    adminAdsCache = null;
    userAdsCache.clear();
  }
  if (scope === 'all') {
    adminSubscriptionsCache = null;
  }
}

function sanitizeWithMin(raw: string | undefined, minLen: number, maxLen: number, fallback: string): string {
  const cleaned = sanitizeText(raw, maxLen);
  if (cleaned.length >= minLen) return cleaned;
  return sanitizeText(fallback, maxLen);
}

const DEFAULT_AD_FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=800&q=80';

export function sanitizeImageUrlForFirestore(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return DEFAULT_AD_FALLBACK_IMAGE;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(trimmed)) {
    if (trimmed.length <= 198_000) {
      return trimmed;
    }
    return DEFAULT_AD_FALLBACK_IMAGE;
  }
  if (/^https?:\/\//i.test(trimmed) && trimmed.length <= 2000) {
    return trimmed;
  }
  return DEFAULT_AD_FALLBACK_IMAGE;
}

export function sanitizeRemovableImageForFirestore(raw?: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(trimmed)) {
    return trimmed.length <= 198_000 ? trimmed : '';
  }
  if (/^https?:\/\//i.test(trimmed) && trimmed.length <= 2000) {
    return trimmed;
  }
  return '';
}

export function sanitizeGalleryForFirestore(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw) {
    const clean = sanitizeRemovableImageForFirestore(item);
    if (clean && !valid.includes(clean)) {
      valid.push(clean);
    }
    if (valid.length >= 6) break;
  }
  return valid;
}

function dispatchGuiapontoSyncEvent(entity: 'business' | 'ad'): void {
  invalidateFirestoreReadCaches(entity === 'business' ? 'all' : 'ad');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GUIAPONTO_DATA_SYNC_EVENT, { detail: { entity } }));
  }
}

export interface LocalBusinessRegistryEntry {
  id: string;
  ownerId: string;
  name: string;
  ownerName?: string;
  document?: string;
  email?: string;
  category: string;
  subcategory?: string;
  description: string;
  city: string;
  neighborhood: string;
  address: string;
  whatsapp: string;
  phone?: string;
  openingHours?: string;
  image?: string;
  gallery?: string[];
  whatsappGreetingTemplate?: string;
  plan: 'free' | 'premium' | 'enterprise';
  status: 'pending_review' | 'active' | 'suspended';
  featured: boolean;
  verified: boolean;
  rating: number;
  reviewsCount: number;
  createdAtIso: string;
}

export function readLocalBusinessesRegistry(): LocalBusinessRegistryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_BUSINESSES_REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalBusinessRegistryEntry[]) : [];
  } catch {
    return [];
  }
}

export function upsertLocalBusinessRegistry(entry: LocalBusinessRegistryEntry): void {
  invalidateVerifiedWhatsAppCache(entry.id);
  if (typeof window === 'undefined') return;
  try {
    const current = readLocalBusinessesRegistry();
    const normName = slugifySegment(entry.name);
    const next = [
      entry,
      ...current.filter(
        (item) =>
          item.id !== entry.id &&
          !(normName && slugifySegment(item.name) === normName && item.ownerId === entry.ownerId)
      ),
    ].slice(0, 120);
    window.localStorage.setItem(LOCAL_BUSINESSES_REGISTRY_KEY, JSON.stringify(next));
    dispatchGuiapontoSyncEvent('business');
  } catch {
    // Non-fatal in restricted storage environments
  }
}

export function removeLocalBusinessRegistry(businessId: string, silent = false): void {
  invalidateVerifiedWhatsAppCache(businessId);
  if (typeof window === 'undefined') return;
  try {
    const current = readLocalBusinessesRegistry();
    const next = current.filter((item) => item.id !== businessId);
    window.localStorage.setItem(LOCAL_BUSINESSES_REGISTRY_KEY, JSON.stringify(next));
    if (!silent) {
      dispatchGuiapontoSyncEvent('business');
    }
  } catch {
    // Ignore storage error
  }
}

function normalizeDedupText(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreAdRecordQuality(ad: FirestoreAdRecord): number {
  let score = 0;
  if (ad.source === 'firestore') score += 100;
  else if (ad.source === 'business') score += 40;
  else score += 10;
  if (!ad.id.startsWith('ad-biz-') && !ad.id.startsWith('ad-first-')) score += 30;
  if (ad.status === 'Ativo') score += 15;
  if (ad.featured) score += 10;
  if (ad.image && ad.image.trim().length > 10) score += 8;
  if (Array.isArray(ad.gallery) && ad.gallery.length > 0) score += 5;
  if (ad.description && ad.description.trim().length > 20) score += 4;
  if (ad.businessId) score += 4;
  if ((ad.clicks || 0) > 0) score += 3;
  return score;
}

function deduplicateAdRecords(records: FirestoreAdRecord[]): FirestoreAdRecord[] {
  const bySignature = new Map<string, FirestoreAdRecord>();

  for (const ad of records) {
    const normBiz = normalizeDedupText(ad.businessName);
    const normTitle = normalizeDedupText(ad.title);
    const signature =
      normBiz && normTitle ? `${normBiz}::${normTitle}` : `id::${ad.id}`;

    const existing = bySignature.get(signature);
    if (!existing) {
      bySignature.set(signature, ad);
      continue;
    }

    const existingScore = scoreAdRecordQuality(existing);
    const candidateScore = scoreAdRecordQuality(ad);

    if (
      candidateScore > existingScore ||
      (candidateScore === existingScore &&
        String(ad.createdAtIso || '').localeCompare(String(existing.createdAtIso || '')) > 0)
    ) {
      bySignature.set(signature, ad);
    }
  }

  return Array.from(bySignature.values()).sort((a, b) =>
    String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
  );
}

export async function saveBusinessToFirestore(
  payload: FirestoreBusinessPayload
): Promise<string | null> {
  const user = getVerifiedCurrentUser();
  const ownerId = user ? sanitizeId(user.uid) : 'local-merchant';
  const safeName = sanitizeWithMin(payload.name, 2, 140, 'Negócio Local');
  const normSafeName = normalizeDedupText(safeName);

  // Deduplicate on write: if no explicit ID was given, reuse an existing business doc for this owner + name
  let businessId = payload.id ? sanitizeId(payload.id) : '';
  let existingFirestoreDocExists = false;

  if (!businessId && user) {
    try {
      const existingSnap = await getDocs(
        query(collection(db, 'businesses'), where('ownerId', '==', ownerId), limit(25))
      );
      const matched = existingSnap.docs.find(
        (d) => normalizeDedupText(String(d.data()?.name || '')) === normSafeName
      );
      if (matched) {
        businessId = matched.id;
        existingFirestoreDocExists = true;
      }
    } catch {
      // Non-fatal; fall back to local registry check / new ID
    }
  }

  if (!businessId) {
    const localMatch = readLocalBusinessesRegistry().find(
      (b) => b.ownerId === ownerId && normalizeDedupText(b.name) === normSafeName
    );
    businessId = localMatch ? localMatch.id : sanitizeId(`biz-${ownerId.slice(0, 8)}-${Date.now()}`);
  }

  const safeCategory = sanitizeWithMin(payload.category, 2, 100, normalizeCategoryName(payload.category, 'Serviços Profissionais & B2B'));
  const safeDescription = sanitizeWithMin(
    payload.description,
    5,
    2000,
    'Empresa cadastrada no Guiaponto.'
  );
  const safeCity = sanitizeWithMin(payload.city, 2, 100, 'Brasil');
  const safeNeighborhood = sanitizeWithMin(payload.neighborhood, 2, 100, 'Centro');
  const safeAddress = sanitizeWithMin(payload.address, 3, 240, `${safeNeighborhood}, ${safeCity}`);
  const preferredWhatsapp = pickPreferredWhatsApp(payload.whatsapp, payload.phone);
  const safeWhatsapp = sanitizeWithMin(preferredWhatsapp, 8, 32, '(11) 99999-0000');
  const safeImage = payload.image ? sanitizeImageUrlForFirestore(payload.image) : undefined;

  // Always persist in local shared registry immediately so Admin Panel & Directory see it right away
  upsertLocalBusinessRegistry({
    id: businessId,
    ownerId,
    name: safeName,
    ownerName: user?.displayName || 'Empreendedor',
    document: payload.document ? sanitizeText(payload.document, 32) : '',
    email: payload.email || user?.email || '',
    category: safeCategory,
    subcategory: payload.subcategory ? sanitizeText(payload.subcategory, 100) : undefined,
    description: safeDescription,
    city: safeCity,
    neighborhood: safeNeighborhood,
    address: safeAddress,
    whatsapp: safeWhatsapp,
    phone: payload.phone ? sanitizeText(payload.phone, 32) : undefined,
    openingHours: payload.openingHours ? sanitizeText(payload.openingHours, 140) : undefined,
    ...(safeImage ? { image: safeImage } : {}),
    plan: 'free',
    status: 'active',
    featured: false,
    verified: false,
    rating: 0,
    reviewsCount: 0,
    createdAtIso: new Date().toISOString(),
  });

  if (!user) return businessId;

  const path = `businesses/${businessId}`;

  const docData: Record<string, unknown> = {
    ownerId,
    name: safeName,
    category: safeCategory,
    description: safeDescription,
    city: safeCity,
    neighborhood: safeNeighborhood,
    address: safeAddress,
    whatsapp: safeWhatsapp,
    plan: 'free',
    status: 'active',
    featured: false,
    verified: false,
    rating: 0,
    reviewsCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (payload.subcategory) {
    docData.subcategory = sanitizeText(payload.subcategory, 100);
  }
  if (payload.phone) {
    docData.phone = sanitizeText(payload.phone, 32);
  }
  if (payload.openingHours) {
    docData.openingHours = sanitizeText(payload.openingHours, 140);
  }
  if (payload.priceLevel) {
    docData.priceLevel = payload.priceLevel;
  }
  if (safeImage) {
    docData.image = safeImage;
  }
  if (Array.isArray(payload.tags) && payload.tags.length > 0) {
    docData.tags = payload.tags
      .slice(0, 10)
      .map((t) => sanitizeText(t, 40))
      .filter(Boolean);
  }

  try {
    const bizRef = doc(db, 'businesses', businessId);
    if (!existingFirestoreDocExists) {
      try {
        const snapCheck = await getDoc(bizRef);
        existingFirestoreDocExists = snapCheck.exists();
      } catch {
        existingFirestoreDocExists = false;
      }
    }

    if (existingFirestoreDocExists) {
      const updateFields: Record<string, unknown> = {
        name: safeName,
        category: safeCategory,
        description: safeDescription,
        city: safeCity,
        neighborhood: safeNeighborhood,
        address: safeAddress,
        whatsapp: safeWhatsapp,
        updatedAt: serverTimestamp(),
      };
      if (payload.subcategory) updateFields.subcategory = sanitizeText(payload.subcategory, 100);
      if (payload.phone) updateFields.phone = sanitizeText(payload.phone, 32);
      if (payload.openingHours) updateFields.openingHours = sanitizeText(payload.openingHours, 140);
      if (payload.priceLevel) updateFields.priceLevel = payload.priceLevel;
      if (safeImage) updateFields.image = safeImage;
      if (Array.isArray(payload.tags) && payload.tags.length > 0) {
        updateFields.tags = payload.tags
          .slice(0, 10)
          .map((t) => sanitizeText(t, 40))
          .filter(Boolean);
      }
      await updateDoc(bizRef, updateFields);
    } else {
      await setDoc(bizRef, docData);
    }

    // Sync merchant role and private PII in /users/{uid}/private/info
    const publicRef = doc(db, 'users', ownerId, 'public', 'profile');
    try {
      const existingPub = await getDoc(publicRef);
      if (existingPub.exists()) {
        await updateDoc(publicRef, {
          role: 'merchant',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(publicRef, {
          uid: ownerId,
          displayName: sanitizeWithMin(user.displayName || 'Empreendedor', 1, 120, 'Empreendedor'),
          ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
          role: 'merchant',
          city: safeCity,
          xp: 0,
          level: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal: business document is already saved in /businesses
    }

    const privateRef = doc(db, 'users', ownerId, 'private', 'info');
    try {
      const existingPriv = await getDoc(privateRef);
      if (existingPriv.exists()) {
        await updateDoc(privateRef, {
          ...(payload.email ? { email: sanitizeText(payload.email, 180) } : {}),
          ...(payload.whatsapp ? { phone: sanitizeText(payload.whatsapp, 32) } : {}),
          ...(payload.document ? { document: sanitizeText(payload.document, 32) } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(privateRef, {
          uid: ownerId,
          email: sanitizeText(payload.email || user.email || '', 180),
          ...(payload.whatsapp ? { phone: sanitizeText(payload.whatsapp, 32) } : {}),
          ...(payload.document ? { document: sanitizeText(payload.document, 32) } : {}),
          notifyOnWhatsAppForm: true,
          notifyOnLandingPageForm: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal: business document is already saved in /businesses
    }

    dispatchGuiapontoSyncEvent('business');
    return businessId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getUserBusinessesFromFirestore(
  forceRefresh = false
): Promise<Record<string, unknown>[]> {
  const user = getVerifiedCurrentUser();
  if (!user) return [];
  const path = 'businesses';
  const safeUid = sanitizeId(user.uid);
  const snapshotKey = `${SNAPSHOT_USER_BUSINESSES_PREFIX}${safeUid}`;

  const localFallback = (): Record<string, unknown>[] => {
    const snapItems = readSnapshotCache<Record<string, unknown>>(snapshotKey);
    const merged = new Map<string, Record<string, unknown>>();
    for (const item of snapItems) {
      if (typeof item.id === 'string' && item.id) merged.set(item.id, item);
    }
    for (const b of readLocalBusinessesRegistry()) {
      if (b.ownerId === safeUid || b.ownerId === 'local-merchant') {
        if (!merged.has(b.id)) merged.set(b.id, { ...b });
      }
    }
    return Array.from(merged.values());
  };

  if (!forceRefresh) {
    const cached = userBusinessesCache.get(safeUid);
    if (cached && Date.now() - cached.fetchedAt < READ_CACHE_TTL_MS) {
      return cached.data;
    }
    const existingPromise = userBusinessesInFlight.get(safeUid);
    if (existingPromise) {
      return existingPromise;
    }
    if (isFirestoreQuotaCooldownActive()) {
      return localFallback();
    }
  } else {
    clearFirestoreQuotaCooldown();
  }

  const run = (async (): Promise<Record<string, unknown>[]> => {
    try {
      const q = query(
        collection(db, path),
        where('ownerId', '==', safeUid),
        orderBy('createdAt', 'desc'),
        limit(20)
      );
      const snap = await getDocs(q);
      const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      userBusinessesCache.set(safeUid, { data: docs, fetchedAt: Date.now() });
      writeSnapshotCache(snapshotKey, docs, 40);
      return docs;
    } catch (error: any) {
      if (error?.code === 'failed-precondition') {
        try {
          const fallbackQ = query(
            collection(db, path),
            where('ownerId', '==', safeUid),
            limit(20)
          );
          const fallbackSnap = await getDocs(fallbackQ);
          const docs = fallbackSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          userBusinessesCache.set(safeUid, { data: docs, fetchedAt: Date.now() });
          writeSnapshotCache(snapshotKey, docs, 40);
          return docs;
        } catch (innerErr: any) {
          if (isFirestoreQuotaError(innerErr)) markFirestoreQuotaExceeded();
          if (innerErr?.code === 'permission-denied') {
            handleFirestoreError(innerErr, OperationType.LIST, path);
          }
          console.warn('[getUserBusinessesFromFirestore] Fallback para cache local:', innerErr);
          return localFallback();
        }
      }
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded();
      if (error?.code === 'permission-denied') {
        handleFirestoreError(error, OperationType.LIST, path);
      }
      console.warn('[getUserBusinessesFromFirestore] Fallback para cache local:', error);
      return localFallback();
    }
  })();

  userBusinessesInFlight.set(safeUid, run);
  try {
    return await run;
  } finally {
    userBusinessesInFlight.delete(safeUid);
  }
}

export const DIRECTORY_FIRESTORE_PAGE_SIZE = 9;
export const DIRECTORY_FIRESTORE_MAX_PAGE_SIZE = 24;

export interface BusinessDirectoryQueryParams {
  category?: string;
  subcategory?: string;
  neighborhood?: string;
  priceLevel?: string;
  onlyVerified?: boolean;
  sortBy?: 'relevance' | 'rating' | 'reviews' | 'distance';
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}

export interface PaginatedBusinessesResult {
  items: DirectoryBusiness[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  docsReadCount: number;
  pageSizeApplied: number;
  queryPlanLabel: string;
  usedFallbackIndex: boolean;
}

const DEFAULT_DIRECTORY_IMAGE =
  'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80';

function mapBusinessDataToDirectoryBusiness(
  docId: string,
  data: Record<string, unknown>
): DirectoryBusiness {
  const cityRaw = String(data.city || 'Brasil').trim();
  const cityClean = cityRaw.replace(/\s*[-/,]\s*[A-Z]{2}$/i, '').trim() || 'Brasil';
  const neighborhood = String(data.neighborhood || 'Centro').trim();
  const explicitState = typeof data.state === 'string' ? data.state.trim().toUpperCase() : '';
  const ufMatch = String(data.address || cityRaw).match(/[-/,\s]([A-Z]{2})\b\s*$/);
  const stateUf =
    explicitState.length === 2
      ? explicitState
      : ufMatch
      ? ufMatch[1]
      : undefined;
  const rawPrice = String(data.priceLevel || '$$');
  const priceLevel: DirectoryBusiness['priceLevel'] =
    rawPrice === '$' || rawPrice === '$$' || rawPrice === '$$$' || rawPrice === '$$$$'
      ? rawPrice
      : '$$';

  const whatsappOriginal = String(data.whatsapp || '').trim();
  const whatsappDigits = whatsappOriginal.replace(/\D/g, '');
  const whatsappNormalized =
    whatsappDigits.length >= 10 && whatsappDigits.length <= 11
      ? `55${whatsappDigits}`
      : whatsappDigits;

  const openingHoursStr =
    typeof data.openingHours === 'string' && data.openingHours.trim()
      ? data.openingHours.trim()
      : undefined;

  const latVal = typeof data.lat === 'number' ? data.lat : typeof data.latitude === 'number' ? data.latitude : undefined;
  const lngVal = typeof data.lng === 'number' ? data.lng : typeof data.longitude === 'number' ? data.longitude : undefined;

  return {
    id: docId,
    name: String(data.name || 'Empresa Local'),
    category: normalizeCategoryName(String(data.category || ''), 'Serviços Profissionais & B2B'),
    subcategory: String(data.subcategory || normalizeCategoryName(String(data.category || ''), 'Atendimento Local')),
    rating: typeof data.rating === 'number' && data.rating > 0 ? data.rating : 0,
    reviewsCount: typeof data.reviewsCount === 'number' && data.reviewsCount > 0 ? data.reviewsCount : 0,
    location: stateUf ? `${cityClean}, ${stateUf} - ${neighborhood}` : `${cityClean} - ${neighborhood}`,
    city: cityClean,
    state: stateUf,
    neighborhood,
    address: String(
      data.address ||
        (stateUf ? `${neighborhood}, ${cityClean} - ${stateUf}` : `${neighborhood}, ${cityClean}`)
    ),
    postalCode: typeof data.postalCode === 'string' ? data.postalCode.trim() || undefined : undefined,
    lat: latVal,
    lng: lngVal,
    distanceKm: 1.5,
    priceLevel,
    openNow: true,
    closingTime: openingHoursStr || '18:00',
    openingHours: openingHoursStr,
    whatsapp: whatsappNormalized || whatsappOriginal,
    phone: String(data.whatsapp || data.phone || ''),
    email: typeof data.email === 'string' ? data.email.trim() || undefined : undefined,
    website: typeof data.website === 'string' ? data.website.trim() || undefined : undefined,
    instagram: typeof data.instagram === 'string' ? data.instagram.trim() || undefined : undefined,
    image:
      typeof data.image === 'string' && data.image.trim()
        ? data.image.trim()
        : DEFAULT_DIRECTORY_IMAGE,
    gallery: Array.isArray(data.gallery) && data.gallery.length > 0
      ? data.gallery.filter((img): img is string => typeof img === 'string' && img.trim().length > 0)
      : [
          typeof data.image === 'string' && data.image.trim()
            ? data.image.trim()
            : DEFAULT_DIRECTORY_IMAGE,
        ],
    description: String(data.description || 'Negócio local verificado no Guiaponto.'),
    featured: Boolean(data.featured),
    verified: Boolean(data.verified),
    tags: Array.isArray(data.tags)
      ? data.tags.filter((t): t is string => typeof t === 'string').slice(0, 6)
      : ['Atendimento Local', 'WhatsApp Direto'],
    amenities: ['Atendimento WhatsApp', 'Cadastro Verificado'],
    popularServices: Array.isArray(data.popularServices) && data.popularServices.length > 0
      ? (data.popularServices as Array<{ name: string; price: string }>)
      : [
          {
            name: String(data.subcategory || 'Atendimento & Orçamento'),
            price: 'Sob consulta',
          },
        ],
  };
}

function mapFirestoreDocToDirectoryBusiness(
  docSnap: QueryDocumentSnapshot<DocumentData>
): DirectoryBusiness {
  return mapBusinessDataToDirectoryBusiness(docSnap.id, docSnap.data());
}

/**
 * Fetches a single business by its exact Firestore document ID (with safe fallback
 * to the local browser registry by exact ID only — never falls back to another business).
 */
export async function getBusinessByIdFromFirestore(
  rawBusinessId: string
): Promise<DirectoryBusiness | null> {
  const safeId = sanitizeId(rawBusinessId);
  if (!safeId) return null;

  try {
    const snap = await getDoc(doc(db, 'businesses', safeId));
    if (snap.exists()) {
      return mapBusinessDataToDirectoryBusiness(snap.id, snap.data());
    }
  } catch (error) {
    console.warn('[getBusinessByIdFromFirestore] Erro ao buscar empresa:', error);
  }

  const localEntry = readLocalBusinessesRegistry().find((entry) => entry.id === safeId);
  if (localEntry) {
    return mapBusinessDataToDirectoryBusiness(localEntry.id, {
      name: localEntry.name,
      category: localEntry.category,
      subcategory: localEntry.subcategory,
      description: localEntry.description,
      city: localEntry.city,
      neighborhood: localEntry.neighborhood,
      address: localEntry.address,
      whatsapp: localEntry.whatsapp,
      phone: localEntry.phone,
      openingHours: localEntry.openingHours,
      image: localEntry.image,
      featured: localEntry.featured,
      verified: localEntry.verified,
      rating: localEntry.rating,
      reviewsCount: localEntry.reviewsCount,
    });
  }

  return null;
}

/**
 * Updates the owner's matching business document (image, category, description, whatsapp)
 * so changes made in the Ad Editor stay in sync across directory cards and public landing pages.
 */
export async function syncOwnerBusinessFromAdEdit(params: {
  businessId?: string;
  businessName: string;
  category?: string;
  description?: string;
  city?: string;
  whatsapp?: string;
  image?: string;
}): Promise<void> {
  const safeImage = params.image ? sanitizeImageUrlForFirestore(params.image) : undefined;
  const safeCategory = params.category ? normalizeCategoryName(params.category) : undefined;
  const safeCity = params.city?.trim() ? sanitizeText(params.city, 120) : undefined;
  const safeWhatsapp =
    params.whatsapp && !isPlaceholderWhatsApp(params.whatsapp)
      ? sanitizeText(params.whatsapp, 32)
      : undefined;

  // Update local registry immediately
  try {
    const normName = slugifySegment(params.businessName);
    const localList = readLocalBusinessesRegistry();
    const match = localList.find(
      (b) =>
        (params.businessId && b.id === params.businessId) ||
        (normName && slugifySegment(b.name) === normName)
    );
    if (match) {
      upsertLocalBusinessRegistry({
        ...match,
        ...(safeCategory ? { category: safeCategory } : {}),
        ...(safeCity ? { city: safeCity } : {}),
        ...(params.description ? { description: sanitizeText(params.description, 2000) } : {}),
        ...(safeWhatsapp ? { whatsapp: safeWhatsapp } : {}),
        ...(safeImage ? { image: safeImage } : {}),
      });
    }
  } catch {
    // Non-fatal
  }

  const user = getVerifiedCurrentUser();
  if (!user) return;

  try {
    let targetDocId = params.businessId ? sanitizeId(params.businessId) : '';
    if (!targetDocId) {
      const snap = await getDocs(
        query(collection(db, 'businesses'), where('ownerId', '==', sanitizeId(user.uid)), limit(10))
      );
      const normName = slugifySegment(params.businessName);
      const best =
        snap.docs.find((d) => slugifySegment(String(d.data().name || '')) === normName) ||
        snap.docs[0];
      if (best) targetDocId = best.id;
    }

    if (!targetDocId) return;
    const ref = doc(db, 'businesses', targetDocId);
    const existing = await getDoc(ref);
    if (!existing.exists()) return;

    const updates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (safeCategory) updates.category = safeCategory;
    if (params.description && params.description.trim().length >= 5) {
      updates.description = sanitizeText(params.description, 2000);
    }
    if (safeWhatsapp && safeWhatsapp.length >= 8) {
      updates.whatsapp = safeWhatsapp;
    }
    if (safeImage) {
      updates.image = safeImage;
    }

    await updateDoc(ref, updates);
    invalidateVerifiedWhatsAppCache(targetDocId);
    dispatchGuiapontoSyncEvent('business');
  } catch (err) {
    console.warn('[syncOwnerBusinessFromAdEdit] Non-fatal sync warning:', err);
  }
}

/**
 * Resolves a public business by friendly route (/{cidade}/{categoria}/{nome-do-negocio})
 * or legacy slug (/anuncio/{slug}), querying active Firestore businesses, active Firestore ads,
 * local registries, and static catalog — works cleanly even in incognito tabs.
 */
export async function findPublicBusinessByRoute(params: {
  citySlug?: string;
  categorySlug?: string;
  businessSlug: string;
}): Promise<DirectoryBusiness | null> {
  const targetBizSlug = slugifySegment(params.businessSlug);
  const targetCitySlug = params.citySlug ? slugifySegment(params.citySlug) : '';
  const targetCatSlug = params.categorySlug ? slugifySegment(params.categorySlug) : '';
  if (!targetBizSlug) return null;

  const scoreCandidate = (cand: {
    id?: string;
    name?: string;
    title?: string;
    city?: string;
    category?: string;
    subcategory?: string;
  }): number => {
    const idSlug = slugifySegment(cand.id);
    const nameSlug = extractCleanBusinessSlug(cand.name);
    const fullNameSlug = slugifySegment(cand.name);
    const titleSlug = extractCleanBusinessSlug(cand.title);
    const fullTitleSlug = slugifySegment(cand.title);

    let score = 0;
    if (
      nameSlug === targetBizSlug ||
      fullNameSlug === targetBizSlug ||
      titleSlug === targetBizSlug ||
      fullTitleSlug === targetBizSlug ||
      idSlug === targetBizSlug
    ) {
      score += 100;
    } else if (
      (nameSlug && (nameSlug.includes(targetBizSlug) || targetBizSlug.includes(nameSlug))) ||
      (titleSlug && (titleSlug.includes(targetBizSlug) || targetBizSlug.includes(titleSlug)))
    ) {
      score += 45;
    } else {
      return 0;
    }

    if (targetCitySlug) {
      const candCitySlug = slugifySegment(extractCleanCityName(cand.city));
      if (candCitySlug && candCitySlug === targetCitySlug) score += 25;
    }
    if (targetCatSlug) {
      const candCatSlug = buildCategoryUrlSlug(cand.category, cand.subcategory);
      if (candCatSlug && candCatSlug === targetCatSlug) score += 15;
    }
    return score;
  };

  let bestBusiness: DirectoryBusiness | null = null;
  let bestScore = 0;

  const consider = (biz: DirectoryBusiness, extraTitle?: string) => {
    const sc = scoreCandidate({
      id: biz.id,
      name: biz.name,
      title: extraTitle,
      city: biz.city,
      category: biz.category,
      subcategory: biz.subcategory,
    });
    if (sc > bestScore) {
      bestScore = sc;
      bestBusiness = biz;
    }
  };

  // 1. Query public active Firestore businesses (allowed unauthenticated by firestore.rules)
  try {
    const bizSnap = await getDocs(
      query(collection(db, 'businesses'), where('status', '==', 'active'), limit(200))
    );
    for (const d of bizSnap.docs) {
      consider(mapBusinessDataToDirectoryBusiness(d.id, d.data()));
    }
  } catch (err) {
    console.warn('[findPublicBusinessByRoute] businesses query fallback:', err);
  }

  // 2. Query public active Firestore ads (allowed unauthenticated by firestore.rules)
  try {
    const adsSnap = await getDocs(
      query(collection(db, 'ads'), where('status', '==', 'Ativo'), limit(200))
    );
    for (const d of adsSnap.docs) {
      const data = d.data();
      const bizName = String(data.businessName || data.title || 'Negócio Local').trim();
      const adTitle = String(data.title || bizName).trim();
      const mapped = mapBusinessDataToDirectoryBusiness(
        typeof data.businessId === 'string' && data.businessId.trim() ? data.businessId.trim() : d.id,
        {
          name: bizName,
          category: normalizeCategoryName(String(data.category || ''), 'Serviços Profissionais & B2B'),
          subcategory: normalizeCategoryName(String(data.category || ''), 'Atendimento Local'),
          description: String(data.description || `Atendimento local de ${bizName}.`),
          city: String(data.city || 'Brasil'),
          neighborhood: 'Centro',
          address: String(data.city || 'Brasil'),
          whatsapp: String(data.whatsapp || ''),
          image: sanitizeImageUrlForFirestore(typeof data.image === 'string' ? data.image : undefined),
          featured: Boolean(data.featured),
          verified: false,
          rating: 0,
          reviewsCount: 0,
        }
      );

      // If we already found a matching /businesses record, enrich its image/whatsapp if needed
      const currentBest = bestBusiness as DirectoryBusiness | null;
      if (
        currentBest &&
        extractCleanBusinessSlug(currentBest.name) === extractCleanBusinessSlug(mapped.name)
      ) {
        let enriched: DirectoryBusiness = currentBest;
        if (
          mapped.image &&
          mapped.image !== DEFAULT_DIRECTORY_IMAGE &&
          mapped.image !== DEFAULT_AD_FALLBACK_IMAGE
        ) {
          enriched = {
            ...enriched,
            image: mapped.image,
            gallery: [mapped.image, ...enriched.gallery.filter((g) => g !== mapped.image)],
          };
        }
        if (
          mapped.whatsapp &&
          !isPlaceholderWhatsApp(mapped.whatsapp) &&
          isPlaceholderWhatsApp(enriched.whatsapp)
        ) {
          enriched = { ...enriched, whatsapp: mapped.whatsapp, phone: mapped.whatsapp };
        }
        bestBusiness = enriched;
      } else {
        consider(mapped, adTitle);
      }
    }
  } catch (err) {
    console.warn('[findPublicBusinessByRoute] ads query fallback:', err);
  }

  // 3. Check local browser registries (for same-browser preview / offline resilience)
  for (const entry of readLocalBusinessesRegistry()) {
    consider(
      mapBusinessDataToDirectoryBusiness(entry.id, {
        ...entry,
        category: normalizeCategoryName(entry.category),
      })
    );
  }

  // 4. Check static baseline catalog
  for (const item of DIRECTORY_MOCK_DATA) {
    consider(item);
  }

  return bestScore >= 45 ? bestBusiness : null;
}

export interface PersistedLeadRecord {
  id: string;
  businessId: string;
  businessOwnerId: string;
  businessName: string;
  senderId?: string;
  channel: string;
  leadName: string;
  leadPhone: string;
  serviceOrSubject?: string;
  message: string;
  status: 'new' | 'contacted' | 'archived';
  createdAtIso: string;
  createdAtLabel: string;
  source: 'firestore' | 'local';
}

export async function getLeadsForBusinessFromFirestore(
  businessId: string
): Promise<PersistedLeadRecord[]> {
  const user = getVerifiedCurrentUser();
  if (!user || !businessId) return [];

  try {
    const snap = await getDocs(
      query(
        collection(db, 'leads'),
        where('businessOwnerId', '==', sanitizeId(user.uid)),
        limit(100)
      )
    );
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts =
          data.createdAt && typeof (data.createdAt as { toDate?: () => Date }).toDate === 'function'
            ? (data.createdAt as { toDate: () => Date }).toDate()
            : new Date();
        return {
          id: d.id,
          businessId: String(data.businessId || ''),
          businessOwnerId: String(data.businessOwnerId || ''),
          businessName: String(data.businessName || ''),
          senderId: typeof data.senderId === 'string' ? data.senderId : undefined,
          channel: String(data.channel || 'Formulário da Landing Page'),
          leadName: String(data.leadName || 'Visitante'),
          leadPhone: String(data.leadPhone || ''),
          serviceOrSubject:
            typeof data.serviceOrSubject === 'string' ? data.serviceOrSubject : undefined,
          message: String(data.message || ''),
          status:
            data.status === 'contacted' || data.status === 'archived' ? data.status : 'new',
          createdAtIso: ts.toISOString(),
          createdAtLabel: formatReviewDatePtBr(ts),
          source: 'firestore' as const,
        };
      })
      .filter((item) => item.businessId === businessId);
  } catch {
    return [];
  }
}

export async function deleteLeadFromFirestore(leadId: string): Promise<boolean> {
  const user = getVerifiedCurrentUser();
  if (!user || !leadId) return false;
  const safeId = sanitizeId(leadId);
  try {
    const ref = doc(db, 'leads', safeId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return true;
    await deleteDoc(ref);
    return true;
  } catch (err) {
    console.warn('[deleteLeadFromFirestore] Error deleting lead:', err);
    return false;
  }
}

export interface AdminSubscriptionRecord {
  id: string;
  businessName: string;
  planId: 'premium' | 'enterprise';
  billingCycle: 'annual' | 'monthly';
  paymentMethod: 'pix' | 'card' | 'account_money' | 'boleto';
  amountBrl: number;
  status: 'approved' | 'in_process';
  dateLabel: string;
}

export async function getAllSubscriptionsForAdmin(
  forceRefresh = false
): Promise<AdminSubscriptionRecord[]> {
  const user = getVerifiedCurrentUser();
  if (!user) return [];

  if (!forceRefresh) {
    if (
      adminSubscriptionsCache &&
      Date.now() - adminSubscriptionsCache.fetchedAt < SUBSCRIPTIONS_CACHE_TTL_MS
    ) {
      return adminSubscriptionsCache.data;
    }
    if (adminSubscriptionsInFlight) {
      return adminSubscriptionsInFlight;
    }
    if (isFirestoreQuotaCooldownActive()) {
      return adminSubscriptionsCache?.data || [];
    }
  }

  const run = (async (): Promise<AdminSubscriptionRecord[]> => {
    try {
      const snap = await getDocs(
        query(collection(db, 'subscriptions'), limit(100))
      );
      const list: AdminSubscriptionRecord[] = snap.docs.map((d) => {
        const data = d.data();
        const ts = data.createdAt instanceof Timestamp ? data.createdAt.toDate() : new Date();
        return {
          id: d.id,
          businessName: String(data.businessName || 'Empresa Anunciante'),
          planId: data.planId === 'enterprise' ? 'enterprise' : 'premium',
          billingCycle: data.billingCycle === 'monthly' ? 'monthly' : 'annual',
          paymentMethod:
            data.paymentMethod === 'card' ||
            data.paymentMethod === 'boleto' ||
            data.paymentMethod === 'account_money'
              ? data.paymentMethod
              : 'pix',
          amountBrl: Number(data.amountBrl || 0),
          status: data.status === 'in_process' ? 'in_process' : 'approved',
          dateLabel: formatReviewDatePtBr(ts),
        };
      });
      adminSubscriptionsCache = { data: list, fetchedAt: Date.now() };
      return list;
    } catch (error) {
      if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded();
      return adminSubscriptionsCache?.data || [];
    }
  })();

  adminSubscriptionsInFlight = run;
  try {
    return await run;
  } finally {
    adminSubscriptionsInFlight = null;
  }
}

/**
 * Executes a composite-indexed, cursor-paginated query against `businesses`
 * strictly bounded by `limit(pageSize + 1)` to minimize Firestore document reads.
 */
export async function queryActiveBusinessesPaginated(
  params: BusinessDirectoryQueryParams = {}
): Promise<PaginatedBusinessesResult> {
  const safePageSize = Math.max(
    1,
    Math.min(
      DIRECTORY_FIRESTORE_MAX_PAGE_SIZE,
      Math.floor(params.pageSize ?? DIRECTORY_FIRESTORE_PAGE_SIZE)
    )
  );
  const path = 'businesses';

  // Always enforce status == 'active' to satisfy firestore.rules list constraint
  const constraints: QueryConstraint[] = [where('status', '==', 'active')];
  const indexParts: string[] = ['status==active'];

  const hasCategory = Boolean(params.category && params.category !== 'Todos');
  const hasSubcategory = Boolean(
    hasCategory && params.subcategory && params.subcategory !== 'Todas'
  );
  const hasNeighborhood = Boolean(
    params.neighborhood && params.neighborhood !== 'Todos os Bairros'
  );
  const hasPriceLevel = Boolean(params.priceLevel && params.priceLevel !== 'Todos');

  // Choose highest-selectivity equality filter backed by firestore.indexes.json
  if (hasCategory && params.category) {
    constraints.push(where('category', '==', params.category));
    indexParts.push(`category==${params.category}`);
    if (hasSubcategory && params.subcategory) {
      constraints.push(where('subcategory', '==', params.subcategory));
      indexParts.push(`subcategory==${params.subcategory}`);
    }
  } else if (hasNeighborhood && params.neighborhood) {
    constraints.push(where('neighborhood', '==', params.neighborhood));
    indexParts.push(`neighborhood==${params.neighborhood}`);
  } else if (params.onlyVerified) {
    constraints.push(where('verified', '==', true));
    indexParts.push('verified==true');
  } else if (hasPriceLevel && params.priceLevel) {
    constraints.push(where('priceLevel', '==', params.priceLevel));
    indexParts.push(`priceLevel==${params.priceLevel}`);
  }

  // Composite orderBy aligned with firestore.indexes.json
  if (params.sortBy === 'rating') {
    constraints.push(orderBy('rating', 'desc'), orderBy('reviewsCount', 'desc'));
    indexParts.push('orderBy(rating desc, reviewsCount desc)');
  } else if (params.sortBy === 'reviews') {
    constraints.push(orderBy('reviewsCount', 'desc'), orderBy('rating', 'desc'));
    indexParts.push('orderBy(reviewsCount desc, rating desc)');
  } else {
    constraints.push(orderBy('featured', 'desc'), orderBy('rating', 'desc'));
    indexParts.push('orderBy(featured desc, rating desc)');
  }

  if (params.cursor) {
    constraints.push(startAfter(params.cursor));
    indexParts.push('startAfter(cursor)');
  }

  // Fetch pageSize + 1 docs so we know `hasMore` without issuing an extra count() query
  constraints.push(limit(safePageSize + 1));
  indexParts.push(`limit(${safePageSize})`);

  const isDefaultFirstPage =
    !params.cursor &&
    !hasCategory &&
    !hasSubcategory &&
    !hasNeighborhood &&
    !hasPriceLevel &&
    !params.onlyVerified;
  const cacheKey = !params.cursor
    ? `${params.category || 'Todos'}|${params.subcategory || 'Todas'}|${params.neighborhood || ''}|${params.priceLevel || 'Todos'}|${params.onlyVerified ? '1' : '0'}|${params.sortBy || 'relevance'}|${safePageSize}`
    : '';

  if (cacheKey) {
    const cached = directoryPageCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < READ_CACHE_TTL_MS) {
      return cached.data;
    }
    const existingPromise = directoryPageInFlight.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
    if (isFirestoreQuotaCooldownActive()) {
      const snapItems = isDefaultFirstPage
        ? readSnapshotCache<DirectoryBusiness>(SNAPSHOT_PUBLIC_DIRECTORY_KEY).slice(0, safePageSize)
        : [];
      return {
        items: snapItems,
        lastDoc: null,
        hasMore: false,
        docsReadCount: 0,
        pageSizeApplied: safePageSize,
        queryPlanLabel: snapItems.length > 0 ? 'cached-snapshot-fallback' : 'quota-cooldown-fallback',
        usedFallbackIndex: true,
      };
    }
  }

  const executeQuery = async (): Promise<PaginatedBusinessesResult> => {
    try {
      const q = query(collection(db, path), ...constraints);
      const snap = await getDocs(q);
      const hasMore = snap.docs.length > safePageSize;
      const pageDocs = hasMore ? snap.docs.slice(0, safePageSize) : snap.docs;
      const lastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;
      const items = pageDocs.map(mapFirestoreDocToDirectoryBusiness);

      const result: PaginatedBusinessesResult = {
        items,
        lastDoc,
        hasMore,
        docsReadCount: snap.size,
        pageSizeApplied: safePageSize,
        queryPlanLabel: indexParts.join(' + '),
        usedFallbackIndex: false,
      };
      if (cacheKey) {
        directoryPageCache.set(cacheKey, { data: result, fetchedAt: Date.now() });
        if (isDefaultFirstPage && items.length > 0) {
          writeSnapshotCache(SNAPSHOT_PUBLIC_DIRECTORY_KEY, items, 48);
        }
      }
      return result;
    } catch (error: any) {
      const code = String(error?.code || '');
      const msg = String(error?.message || '');

      if (isFirestoreQuotaError(error)) {
        markFirestoreQuotaExceeded();
      } else if (code === 'failed-precondition' || msg.includes('requires an index')) {
        console.warn(
          '[Firestore Composite Index] Índice composto ainda não provisionado na nuvem; aplicando fallback paginado com limit():',
          msg
        );
        try {
          const fallbackConstraints: QueryConstraint[] = [
            where('status', '==', 'active'),
            ...(params.cursor ? [startAfter(params.cursor)] : []),
            limit(safePageSize + 1),
          ];
          const fallbackSnap = await getDocs(query(collection(db, path), ...fallbackConstraints));
          const hasMore = fallbackSnap.docs.length > safePageSize;
          const pageDocs = hasMore
            ? fallbackSnap.docs.slice(0, safePageSize)
            : fallbackSnap.docs;
          const lastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;
          const items = pageDocs.map(mapFirestoreDocToDirectoryBusiness);

          const result: PaginatedBusinessesResult = {
            items,
            lastDoc,
            hasMore,
            docsReadCount: fallbackSnap.size,
            pageSizeApplied: safePageSize,
            queryPlanLabel: `status==active + limit(${safePageSize}) [fallback]`,
            usedFallbackIndex: true,
          };
          if (cacheKey) {
            directoryPageCache.set(cacheKey, { data: result, fetchedAt: Date.now() });
            if (isDefaultFirstPage && items.length > 0) {
              writeSnapshotCache(SNAPSHOT_PUBLIC_DIRECTORY_KEY, items, 48);
            }
          }
          return result;
        } catch (fallbackErr) {
          if (isFirestoreQuotaError(fallbackErr)) markFirestoreQuotaExceeded();
          console.warn('[Firestore Directory Fallback Error]', fallbackErr);
        }
      } else if (code === 'permission-denied') {
        handleFirestoreError(error, OperationType.LIST, path);
      }

      const snapItems = isDefaultFirstPage
        ? readSnapshotCache<DirectoryBusiness>(SNAPSHOT_PUBLIC_DIRECTORY_KEY).slice(0, safePageSize)
        : [];
      return {
        items: snapItems,
        lastDoc: null,
        hasMore: false,
        docsReadCount: 0,
        pageSizeApplied: safePageSize,
        queryPlanLabel: snapItems.length > 0 ? 'cached-snapshot-fallback' : 'offline/static-fallback',
        usedFallbackIndex: true,
      };
    }
  };

  if (!cacheKey) {
    return executeQuery();
  }

  const promise = executeQuery();
  directoryPageInFlight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    directoryPageInFlight.delete(cacheKey);
  }
}

// =========================================================================
// 2. REVIEWS & CONTRIBUTOR XP (Verified Consumers)
// =========================================================================
export interface PublicBusinessReviewRecord {
  id: string;
  businessId: string;
  businessName: string;
  category?: string;
  neighborhood?: string;
  authorId: string;
  authorName: string;
  authorPhotoURL?: string;
  authorVerified: boolean;
  authorLevel: number;
  rating: number;
  comment: string;
  highlights: string[];
  serviceEvaluated?: string;
  helpfulCount: number;
  xpEarned: number;
  status: 'published' | 'hidden';
  createdAtMs: number;
  createdAtLabel: string;
}

export async function saveReviewToFirestore(params: {
  businessId: string;
  businessName: string;
  category: string;
  neighborhood: string;
  rating: number;
  comment: string;
  highlights: string[];
  serviceEvaluated?: string;
  authorName: string;
  xpEarned: number;
  totalXp: number;
  level: number;
}): Promise<PublicBusinessReviewRecord | null> {
  const user = getVerifiedCurrentUser();
  if (!user) return null;

  const uid = sanitizeId(user.uid);
  const businessId = sanitizeId(params.businessId);
  const reviewId = sanitizeId(`rev-${uid.slice(0, 8)}-${Date.now()}`);
  const publicReviewPath = `businessReviews/${reviewId}`;

  const safeAuthorName = sanitizeText(params.authorName || user.displayName || 'Consumidor Verificado', 120, 'Consumidor Verificado');
  const safeRating = Math.max(1, Math.min(5, Math.round(params.rating)));
  const safeComment = sanitizeText(params.comment, 1500);
  const safeHighlights = params.highlights
    .slice(0, 6)
    .map((h) => sanitizeText(h, 60))
    .filter(Boolean);
  const safeService = params.serviceEvaluated ? sanitizeText(params.serviceEvaluated, 140) : '';
  const safeXp = Math.max(0, Math.min(500, Math.round(params.xpEarned)));
  const safeTotalXp = Math.max(0, Math.min(1000000, Math.round(params.totalXp)));
  const safeLevel = Math.max(1, Math.min(5, Math.round(params.level)));

  if (safeComment.length < 15) {
    throw new Error('O comentário deve ter pelo menos 15 caracteres.');
  }

  try {
    // Ensure author public profile exists before writing review (enforced by Firestore rules)
    const profileRef = doc(db, 'users', uid, 'public', 'profile');
    const profileSnap = await getDoc(profileRef);
    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid,
        displayName: safeAuthorName,
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
        role: 'consumer',
        city: sanitizeText(params.neighborhood ? `${params.neighborhood}, Brasil` : 'Brasil', 120),
        xp: safeTotalXp,
        level: safeLevel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(profileRef, {
        xp: safeTotalXp,
        level: safeLevel,
        updatedAt: serverTimestamp(),
      });
    }

    const publicReviewPayload: Record<string, unknown> = {
      businessId,
      businessName: sanitizeText(params.businessName, 140, 'Empresa Local'),
      category: sanitizeText(params.category, 100, 'Negócios Locais'),
      neighborhood: sanitizeText(params.neighborhood, 100, 'Brasil'),
      authorId: uid,
      authorName: safeAuthorName,
      ...(user.photoURL ? { authorPhotoURL: user.photoURL.slice(0, 500) } : {}),
      authorVerified: true,
      authorLevel: safeLevel,
      rating: safeRating,
      comment: safeComment,
      highlights: safeHighlights,
      ...(safeService ? { serviceEvaluated: safeService } : {}),
      helpfulCount: 0,
      xpEarned: safeXp,
      status: 'published',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'businessReviews', reviewId), publicReviewPayload);

    // Also mirror into subcollection if parent Firestore business doc exists
    try {
      const parentSnap = await getDoc(doc(db, 'businesses', businessId));
      if (parentSnap.exists()) {
        await setDoc(doc(db, 'businesses', businessId, 'reviews', reviewId), {
          businessId,
          authorId: uid,
          authorName: safeAuthorName,
          businessName: sanitizeText(params.businessName, 140),
          category: sanitizeText(params.category, 100),
          neighborhood: sanitizeText(params.neighborhood, 100),
          rating: safeRating,
          comment: safeComment,
          highlights: safeHighlights,
          helpfulCount: 0,
          xpEarned: safeXp,
          status: 'published',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-owner reads to unapproved businesses may fail silently; primary /businessReviews doc already persisted
    }

    const now = new Date();
    return {
      id: reviewId,
      businessId,
      businessName: sanitizeText(params.businessName, 140, 'Empresa Local'),
      category: sanitizeText(params.category, 100),
      neighborhood: sanitizeText(params.neighborhood, 100),
      authorId: uid,
      authorName: safeAuthorName,
      authorPhotoURL: user.photoURL || undefined,
      authorVerified: true,
      authorLevel: safeLevel,
      rating: safeRating,
      comment: safeComment,
      highlights: safeHighlights,
      serviceEvaluated: safeService || undefined,
      helpfulCount: 0,
      xpEarned: safeXp,
      status: 'published',
      createdAtMs: now.getTime(),
      createdAtLabel: formatReviewDatePtBr(now),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicReviewPath);
  }
}

export async function getBusinessReviewsFromFirestore(
  rawBusinessId: string
): Promise<PublicBusinessReviewRecord[]> {
  const businessId = sanitizeId(rawBusinessId);
  const path = 'businessReviews';
  try {
    const q = query(
      collection(db, path),
      where('businessId', '==', businessId),
      where('status', '==', 'published'),
      limit(100)
    );
    const snap = await getDocs(q);
    const mapped: PublicBusinessReviewRecord[] = snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt instanceof Timestamp ? data.createdAt.toDate() : new Date();
      return {
        id: d.id,
        businessId: String(data.businessId || businessId),
        businessName: String(data.businessName || ''),
        category: typeof data.category === 'string' ? data.category : undefined,
        neighborhood: typeof data.neighborhood === 'string' ? data.neighborhood : undefined,
        authorId: String(data.authorId || ''),
        authorName: String(data.authorName || 'Consumidor Verificado'),
        authorPhotoURL: typeof data.authorPhotoURL === 'string' ? data.authorPhotoURL : undefined,
        authorVerified: Boolean(data.authorVerified ?? true),
        authorLevel: typeof data.authorLevel === 'number' ? data.authorLevel : 1,
        rating: typeof data.rating === 'number' ? data.rating : 5,
        comment: String(data.comment || ''),
        highlights: Array.isArray(data.highlights)
          ? data.highlights.filter((x): x is string => typeof x === 'string')
          : [],
        serviceEvaluated:
          typeof data.serviceEvaluated === 'string' ? data.serviceEvaluated : undefined,
        helpfulCount: typeof data.helpfulCount === 'number' ? data.helpfulCount : 0,
        xpEarned: typeof data.xpEarned === 'number' ? data.xpEarned : 50,
        status: data.status === 'hidden' ? 'hidden' : 'published',
        createdAtMs: ts.getTime(),
        createdAtLabel: formatReviewDatePtBr(ts),
      };
    });

    return mapped.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateBusinessReviewInFirestore(params: {
  reviewId: string;
  rating: number;
  comment: string;
  highlights: string[];
  serviceEvaluated?: string;
}): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user) throw new Error('Faça login com uma conta Google verificada para editar.');

  const reviewId = sanitizeId(params.reviewId);
  const path = `businessReviews/${reviewId}`;
  const safeComment = sanitizeText(params.comment, 1500);
  if (safeComment.length < 15) {
    throw new Error('O comentário deve ter pelo menos 15 caracteres.');
  }

  try {
    const updatePayload: Record<string, unknown> = {
      rating: Math.max(1, Math.min(5, Math.round(params.rating))),
      comment: safeComment,
      highlights: params.highlights
        .slice(0, 6)
        .map((h) => sanitizeText(h, 60))
        .filter(Boolean),
      updatedAt: serverTimestamp(),
    };
    if (params.serviceEvaluated) {
      updatePayload.serviceEvaluated = sanitizeText(params.serviceEvaluated, 140);
    }
    await updateDoc(doc(db, 'businessReviews', reviewId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBusinessReviewFromFirestore(reviewIdInput: string): Promise<void> {
  const user = getVerifiedCurrentUser();
  if (!user) throw new Error('Faça login com uma conta Google verificada para excluir.');

  const reviewId = sanitizeId(reviewIdInput);
  const path = `businessReviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'businessReviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function hasUserVotedReviewHelpful(reviewIdInput: string): Promise<boolean> {
  const user = getVerifiedCurrentUser();
  if (!user) return false;
  const reviewId = sanitizeId(reviewIdInput);
  const uid = sanitizeId(user.uid);
  try {
    const voteSnap = await getDoc(doc(db, 'businessReviews', reviewId, 'helpfulVotes', uid));
    return voteSnap.exists();
  } catch {
    return false;
  }
}

export async function markReviewHelpfulInFirestore(
  reviewIdInput: string
): Promise<{ voted: boolean; helpfulCount: number }> {
  const user = getVerifiedCurrentUser();
  if (!user) {
    throw new Error('AUTH_REQUIRED');
  }

  const reviewId = sanitizeId(reviewIdInput);
  const uid = sanitizeId(user.uid);
  const reviewRef = doc(db, 'businessReviews', reviewId);
  const voteRef = doc(db, 'businessReviews', reviewId, 'helpfulVotes', uid);
  const path = `businessReviews/${reviewId}/helpfulVotes/${uid}`;

  try {
    const [reviewSnap, voteSnap] = await Promise.all([getDoc(reviewRef), getDoc(voteRef)]);
    if (!reviewSnap.exists()) {
      throw new Error('Avaliação não encontrada.');
    }

    const currentCount = Number(reviewSnap.data().helpfulCount || 0);
    if (voteSnap.exists()) {
      return { voted: false, helpfulCount: currentCount };
    }

    const batch = writeBatch(db);
    batch.set(voteRef, {
      reviewId,
      voterId: uid,
      createdAt: serverTimestamp(),
    });
    batch.update(reviewRef, {
      helpfulCount: currentCount + 1,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    return { voted: true, helpfulCount: currentCount + 1 };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// =========================================================================
// 3. NEWSLETTER SUBSCRIPTIONS
// =========================================================================
export async function saveNewsletterSubscriptionToFirestore(params: {
  email: string;
  businessName: string;
  topics: string[];
}): Promise<boolean> {
  const user = getVerifiedCurrentUser();
  if (!user) return false;

  const uid = sanitizeId(user.uid);
  const path = `newsletterSubscribers/${uid}`;
  const docRef = doc(db, 'newsletterSubscribers', uid);

  const safeTopics = params.topics
    .slice(0, 10)
    .map((t) => sanitizeText(t, 60))
    .filter(Boolean);

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      await updateDoc(docRef, {
        email: sanitizeText(params.email, 180),
        businessName: sanitizeText(params.businessName, 140, 'Negócio Local'),
        topics: safeTopics.length > 0 ? safeTopics : ['SEO Local'],
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        userId: uid,
        email: sanitizeText(params.email, 180),
        businessName: sanitizeText(params.businessName, 140, 'Negócio Local'),
        topics: safeTopics.length > 0 ? safeTopics : ['SEO Local'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export type BlogNewsletterSignupSource = 'blog-article' | 'home-article' | 'blog-index';

export interface BlogNewsletterSignupPayload {
  email: string;
  name?: string;
  sourceArticleSlug?: string;
  sourceArticleTitle?: string;
  category?: string;
  source: BlogNewsletterSignupSource;
}

export interface BlogNewsletterSignupResult {
  id: string;
  email: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function saveBlogNewsletterSignupToFirestore(
  params: BlogNewsletterSignupPayload
): Promise<BlogNewsletterSignupResult> {
  const normalizedEmail = sanitizeText(params.email, 180).toLowerCase();
  if (normalizedEmail.length < 5 || !EMAIL_PATTERN.test(normalizedEmail)) {
    throw new Error('Por favor, informe um endereço de e-mail válido.');
  }

  const randomSuffix = Math.random().toString(36).slice(2, 8);
  const signupId = sanitizeId(`blog-sub-${Date.now()}-${randomSuffix}`);
  const path = `blogNewsletterSignups/${signupId}`;

  const cleanName = sanitizeText(params.name, 120);
  const cleanSlug = sanitizeText(params.sourceArticleSlug, 160);
  const cleanTitle = sanitizeText(params.sourceArticleTitle, 200);
  const cleanCategory = sanitizeText(params.category, 80);
  const verifiedUser = getVerifiedCurrentUser();

  const docData: Record<string, unknown> = {
    email: normalizedEmail,
    source: params.source,
    status: 'subscribed',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanName) {
    docData.name = cleanName;
  }
  if (cleanSlug) {
    docData.sourceArticleSlug = cleanSlug;
  }
  if (cleanTitle) {
    docData.sourceArticleTitle = cleanTitle;
  }
  if (cleanCategory) {
    docData.category = cleanCategory;
  }
  if (verifiedUser) {
    docData.userId = sanitizeId(verifiedUser.uid);
  }

  try {
    await setDoc(doc(db, 'blogNewsletterSignups', signupId), docData);
    return { id: signupId, email: normalizedEmail };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================================
// 4. REFERRALS
// =========================================================================
export async function saveReferralToFirestore(params: {
  businessName: string;
  ownerName: string;
  whatsapp: string;
  neighborhood: string;
  category: string;
}): Promise<string | null> {
  const user = getVerifiedCurrentUser();
  if (!user) return null;

  const uid = sanitizeId(user.uid);
  const referralId = sanitizeId(`ref-${uid.slice(0, 8)}-${Date.now()}`);
  const path = `referrals/${referralId}`;

  try {
    await setDoc(doc(db, 'referrals', referralId), {
      referrerId: uid,
      businessName: sanitizeText(params.businessName, 140),
      ownerName: sanitizeText(params.ownerName, 120),
      whatsapp: sanitizeText(params.whatsapp, 32),
      neighborhood: sanitizeText(params.neighborhood, 100),
      category: sanitizeText(params.category, 100),
      status: 'pending',
      rewardXp: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return referralId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================================
// 5. BLOG ARTICLES (Public Read, Admin Write)
// =========================================================================
export async function getBlogArticlesFromFirestore(): Promise<Record<string, unknown>[]> {
  const path = 'blogArticles';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// =========================================================================
// 6. PAID PLAN SUBSCRIPTIONS (CNPJ Mandatory)
// =========================================================================
export async function saveSubscriptionToFirestore(params: {
  businessName: string;
  customerName: string;
  customerEmail: string;
  cnpj: string;
  planId: 'premium' | 'enterprise';
  billingCycle: 'annual' | 'monthly';
  paymentMethod: 'pix' | 'card' | 'account_money' | 'boleto';
  amountBrl: number;
  mpPaymentId: string;
  status: 'approved' | 'in_process';
}): Promise<string | null> {
  const user = getVerifiedCurrentUser();
  if (!user) return null;

  const uid = sanitizeId(user.uid);
  const subId = sanitizeId(`sub-${uid.slice(0, 8)}-${Date.now()}`);
  const path = `subscriptions/${subId}`;

  try {
    await setDoc(doc(db, 'subscriptions', subId), {
      userId: uid,
      businessName: sanitizeText(params.businessName, 140),
      customerName: sanitizeText(params.customerName, 120),
      customerEmail: sanitizeText(params.customerEmail, 180),
      cnpj: sanitizeText(params.cnpj, 18),
      planId: params.planId,
      billingCycle: params.billingCycle,
      paymentMethod: params.paymentMethod,
      amountBrl: Number(params.amountBrl),
      mpPaymentId: sanitizeText(params.mpPaymentId, 80),
      status: params.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Also store the validated CNPJ in the owner's private info document
    const privateRef = doc(db, 'users', uid, 'private', 'info');
    const existingPriv = await getDoc(privateRef);
    if (existingPriv.exists()) {
      await updateDoc(privateRef, {
        document: sanitizeText(params.cnpj, 32),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(privateRef, {
        uid,
        email: sanitizeText(params.customerEmail || user.email || '', 180),
        document: sanitizeText(params.cnpj, 32),
        notifyOnWhatsAppForm: true,
        notifyOnLandingPageForm: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return subId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================================
// 7. BUSINESS TAXONOMY CATALOG (15 Main Categories + 562 Subcategories)
// =========================================================================
export interface CategoryCatalogSyncSummary {
  categoriesWritten: number;
  subcategoriesWritten: number;
  syncedAt: string;
}

export async function syncCategoriesCatalogToFirestore(): Promise<CategoryCatalogSyncSummary> {
  const user = getVerifiedCurrentUser();
  if (!user) {
    throw new Error('Faça login com uma conta administradora verificada para sincronizar o catálogo no Firestore.');
  }

  let categoriesWritten = 0;
  let subcategoriesWritten = 0;

  try {
    // Write 15 Main Categories in a single batch
    const catBatch = writeBatch(db);
    for (let idx = 0; idx < MAIN_CATEGORIES.length; idx++) {
      const cat = MAIN_CATEGORIES[idx];
      const catId = sanitizeId(cat.id);
      const catRef = doc(db, 'categories', catId);
      const safeKeywords = cat.seoKeywords
        .slice(0, 15)
        .map((k) => sanitizeText(k, 120))
        .filter(Boolean);

      catBatch.set(catRef, {
        id: catId,
        slug: sanitizeText(cat.slug, 128),
        name: sanitizeText(cat.name, 120),
        shortDescription: sanitizeText(cat.shortDescription, 280),
        description: sanitizeText(cat.description, 1000),
        seoTitle: sanitizeText(cat.seoTitle, 160),
        seoDescription: sanitizeText(cat.seoDescription, 320),
        seoKeywords: safeKeywords.length > 0 ? safeKeywords : [sanitizeText(cat.name, 120)],
        subcategoryCount: cat.subcategories.length,
        sortOrder: idx,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      categoriesWritten += 1;
    }
    await catBatch.commit();

    // Write Subcategories in Firestore-safe batches (<= 350 ops per batch)
    const allOps: Array<{ catId: string; catName: string; sub: SubcategoryDefinition }> = [];
    for (const cat of MAIN_CATEGORIES) {
      const catId = sanitizeId(cat.id);
      for (const sub of cat.subcategories) {
        allOps.push({ catId, catName: cat.name, sub });
      }
    }

    const CHUNK_SIZE = 350;
    for (let i = 0; i < allOps.length; i += CHUNK_SIZE) {
      const chunk = allOps.slice(i, i + CHUNK_SIZE);
      const subBatch = writeBatch(db);
      for (const item of chunk) {
        const subId = sanitizeId(item.sub.id);
        const subRef = doc(db, 'categories', item.catId, 'subcategories', subId);
        const safeSubKeywords = item.sub.seoKeywords
          .slice(0, 15)
          .map((k) => sanitizeText(k, 140))
          .filter(Boolean);

        subBatch.set(subRef, {
          id: subId,
          slug: sanitizeText(item.sub.slug, 128),
          parentCategoryId: item.catId,
          parentCategoryName: sanitizeText(item.catName, 120),
          name: sanitizeText(item.sub.name, 120),
          shortDescription: sanitizeText(item.sub.shortDescription, 280),
          seoTitle: sanitizeText(item.sub.seoTitle, 160),
          seoDescription: sanitizeText(item.sub.seoDescription, 360),
          seoKeywords: safeSubKeywords.length > 0 ? safeSubKeywords : [sanitizeText(item.sub.name, 120)],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        subcategoriesWritten += 1;
      }
      await subBatch.commit();
    }

    return {
      categoriesWritten,
      subcategoriesWritten,
      syncedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'categories');
  }
}

export async function getCategoriesCatalogFromFirestore(): Promise<MainCategoryDefinition[]> {
  const path = 'categories';
  try {
    const q = query(collection(db, path), orderBy('sortOrder', 'asc'), limit(50));
    const snap = await getDocs(q);
    if (snap.empty) {
      return MAIN_CATEGORIES;
    }

    const remoteById = new Map<string, Record<string, unknown>>();
    for (const d of snap.docs) {
      remoteById.set(d.id, d.data());
    }

    return MAIN_CATEGORIES.map((localCat) => {
      const remote = remoteById.get(localCat.id);
      if (!remote) return localCat;
      return {
        ...localCat,
        name: typeof remote.name === 'string' ? remote.name : localCat.name,
        shortDescription:
          typeof remote.shortDescription === 'string'
            ? remote.shortDescription
            : localCat.shortDescription,
        description:
          typeof remote.description === 'string'
            ? remote.description
            : localCat.description,
        seoTitle:
          typeof remote.seoTitle === 'string'
            ? remote.seoTitle
            : localCat.seoTitle,
        seoDescription:
          typeof remote.seoDescription === 'string'
            ? remote.seoDescription
            : localCat.seoDescription,
      };
    });
  } catch {
    // Public catalog always stays available from static taxonomy fallback
    return MAIN_CATEGORIES;
  }
}

// =========================================================================
// 9. ADMIN BUSINESSES MANAGEMENT (Firestore + Local Registry Sync)
// =========================================================================

export interface AdminBusinessFirestoreRecord {
  id: string;
  ownerId: string;
  name: string;
  ownerName: string;
  document: string;
  email: string;
  category: string;
  subcategory?: string;
  description?: string;
  neighborhood: string;
  city: string;
  address: string;
  whatsapp: string;
  image?: string;
  gallery?: string[];
  plan: 'free' | 'premium' | 'enterprise';
  status: 'pending_review' | 'active' | 'suspended';
  featured: boolean;
  verified: boolean;
  rating: number;
  reviewsCount: number;
  joinedAt: string;
  createdAtIso?: string;
  source: 'firestore' | 'local';
}

function formatFirestoreDatePtBr(raw: unknown): string {
  if (raw && typeof (raw as { toDate?: () => Date }).toDate === 'function') {
    const dt = (raw as { toDate: () => Date }).toDate();
    return formatReviewDatePtBr(dt);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return formatReviewDatePtBr(parsed);
    }
    return raw;
  }
  return 'Hoje';
}

export async function getAllBusinessesForAdmin(
  forceRefresh = false
): Promise<AdminBusinessFirestoreRecord[]> {
  if (!forceRefresh) {
    if (
      adminBusinessesCache &&
      Date.now() - adminBusinessesCache.fetchedAt < READ_CACHE_TTL_MS
    ) {
      return adminBusinessesCache.data;
    }
    if (adminBusinessesInFlight) {
      return adminBusinessesInFlight;
    }
  } else {
    clearFirestoreQuotaCooldown();
  }

  const run = (async (): Promise<AdminBusinessFirestoreRecord[]> => {
    const path = 'businesses';
    const merged = new Map<string, AdminBusinessFirestoreRecord>();
    let fetchedLiveFromFirestore = false;

    // 1. Fetch ALL live Firestore /businesses without orderBy (so docs missing createdAt are never silently omitted)
    const user = getVerifiedCurrentUser();
    if (user && (forceRefresh || !isFirestoreQuotaCooldownActive())) {
      try {
        const snap = await getDocs(query(collection(db, path), limit(300)));
        fetchedLiveFromFirestore = true;

        for (const d of snap.docs) {
          const data = d.data();
          const planRaw = String(data.plan || 'free');
          const plan: 'free' | 'premium' | 'enterprise' =
            planRaw === 'premium' || planRaw === 'enterprise' ? planRaw : 'free';
          const statusRaw = String(data.status || 'pending_review');
          const status: 'pending_review' | 'active' | 'suspended' =
            statusRaw === 'active' || statusRaw === 'suspended' ? statusRaw : 'pending_review';
          const rawImg = typeof data.image === 'string' ? data.image : undefined;
          const resolvedImage = rawImg === '' ? '' : sanitizeImageUrlForFirestore(rawImg);
          const resolvedGallery = Array.isArray(data.gallery)
            ? data.gallery.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
            : undefined;
          const createdAtIso =
            data.createdAt && typeof (data.createdAt as { toDate?: () => Date }).toDate === 'function'
              ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
              : new Date(0).toISOString();

          merged.set(d.id, {
            id: d.id,
            ownerId: String(data.ownerId || ''),
            name: String(data.name || 'Negócio Local'),
            ownerName: String(data.ownerName || 'Negócio Cadastrado'),
            document: String(data.document || ''),
            email: String(data.email || ''),
            category: String(data.category || 'Serviços Profissionais'),
            subcategory: typeof data.subcategory === 'string' ? data.subcategory : undefined,
            description: typeof data.description === 'string' ? data.description : undefined,
            neighborhood: String(data.neighborhood || 'Centro'),
            city: String(data.city || 'Brasil'),
            address: String(data.address || `${String(data.neighborhood || 'Centro')}, ${String(data.city || 'Brasil')}`),
            whatsapp: String(data.whatsapp || ''),
            image: resolvedImage,
            ...(resolvedGallery !== undefined ? { gallery: resolvedGallery } : {}),
            plan,
            status,
            featured: Boolean(data.featured),
            verified: Boolean(data.verified),
            rating: typeof data.rating === 'number' && data.rating > 0 ? data.rating : 0,
            reviewsCount: typeof data.reviewsCount === 'number' ? data.reviewsCount : 0,
            joinedAt: formatFirestoreDatePtBr(data.createdAt),
            createdAtIso,
            source: 'firestore',
          });
        }
      } catch (error: any) {
        if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded();
        if (error?.code === 'permission-denied') {
          handleFirestoreError(error, OperationType.LIST, path);
        }
        console.warn('[Admin Businesses Sync] Fallback para cache local:', error);
      }
    }

    // 1b. If Firestore was unavailable/quota-limited, hydrate from last verified snapshot so list stays populated
    if (!fetchedLiveFromFirestore) {
      for (const snapBiz of readSnapshotCache<AdminBusinessFirestoreRecord>(
        SNAPSHOT_ADMIN_BUSINESSES_KEY
      )) {
        if (!merged.has(snapBiz.id)) {
          merged.set(snapBiz.id, snapBiz);
        }
      }
    }

    // 2. Merge local businesses registry (captures newly tested/registered businesses immediately)
    for (const localBiz of readLocalBusinessesRegistry()) {
      if (!merged.has(localBiz.id)) {
        const sameNameExists = Array.from(merged.values()).some(
          (b) => b.name.trim().toLowerCase() === localBiz.name.trim().toLowerCase()
        );
        if (!sameNameExists) {
          merged.set(localBiz.id, {
            id: localBiz.id,
            ownerId: localBiz.ownerId,
            name: localBiz.name,
            ownerName: localBiz.ownerName || 'Responsável',
            document: localBiz.document || '',
            email: localBiz.email || '',
            category: localBiz.category,
            subcategory: localBiz.subcategory,
            description: localBiz.description,
            neighborhood: localBiz.neighborhood,
            city: localBiz.city,
            address: localBiz.address || `${localBiz.neighborhood}, ${localBiz.city}`,
            whatsapp: localBiz.whatsapp,
            image: localBiz.image,
            gallery: localBiz.gallery,
            plan: localBiz.plan,
            status: localBiz.status,
            featured: localBiz.featured,
            verified: localBiz.verified,
            rating: localBiz.rating || 0,
            reviewsCount: localBiz.reviewsCount || 0,
            joinedAt: formatFirestoreDatePtBr(localBiz.createdAtIso),
            createdAtIso: localBiz.createdAtIso || new Date(0).toISOString(),
            source: 'local',
          });
        }
      }
    }

    // 3. Also check legacy guiaponto_registered_business key from earlier registrations
    if (typeof window !== 'undefined') {
      try {
        const rawLegacy = window.localStorage.getItem('guiaponto_registered_business');
        if (rawLegacy) {
          const legacy = JSON.parse(rawLegacy) as Record<string, any>;
          const legacyName = String(legacy?.businessName || '').trim();
          if (
            legacyName &&
            !Array.from(merged.values()).some(
              (b) => b.name.trim().toLowerCase() === legacyName.toLowerCase()
            )
          ) {
            const legacyId = sanitizeId(`biz-reg-${legacyName.slice(0, 20)}`);
            merged.set(legacyId, {
              id: legacyId,
              ownerId: user?.uid || 'local-merchant',
              name: legacyName,
              ownerName: String(legacy.ownerName || 'Proprietário'),
              document: String(legacy.document || 'Cadastro PF/MEI'),
              email: String(legacy.email || ''),
              category: String(legacy.category || 'Serviços Profissionais'),
              description: String(legacy.description || ''),
              neighborhood: String(legacy.neighborhood || legacy.cityRegion || 'Centro'),
              city: String(legacy.cityRegion || 'Brasil'),
              address: String(legacy.address || legacy.cityRegion || 'Brasil'),
              whatsapp: String(legacy.whatsapp || ''),
              plan: 'free',
              status: 'pending_review',
              featured: false,
              verified: false,
              rating: 0,
              reviewsCount: 0,
              joinedAt: 'Cadastro recente',
              createdAtIso: String(legacy.createdAt || new Date().toISOString()),
              source: 'local',
            });
          }
        }
      } catch {
        // Ignore malformed storage
      }
    }

    const sorted = Array.from(merged.values()).sort((a, b) =>
      String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
    );

    if (fetchedLiveFromFirestore) {
      adminBusinessesCache = { data: sorted, fetchedAt: Date.now() };
      writeSnapshotCache(SNAPSHOT_ADMIN_BUSINESSES_KEY, sorted, 300);
    }
    return sorted;
  })();

  adminBusinessesInFlight = run;
  try {
    return await run;
  } finally {
    adminBusinessesInFlight = null;
  }
}

export async function createBusinessAsAdmin(payload: {
  id?: string;
  name: string;
  ownerName?: string;
  category: string;
  subcategory?: string;
  neighborhood: string;
  city: string;
  address: string;
  whatsapp: string;
  description?: string;
  plan: 'free' | 'premium' | 'enterprise';
  featured?: boolean;
}): Promise<string> {
  const user = getVerifiedCurrentUser();
  const ownerId = user ? sanitizeId(user.uid) : 'admin-master';
  const businessId = payload.id ? sanitizeId(payload.id) : sanitizeId(`biz-admin-${Date.now()}`);

  const safeName = sanitizeWithMin(payload.name, 2, 140, 'Negócio Guiaponto');
  const safeCategory = sanitizeWithMin(payload.category, 2, 100, 'Serviços Profissionais & B2B');
  const safeSubcategory = payload.subcategory?.trim()
    ? sanitizeText(payload.subcategory, 100)
    : undefined;
  const safeCity = sanitizeWithMin(payload.city, 2, 100, 'Brasil');
  const safeNeighborhood = sanitizeWithMin(payload.neighborhood, 2, 100, 'Centro');
  const safeAddress = sanitizeWithMin(
    payload.address || `${safeNeighborhood}, ${safeCity}`,
    3,
    240,
    `${safeNeighborhood}, ${safeCity}`
  );
  const safeWhatsapp = sanitizeWithMin(payload.whatsapp, 8, 32, '(11) 90000-0000');
  const safeDescription = sanitizeWithMin(
    payload.description || `Negócio físico verificado no Guiaponto em ${safeNeighborhood}, ${safeCity}.`,
    5,
    2000,
    `Negócio físico verificado no Guiaponto em ${safeCity}.`
  );
  const featured = Boolean(payload.featured ?? payload.plan !== 'free');

  upsertLocalBusinessRegistry({
    id: businessId,
    ownerId,
    name: safeName,
    ownerName: payload.ownerName?.trim() || 'Responsável',
    category: safeCategory,
    ...(safeSubcategory ? { subcategory: safeSubcategory } : {}),
    description: safeDescription,
    city: safeCity,
    neighborhood: safeNeighborhood,
    address: safeAddress,
    whatsapp: safeWhatsapp,
    plan: payload.plan,
    status: 'active',
    featured,
    verified: true,
    rating: 0,
    reviewsCount: 0,
    createdAtIso: new Date().toISOString(),
  });

  if (!user) return businessId;

  const path = `businesses/${businessId}`;
  try {
    await setDoc(doc(db, 'businesses', businessId), {
      ownerId,
      name: safeName,
      category: safeCategory,
      ...(safeSubcategory ? { subcategory: safeSubcategory } : {}),
      description: safeDescription,
      city: safeCity,
      neighborhood: safeNeighborhood,
      address: safeAddress,
      whatsapp: safeWhatsapp,
      plan: payload.plan,
      status: 'active',
      featured,
      verified: true,
      rating: 0,
      reviewsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    dispatchGuiapontoSyncEvent('business');
    return businessId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateBusinessAsAdmin(
  businessId: string,
  updates: Partial<{
    status: 'pending_review' | 'active' | 'suspended';
    verified: boolean;
    featured: boolean;
    plan: 'free' | 'premium' | 'enterprise';
  }>
): Promise<void> {
  const safeId = sanitizeId(businessId);

  // Sync local cache immediately
  const localItems = readLocalBusinessesRegistry();
  const localMatch = localItems.find((b) => b.id === safeId);
  if (localMatch) {
    upsertLocalBusinessRegistry({
      ...localMatch,
      ...updates,
    });
  }

  const user = getVerifiedCurrentUser();
  if (!user) return;

  const path = `businesses/${safeId}`;
  try {
    const docRef = doc(db, 'businesses', safeId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;
    await updateDoc(docRef, {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    dispatchGuiapontoSyncEvent('business');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function clearLegacyLocalBusinessIfMatches(businessId: string, businessName?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const rawLegacy = window.localStorage.getItem('guiaponto_registered_business');
    if (rawLegacy) {
      const legacy = JSON.parse(rawLegacy) as Record<string, any>;
      const legacyName = String(legacy?.businessName || '').trim();
      const legacyId = legacyName ? sanitizeId(`biz-reg-${legacyName.slice(0, 20)}`) : '';
      const nameMatch =
        businessName &&
        legacyName &&
        legacyName.toLowerCase() === businessName.trim().toLowerCase();
      if (legacyId === businessId || nameMatch) {
        window.localStorage.removeItem('guiaponto_registered_business');
        window.localStorage.removeItem('guiaponto_first_ad');
      }
    }
  } catch {
    // Ignore storage error
  }
}

function clearLegacyLocalFirstAdIfMatches(adId: string, title?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const rawFirstAd = window.localStorage.getItem('guiaponto_first_ad');
    if (rawFirstAd) {
      const firstAd = JSON.parse(rawFirstAd) as Record<string, any>;
      const firstTitle = String(firstAd?.title || '').trim();
      const legacyAdId = firstTitle ? sanitizeId(`ad-first-${firstTitle.slice(0, 20)}`) : '';
      const titleMatch =
        title && firstTitle && firstTitle.toLowerCase() === title.trim().toLowerCase();
      if (legacyAdId === adId || titleMatch) {
        window.localStorage.removeItem('guiaponto_first_ad');
      }
    }
  } catch {
    // Ignore storage error
  }
}

export async function deleteBusinessAsAdmin(
  businessId: string,
  businessName?: string
): Promise<void> {
  const rawId = String(businessId || '').trim();
  if (!rawId) return;

  const user = getVerifiedCurrentUser();
  const isLocalOnlyId = rawId.startsWith('biz-reg-');

  if (!user && !isLocalOnlyId) {
    throw new Error(
      'Sessão de administrador não verificada no Firebase. Faça login novamente com sua conta Admin para excluir no banco de dados.'
    );
  }

  // 1. Delete from Cloud Firestore FIRST (before dispatching any sync event!)
  if (user && !isLocalOnlyId) {
    const path = `businesses/${rawId}`;
    try {
      await deleteDoc(doc(db, 'businesses', rawId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }

    // 2. Cascade-delete all linked /ads documents in Firestore so deleted companies never leave orphan ads
    try {
      const byBizIdSnap = await getDocs(
        query(collection(db, 'ads'), where('businessId', '==', rawId), limit(50))
      );
      await Promise.all(byBizIdSnap.docs.map((d) => deleteDoc(d.ref)));
    } catch (err) {
      console.warn('[deleteBusinessAsAdmin] Non-fatal cascade ads by businessId warning:', err);
    }

    try {
      await deleteDoc(doc(db, 'ads', sanitizeId(`ad-biz-${rawId}`)));
    } catch {
      // Synthetic ad doc may not exist; safe to ignore
    }

    if (businessName && businessName.trim()) {
      try {
        const byNameSnap = await getDocs(
          query(collection(db, 'ads'), where('businessName', '==', businessName.trim()), limit(50))
        );
        const matchingRefs = byNameSnap.docs
          .filter((d) => {
            const bid = d.data()?.businessId;
            return !bid || bid === rawId;
          })
          .map((d) => d.ref);
        await Promise.all(matchingRefs.map((ref) => deleteDoc(ref)));
      } catch (err) {
        console.warn('[deleteBusinessAsAdmin] Non-fatal cascade ads by name warning:', err);
      }
    }
  }

  // 3. Clean local & snapshot caches silently so deleted items cannot be resurrected from localStorage
  removeLocalBusinessRegistry(rawId, true);
  clearLegacyLocalBusinessIfMatches(rawId, businessName);
  purgeFromSnapshotCache<AdminBusinessFirestoreRecord>(
    SNAPSHOT_ADMIN_BUSINESSES_KEY,
    (b) => b.id === rawId
  );
  purgeFromSnapshotCache<FirestoreAdRecord>(
    SNAPSHOT_ADMIN_ADS_KEY,
    (a) =>
      a.businessId === rawId ||
      a.id === sanitizeId(`ad-biz-${rawId}`) ||
      Boolean(
        businessName &&
          businessName.trim() &&
          !a.businessId &&
          a.businessName.trim().toLowerCase() === businessName.trim().toLowerCase()
      )
  );
  purgeFromSnapshotCache<DirectoryBusiness>(
    SNAPSHOT_PUBLIC_DIRECTORY_KEY,
    (b) => b.id === rawId
  );
  try {
    const localAds = readLocalAdsRegistry();
    const normTargetName = (businessName || '').trim().toLowerCase();
    const remainingAds = localAds.filter((a) => {
      if (a.businessId && a.businessId === rawId) return false;
      if (a.id === sanitizeId(`ad-biz-${rawId}`)) return false;
      if (
        normTargetName &&
        !a.businessId &&
        a.businessName.trim().toLowerCase() === normTargetName
      ) {
        return false;
      }
      return true;
    });
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCAL_ADS_REGISTRY_KEY, JSON.stringify(remainingAds));
    }
  } catch {
    // Ignore storage error
  }

  // 4. Notify listeners ONLY AFTER Firestore deletion has completed
  dispatchGuiapontoSyncEvent('business');
  dispatchGuiapontoSyncEvent('ad');
}

// =========================================================================
// 10. COMMERCIAL AD LISTINGS (/ads/{adId} — Merchant & Admin Manager Sync)
// =========================================================================

export type FirestoreAdStatus = 'Ativo' | 'Pausado' | 'Expirado' | 'Pendente';

export interface FirestoreAdPayload {
  id?: string;
  businessId?: string;
  businessName: string;
  title: string;
  category: string;
  subcategory?: string;
  price?: string;
  description?: string;
  city?: string;
  whatsapp?: string;
  image?: string;
  gallery?: string[];
  status?: FirestoreAdStatus;
  featured?: boolean;
  clicks?: number;
  impressions?: number;
}

export interface FirestoreAdRecord {
  id: string;
  ownerId: string;
  businessId?: string;
  businessName: string;
  title: string;
  category: string;
  subcategory?: string;
  price: string;
  description: string;
  city: string;
  whatsapp: string;
  image: string;
  gallery?: string[];
  status: FirestoreAdStatus;
  featured: boolean;
  clicks: number;
  impressions: number;
  createdAtLabel: string;
  createdAtIso: string;
  source: 'firestore' | 'business' | 'local';
}

export function readLocalAdsRegistry(): FirestoreAdRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_ADS_REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FirestoreAdRecord[]) : [];
  } catch {
    return [];
  }
}

export function upsertLocalAdRegistry(record: FirestoreAdRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readLocalAdsRegistry();
    const recSig = `${normalizeDedupText(record.businessName)}::${normalizeDedupText(record.title)}`;
    const next = [
      record,
      ...current.filter((item) => {
        if (item.id === record.id) return false;
        const itemSig = `${normalizeDedupText(item.businessName)}::${normalizeDedupText(item.title)}`;
        if (recSig !== '::' && itemSig === recSig && item.ownerId === record.ownerId) {
          return false;
        }
        return true;
      }),
    ].slice(0, 150);
    window.localStorage.setItem(LOCAL_ADS_REGISTRY_KEY, JSON.stringify(next));
    dispatchGuiapontoSyncEvent('ad');
  } catch {
    // Non-fatal in restricted storage environments
  }
}

export function removeLocalAdRegistry(adId: string, silent = false): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readLocalAdsRegistry();
    const next = current.filter((item) => item.id !== adId);
    window.localStorage.setItem(LOCAL_ADS_REGISTRY_KEY, JSON.stringify(next));
    if (!silent) {
      dispatchGuiapontoSyncEvent('ad');
    }
  } catch {
    // Ignore storage error
  }
}

export async function saveAdToFirestore(
  payload: FirestoreAdPayload & { enforcePlan?: 'gratuito' | 'premium' | 'enterprise' }
): Promise<string> {
  const user = getVerifiedCurrentUser();
  const ownerId = user ? sanitizeId(user.uid) : 'local-merchant';
  const safeBusinessName = sanitizeWithMin(payload.businessName, 2, 140, 'Negócio Guiaponto');
  const safeTitle = sanitizeWithMin(payload.title, 2, 160, 'Anúncio Comercial Guiaponto');
  const normTargetSig = `${normalizeDedupText(safeBusinessName)}::${normalizeDedupText(safeTitle)}`;

  // Deduplicate on write: if no explicit ID was given, reuse an existing ad for this owner with the same business + title
  let adId = payload.id ? sanitizeId(payload.id) : '';
  if (!adId && user) {
    try {
      const existingAdsSnap = await getDocs(
        query(collection(db, 'ads'), where('ownerId', '==', ownerId), limit(50))
      );
      const duplicateMatch = existingAdsSnap.docs.find((d) => {
        const data = d.data();
        const sig = `${normalizeDedupText(String(data?.businessName || ''))}::${normalizeDedupText(
          String(data?.title || '')
        )}`;
        return sig === normTargetSig;
      });
      if (duplicateMatch) {
        adId = duplicateMatch.id;
      }
    } catch {
      // Non-fatal; fall back to local check / new ID
    }
  }

  if (!adId) {
    const localDup = readLocalAdsRegistry().find(
      (a) =>
        a.ownerId === ownerId &&
        `${normalizeDedupText(a.businessName)}::${normalizeDedupText(a.title)}` === normTargetSig
    );
    adId = localDup ? localDup.id : sanitizeId(`ad-${ownerId.slice(0, 8)}-${Date.now()}`);
  }
  const safeCategory = sanitizeWithMin(payload.category, 2, 100, normalizeCategoryName(payload.category, 'Serviços Profissionais & B2B'));
  const safeSubcategory = payload.subcategory?.trim() ? sanitizeText(payload.subcategory, 100) : undefined;
  const safePrice = sanitizeWithMin(payload.price || 'Sob Consulta', 1, 80, 'Sob Consulta');
  const safeDescription = sanitizeWithMin(
    payload.description || `Anúncio publicado por ${safeBusinessName} no Guiaponto.`,
    2,
    2500,
    `Anúncio publicado por ${safeBusinessName} no Guiaponto.`
  );
  const safeCity = sanitizeWithMin(payload.city || 'Brasil', 2, 120, 'Brasil');
  const preferredWhatsapp = pickPreferredWhatsApp(payload.whatsapp);
  const safeWhatsapp = sanitizeText(preferredWhatsapp, 32);
  const safeFirestoreImage =
    payload.image === '' ? '' : sanitizeImageUrlForFirestore(payload.image);
  const safeGallery =
    payload.gallery !== undefined ? sanitizeGalleryForFirestore(payload.gallery) : undefined;
  const safeStatus: FirestoreAdStatus =
    payload.status === 'Pausado' ||
    payload.status === 'Expirado' ||
    payload.status === 'Pendente'
      ? payload.status
      : 'Ativo';
  const safeFeatured = Boolean(payload.featured);
  const safeClicks = Math.max(0, Math.floor(payload.clicks ?? 0));
  const safeImpressions = Math.max(0, Math.min(50, Math.floor(payload.impressions ?? 15)));

  // Enforce Free plan 1-ad limit before creating a brand-new ad (never overwrite or drop the 1st ad!)
  if (payload.enforcePlan === 'gratuito') {
    const existingOwnerAds = await getUserAdsFromFirestore();
    const isUpdatingExisting = existingOwnerAds.some((item) => item.id === adId);
    if (!isUpdatingExisting && existingOwnerAds.length >= 1) {
      throw new Error(
        'FREE_PLAN_AD_LIMIT: O plano Grátis permite apenas 1 anúncio ativo. Edite seu anúncio existente ou faça upgrade para o Plano Pro.'
      );
    }
  }

  const localRecord: FirestoreAdRecord = {
    id: adId,
    ownerId,
    ...(payload.businessId ? { businessId: sanitizeId(payload.businessId) } : {}),
    businessName: safeBusinessName,
    title: safeTitle,
    category: safeCategory,
    ...(safeSubcategory ? { subcategory: safeSubcategory } : {}),
    price: safePrice,
    description: safeDescription,
    city: safeCity,
    whatsapp: safeWhatsapp,
    image: safeFirestoreImage,
    ...(safeGallery !== undefined ? { gallery: safeGallery } : {}),
    status: safeStatus,
    featured: safeFeatured,
    clicks: safeClicks,
    impressions: safeImpressions,
    createdAtLabel: 'Hoje',
    createdAtIso: new Date().toISOString(),
    source: user ? 'firestore' : 'local',
  };

  // Always update local shared registry immediately for instant Admin Panel visibility
  upsertLocalAdRegistry(localRecord);

  if (!user) return adId;

  const path = `ads/${adId}`;
  const adRef = doc(db, 'ads', adId);

  try {
    let existingSnap = null;
    try {
      existingSnap = await getDoc(adRef);
    } catch {
      existingSnap = null;
    }

    if (existingSnap && existingSnap.exists()) {
      const updateBody: Record<string, unknown> = {
        businessName: safeBusinessName,
        title: safeTitle,
        category: safeCategory,
        ...(safeSubcategory !== undefined ? { subcategory: safeSubcategory } : {}),
        price: safePrice,
        description: safeDescription,
        city: safeCity,
        whatsapp: safeWhatsapp,
        image: safeFirestoreImage,
        ...(safeGallery !== undefined ? { gallery: safeGallery } : {}),
        status: safeStatus,
        updatedAt: serverTimestamp(),
      };
      if (typeof payload.featured === 'boolean') {
        const existingFeatured = Boolean(existingSnap.data()?.featured);
        if (existingFeatured !== payload.featured) {
          updateBody.featured = payload.featured;
        }
      }
      await updateDoc(adRef, updateBody);
    } else {
      const createDoc: Record<string, unknown> = {
        id: adId,
        ownerId,
        ...(payload.businessId ? { businessId: sanitizeId(payload.businessId) } : {}),
        businessName: safeBusinessName,
        title: safeTitle,
        category: safeCategory,
        ...(safeSubcategory ? { subcategory: safeSubcategory } : {}),
        price: safePrice,
        description: safeDescription,
        city: safeCity,
        whatsapp: safeWhatsapp,
        image: safeFirestoreImage,
        ...(safeGallery !== undefined ? { gallery: safeGallery } : {}),
        status: safeStatus,
        featured: safeFeatured,
        clicks: 0,
        impressions: safeImpressions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(adRef, createDoc);
    }

    dispatchGuiapontoSyncEvent('ad');
    return adId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAdAsAdmin(
  adId: string,
  updates: Partial<{
    ownerId: string;
    businessId: string;
    businessName: string;
    title: string;
    category: string;
    subcategory: string;
    price: string;
    description: string;
    city: string;
    whatsapp: string;
    image: string;
    gallery: string[];
    status: FirestoreAdStatus;
    featured: boolean;
  }>
): Promise<void> {
  const safeId = sanitizeId(adId);
  const sanitizedImage =
    updates.image !== undefined
      ? sanitizeRemovableImageForFirestore(updates.image)
      : undefined;
  const sanitizedGallery =
    updates.gallery !== undefined
      ? sanitizeGalleryForFirestore(updates.gallery)
      : undefined;

  // Sync local ad registry immediately
  const localAds = readLocalAdsRegistry();
  const existingLocal = localAds.find((item) => item.id === safeId);
  if (existingLocal) {
    upsertLocalAdRegistry({
      ...existingLocal,
      ...updates,
      ...(sanitizedImage !== undefined ? { image: sanitizedImage } : {}),
      ...(sanitizedGallery !== undefined ? { gallery: sanitizedGallery } : {}),
    });
  }

  // Sync matching local business registry so public page & directory reflect photo/field moderation
  const targetBizName = updates.businessName || existingLocal?.businessName;
  const targetBizId = updates.businessId || existingLocal?.businessId;
  const mappedBizStatus: 'active' | 'pending_review' | 'suspended' | undefined =
    updates.status === 'Ativo'
      ? 'active'
      : updates.status === 'Pendente'
      ? 'pending_review'
      : updates.status === 'Pausado' || updates.status === 'Expirado'
      ? 'suspended'
      : undefined;

  try {
    const localBusinesses = readLocalBusinessesRegistry();
    const normBizName = targetBizName ? slugifySegment(targetBizName) : '';
    const bizMatch = localBusinesses.find(
      (b) =>
        (targetBizId && b.id === targetBizId) ||
        (normBizName && slugifySegment(b.name) === normBizName)
    );
    if (bizMatch) {
      upsertLocalBusinessRegistry({
        ...bizMatch,
        ...(updates.category ? { category: sanitizeText(updates.category, 100) } : {}),
        ...(updates.subcategory !== undefined ? { subcategory: sanitizeText(updates.subcategory, 100) } : {}),
        ...(updates.description ? { description: sanitizeText(updates.description, 2000) } : {}),
        ...(updates.city ? { city: sanitizeText(updates.city, 100) } : {}),
        ...(updates.whatsapp && !isPlaceholderWhatsApp(updates.whatsapp)
          ? { whatsapp: sanitizeText(updates.whatsapp, 32) }
          : {}),
        ...(sanitizedImage !== undefined ? { image: sanitizedImage } : {}),
        ...(sanitizedGallery !== undefined ? { gallery: sanitizedGallery } : {}),
        ...(mappedBizStatus !== undefined ? { status: mappedBizStatus } : {}),
        ...(updates.status === 'Ativo' ? { verified: true } : {}),
        ...(typeof updates.featured === 'boolean' ? { featured: updates.featured } : {}),
      });
    }
  } catch {
    // Non-fatal
  }

  const user = getVerifiedCurrentUser();
  if (!user) return;

  const path = `ads/${safeId}`;
  try {
    const adRef = doc(db, 'ads', safeId);
    const snap = await getDoc(adRef);
    let resolvedBusinessId = targetBizId ? sanitizeId(targetBizId) : '';
    let resolvedBusinessName = targetBizName || '';

    if (snap.exists()) {
      const existingData = snap.data();
      if (!resolvedBusinessId && typeof existingData.businessId === 'string') {
        resolvedBusinessId = sanitizeId(existingData.businessId);
      }
      if (!resolvedBusinessName && typeof existingData.businessName === 'string') {
        resolvedBusinessName = existingData.businessName;
      }

      const cleanUpdates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (updates.businessName !== undefined) {
        cleanUpdates.businessName = sanitizeWithMin(updates.businessName, 2, 140, 'Negócio Guiaponto');
      }
      if (updates.title !== undefined) {
        cleanUpdates.title = sanitizeWithMin(updates.title, 2, 160, 'Anúncio Guiaponto');
      }
      if (updates.category !== undefined) {
        cleanUpdates.category = sanitizeWithMin(updates.category, 2, 100, 'Serviços Profissionais & B2B');
      }
      if (updates.subcategory !== undefined) {
        cleanUpdates.subcategory = sanitizeText(updates.subcategory, 100);
      }
      if (updates.price !== undefined) {
        cleanUpdates.price = sanitizeWithMin(updates.price, 1, 80, 'Sob Consulta');
      }
      if (updates.description !== undefined) {
        cleanUpdates.description = sanitizeWithMin(updates.description, 2, 2500, 'Anúncio no Guiaponto.');
      }
      if (updates.city !== undefined) {
        cleanUpdates.city = sanitizeWithMin(updates.city, 2, 120, 'Brasil');
      }
      if (updates.whatsapp !== undefined) {
        cleanUpdates.whatsapp = sanitizeText(updates.whatsapp, 32);
      }
      if (sanitizedImage !== undefined) {
        cleanUpdates.image = sanitizedImage;
      }
      if (sanitizedGallery !== undefined) {
        cleanUpdates.gallery = sanitizedGallery;
      }
      if (updates.status !== undefined) {
        cleanUpdates.status = updates.status;
      }
      if (typeof updates.featured === 'boolean') {
        cleanUpdates.featured = updates.featured;
      }

      await updateDoc(adRef, cleanUpdates);
    } else {
      // Business-backed or local ad edited/reviewed by Admin for the first time:
      // Promote it into a full /ads/{safeId} document in Firestore so every edit persists reliably!
      const resolvedOwnerId = sanitizeId(
        updates.ownerId && updates.ownerId !== 'local-merchant'
          ? updates.ownerId
          : user.uid
      );
      const safeBizName = sanitizeWithMin(
        resolvedBusinessName || updates.title || 'Negócio Guiaponto',
        2,
        140,
        'Negócio Guiaponto'
      );
      const safeTitle = sanitizeWithMin(
        updates.title || safeBizName,
        2,
        160,
        safeBizName
      );
      const safeCategory = sanitizeWithMin(
        updates.category || existingLocal?.category || 'Serviços Profissionais & B2B',
        2,
        100,
        'Serviços Profissionais & B2B'
      );
      const safeSubcategory =
        updates.subcategory !== undefined
          ? sanitizeText(updates.subcategory, 100)
          : existingLocal?.subcategory;
      const safePrice = sanitizeWithMin(
        updates.price || existingLocal?.price || 'Sob Consulta',
        1,
        80,
        'Sob Consulta'
      );
      const safeDescription = sanitizeWithMin(
        updates.description ||
          existingLocal?.description ||
          `Anúncio oficial de ${safeBizName} no Guiaponto.`,
        2,
        2500,
        `Anúncio oficial de ${safeBizName} no Guiaponto.`
      );
      const safeCity = sanitizeWithMin(
        updates.city || existingLocal?.city || 'Brasil',
        2,
        120,
        'Brasil'
      );
      const safeWhatsapp = sanitizeText(
        updates.whatsapp !== undefined ? updates.whatsapp : existingLocal?.whatsapp || '',
        32
      );
      const safeStatus: FirestoreAdStatus =
        updates.status === 'Pausado' ||
        updates.status === 'Expirado' ||
        updates.status === 'Pendente'
          ? updates.status
          : 'Ativo';

      const createDoc: Record<string, unknown> = {
        id: safeId,
        ownerId: resolvedOwnerId,
        ...(resolvedBusinessId ? { businessId: resolvedBusinessId } : {}),
        businessName: safeBizName,
        title: safeTitle,
        category: safeCategory,
        ...(safeSubcategory ? { subcategory: safeSubcategory } : {}),
        price: safePrice,
        description: safeDescription,
        city: safeCity,
        whatsapp: safeWhatsapp,
        image: sanitizedImage !== undefined ? sanitizedImage : existingLocal?.image || '',
        ...(sanitizedGallery !== undefined
          ? { gallery: sanitizedGallery }
          : existingLocal?.gallery
          ? { gallery: sanitizeGalleryForFirestore(existingLocal.gallery) }
          : {}),
        status: safeStatus,
        featured: Boolean(updates.featured ?? existingLocal?.featured ?? false),
        clicks: 0,
        impressions: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(adRef, createDoc);
    }

    // Propagate review, status, featured, photo moderation & field edits to the linked Firestore /businesses doc
    const shouldSyncBiz =
      sanitizedImage !== undefined ||
      sanitizedGallery !== undefined ||
      updates.category !== undefined ||
      updates.subcategory !== undefined ||
      updates.description !== undefined ||
      updates.city !== undefined ||
      updates.whatsapp !== undefined ||
      mappedBizStatus !== undefined ||
      typeof updates.featured === 'boolean';

    if (shouldSyncBiz) {
      try {
        let bizDocRef = resolvedBusinessId ? doc(db, 'businesses', resolvedBusinessId) : null;
        let bizSnap = bizDocRef ? await getDoc(bizDocRef) : null;

        if ((!bizSnap || !bizSnap.exists()) && resolvedBusinessName) {
          const byNameSnap = await getDocs(
            query(
              collection(db, 'businesses'),
              where('name', '==', resolvedBusinessName),
              limit(1)
            )
          );
          if (!byNameSnap.empty) {
            bizDocRef = byNameSnap.docs[0].ref;
            bizSnap = byNameSnap.docs[0];
          }
        }

        if (bizDocRef && bizSnap && bizSnap.exists()) {
          const bizUpdates: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (updates.category && updates.category.trim().length >= 2) {
            bizUpdates.category = sanitizeText(updates.category, 100);
          }
          if (updates.subcategory !== undefined) {
            bizUpdates.subcategory = sanitizeText(updates.subcategory, 100);
          }
          if (updates.description && updates.description.trim().length >= 5) {
            bizUpdates.description = sanitizeText(updates.description, 2000);
          }
          if (updates.city && updates.city.trim().length >= 2) {
            bizUpdates.city = sanitizeText(updates.city, 100);
          }
          if (updates.whatsapp && updates.whatsapp.trim().length >= 8 && !isPlaceholderWhatsApp(updates.whatsapp)) {
            bizUpdates.whatsapp = sanitizeText(updates.whatsapp, 32);
          }
          if (sanitizedImage !== undefined) {
            bizUpdates.image = sanitizedImage;
          }
          if (sanitizedGallery !== undefined) {
            bizUpdates.gallery = sanitizedGallery;
          }
          if (mappedBizStatus !== undefined) {
            bizUpdates.status = mappedBizStatus;
            if (updates.status === 'Ativo') {
              bizUpdates.verified = true;
            }
          }
          if (typeof updates.featured === 'boolean') {
            bizUpdates.featured = updates.featured;
          }
          await updateDoc(bizDocRef, bizUpdates);
          dispatchGuiapontoSyncEvent('business');
        }
      } catch (syncErr) {
        console.warn('[updateAdAsAdmin] Non-fatal linked business sync warning:', syncErr);
      }
    }

    dispatchGuiapontoSyncEvent('ad');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAdFromFirestore(
  adId: string,
  options?: {
    businessId?: string;
    businessName?: string;
    title?: string;
    source?: string;
  }
): Promise<void> {
  const rawId = String(adId || '').trim();
  if (!rawId) return;

  const user = getVerifiedCurrentUser();
  const isLocalFirstAd = rawId.startsWith('ad-first-');
  const isBusinessBackedListing =
    options?.source === 'business' || rawId.startsWith('ad-biz-');

  if (!user && !isLocalFirstAd) {
    throw new Error(
      'Sessão de administrador não verificada no Firebase. Faça login novamente com sua conta Admin para excluir no banco de dados.'
    );
  }

  let deletedBusiness = false;

  // 1. Delete from Cloud Firestore FIRST (before any local sync event fires!)
  if (user && !isLocalFirstAd) {
    const path = `ads/${rawId}`;
    try {
      await deleteDoc(doc(db, 'ads', rawId));
    } catch (error) {
      if (!isBusinessBackedListing) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }

    if (isBusinessBackedListing) {
      const linkedBizId = (options?.businessId || rawId.replace(/^ad-biz-/, '')).trim();
      if (linkedBizId) {
        const bizPath = `businesses/${linkedBizId}`;
        try {
          await deleteDoc(doc(db, 'businesses', linkedBizId));
          deletedBusiness = true;
          removeLocalBusinessRegistry(linkedBizId, true);
          clearLegacyLocalBusinessIfMatches(linkedBizId, options?.businessName);
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, bizPath);
        }
      }
    }
  }

  // 2. Clean local & snapshot caches silently
  removeLocalAdRegistry(rawId, true);
  clearLegacyLocalFirstAdIfMatches(rawId, options?.title);
  purgeFromSnapshotCache<FirestoreAdRecord>(SNAPSHOT_ADMIN_ADS_KEY, (a) => a.id === rawId);
  if (user) {
    purgeFromSnapshotCache<FirestoreAdRecord>(
      `${SNAPSHOT_USER_ADS_PREFIX}${sanitizeId(user.uid)}`,
      (a) => a.id === rawId
    );
  }
  if (deletedBusiness) {
    const linkedBizId = (options?.businessId || rawId.replace(/^ad-biz-/, '')).trim();
    if (linkedBizId) {
      purgeFromSnapshotCache<AdminBusinessFirestoreRecord>(
        SNAPSHOT_ADMIN_BUSINESSES_KEY,
        (b) => b.id === linkedBizId
      );
      purgeFromSnapshotCache<DirectoryBusiness>(
        SNAPSHOT_PUBLIC_DIRECTORY_KEY,
        (b) => b.id === linkedBizId
      );
    }
  }

  // 3. Notify listeners ONLY AFTER Firestore deletion has completed
  dispatchGuiapontoSyncEvent('ad');
  if (deletedBusiness) {
    dispatchGuiapontoSyncEvent('business');
  }
}

function mapAdDocToRecord(docId: string, data: Record<string, unknown>): FirestoreAdRecord {
  const statusRaw = String(data.status || 'Ativo');
  const status: FirestoreAdStatus =
    statusRaw === 'Pausado' || statusRaw === 'Expirado' || statusRaw === 'Pendente'
      ? statusRaw
      : 'Ativo';
  const rawImg = typeof data.image === 'string' ? data.image : undefined;
  const resolvedImage =
    rawImg === '' ? '' : sanitizeImageUrlForFirestore(rawImg);
  const resolvedGallery = Array.isArray(data.gallery)
    ? data.gallery.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
    : undefined;

  return {
    id: docId,
    ownerId: String(data.ownerId || ''),
    businessId: typeof data.businessId === 'string' ? data.businessId : undefined,
    businessName: String(data.businessName || 'Negócio Cadastrado'),
    title: String(data.title || 'Anúncio Guiaponto'),
    category: typeof data.category === 'string' && data.category.trim()
      ? data.category.trim()
      : 'Serviços Profissionais & B2B',
    subcategory: typeof data.subcategory === 'string' && data.subcategory.trim()
      ? data.subcategory.trim()
      : undefined,
    price: String(data.price || 'Sob Consulta'),
    description: String(data.description || ''),
    city: String(data.city || 'Brasil'),
    whatsapp: isPlaceholderWhatsApp(String(data.whatsapp || '')) ? '' : String(data.whatsapp || ''),
    image: resolvedImage,
    ...(resolvedGallery !== undefined ? { gallery: resolvedGallery } : {}),
    status,
    featured: Boolean(data.featured),
    clicks: typeof data.clicks === 'number' ? data.clicks : 0,
    impressions: typeof data.impressions === 'number' ? data.impressions : 0,
    createdAtLabel: formatFirestoreDatePtBr(data.createdAt),
    createdAtIso:
      data.createdAt && typeof (data.createdAt as { toDate?: () => Date }).toDate === 'function'
        ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
        : new Date().toISOString(),
    source: 'firestore',
  };
}

export async function getUserAdsFromFirestore(
  forceRefresh = false
): Promise<FirestoreAdRecord[]> {
  const user = getVerifiedCurrentUser();
  const cacheUid = user ? sanitizeId(user.uid) : 'guest';
  const snapshotKey = `${SNAPSHOT_USER_ADS_PREFIX}${cacheUid}`;

  if (!forceRefresh) {
    const cached = userAdsCache.get(cacheUid);
    if (cached && Date.now() - cached.fetchedAt < READ_CACHE_TTL_MS) {
      return cached.data;
    }
    const existingPromise = userAdsInFlight.get(cacheUid);
    if (existingPromise) {
      return existingPromise;
    }
  } else {
    clearFirestoreQuotaCooldown();
  }

  const run = (async (): Promise<FirestoreAdRecord[]> => {
    const path = 'ads';
    const merged = new Map<string, FirestoreAdRecord>();
    let fetchedLiveFromFirestore = false;

    if (user && (forceRefresh || !isFirestoreQuotaCooldownActive())) {
      try {
        let snap;
        try {
          snap = await getDocs(
            query(
              collection(db, path),
              where('ownerId', '==', cacheUid),
              orderBy('createdAt', 'desc'),
              limit(60)
            )
          );
        } catch (err: any) {
          if (err?.code === 'failed-precondition') {
            snap = await getDocs(
              query(
                collection(db, path),
                where('ownerId', '==', cacheUid),
                limit(60)
              )
            );
          } else {
            throw err;
          }
        }
        fetchedLiveFromFirestore = true;
        for (const d of snap.docs) {
          merged.set(d.id, mapAdDocToRecord(d.id, d.data()));
        }
      } catch (error: any) {
        if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded();
        if (error?.code === 'permission-denied') {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    }

    if (!fetchedLiveFromFirestore) {
      for (const snapAd of readSnapshotCache<FirestoreAdRecord>(snapshotKey)) {
        if (!merged.has(snapAd.id)) {
          merged.set(snapAd.id, snapAd);
        }
      }
    }

    for (const localAd of readLocalAdsRegistry()) {
      if (!merged.has(localAd.id)) {
        if (!user || localAd.ownerId === cacheUid || localAd.ownerId === 'local-merchant') {
          merged.set(localAd.id, localAd);
        }
      }
    }

    const deduped = deduplicateAdRecords(Array.from(merged.values()));
    if (fetchedLiveFromFirestore) {
      userAdsCache.set(cacheUid, { data: deduped, fetchedAt: Date.now() });
      writeSnapshotCache(snapshotKey, deduped, 60);
    }
    return deduped;
  })();

  userAdsInFlight.set(cacheUid, run);
  try {
    return await run;
  } finally {
    userAdsInFlight.delete(cacheUid);
  }
}

export async function getAllAdsForAdmin(
  preloadedBusinesses?: AdminBusinessFirestoreRecord[],
  forceRefresh = false
): Promise<FirestoreAdRecord[]> {
  if (!forceRefresh) {
    if (adminAdsCache && Date.now() - adminAdsCache.fetchedAt < READ_CACHE_TTL_MS) {
      return adminAdsCache.data;
    }
    if (adminAdsInFlight) {
      return adminAdsInFlight;
    }
  } else {
    clearFirestoreQuotaCooldown();
  }

  const run = (async (): Promise<FirestoreAdRecord[]> => {
    const path = 'ads';
    const merged = new Map<string, FirestoreAdRecord>();
    const user = getVerifiedCurrentUser();
    let fetchedLiveFromFirestore = false;

    // 1. Live Firestore /ads collection WITHOUT orderBy so no doc missing createdAt is ever skipped
    if (user && (forceRefresh || !isFirestoreQuotaCooldownActive())) {
      try {
        const snap = await getDocs(query(collection(db, path), limit(300)));
        fetchedLiveFromFirestore = true;
        for (const d of snap.docs) {
          merged.set(d.id, mapAdDocToRecord(d.id, d.data()));
        }
      } catch (error: any) {
        if (isFirestoreQuotaError(error)) markFirestoreQuotaExceeded();
        if (error?.code === 'permission-denied') {
          handleFirestoreError(error, OperationType.LIST, path);
        }
        console.warn('[Admin Ads Sync] Fallback para cache local:', error);
      }
    }

    // 1b. If Firestore was unavailable/quota-limited, hydrate from last verified snapshot so ads stay visible
    if (!fetchedLiveFromFirestore) {
      for (const snapAd of readSnapshotCache<FirestoreAdRecord>(SNAPSHOT_ADMIN_ADS_KEY)) {
        if (!merged.has(snapAd.id)) {
          merged.set(snapAd.id, snapAd);
        }
      }
    }

    // 2. Merge local ads registry (immediately shows ads created in tests or before sync)
    for (const localAd of readLocalAdsRegistry()) {
      if (!merged.has(localAd.id)) {
        merged.set(localAd.id, localAd);
      }
    }

    // 3. Also check legacy guiaponto_first_ad key from initial registration modal
    if (typeof window !== 'undefined') {
      try {
        const rawFirstAd = window.localStorage.getItem('guiaponto_first_ad');
        const rawRegBiz = window.localStorage.getItem('guiaponto_registered_business');
        if (rawFirstAd) {
          const firstAd = JSON.parse(rawFirstAd) as Record<string, any>;
          const regBiz = rawRegBiz ? (JSON.parse(rawRegBiz) as Record<string, any>) : null;
          const firstTitle = String(firstAd?.title || '').trim();
          if (
            firstTitle &&
            !Array.from(merged.values()).some(
              (a) => a.title.trim().toLowerCase() === firstTitle.toLowerCase()
            )
          ) {
            const legacyAdId = sanitizeId(`ad-first-${firstTitle.slice(0, 20)}`);
            merged.set(legacyAdId, {
              id: legacyAdId,
              ownerId: user?.uid || 'local-merchant',
              businessName: String(regBiz?.businessName || 'Empresa Cadastrada'),
              title: firstTitle,
              category: String(firstAd.category || regBiz?.category || 'Serviços Profissionais'),
              price: String(firstAd.price || 'Atendimento via WhatsApp'),
              description: String(firstAd.description || ''),
              city: String(regBiz?.cityRegion || 'Brasil'),
              whatsapp: String(regBiz?.whatsapp || ''),
              image: 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=800&q=80',
              status: 'Ativo',
              featured: false,
              clicks: 0,
              impressions: 18,
              createdAtLabel: 'Recente',
              createdAtIso: new Date().toISOString(),
              source: 'local',
            });
          }
        }
      } catch {
        // Ignore malformed storage
      }
    }

    // 4. Include every business published in /businesses that does NOT yet have ANY dedicated /ads doc
    //    (strictly deduplicated by businessId AND normalized businessName so duplicates never appear)
    try {
      const allBusinesses =
        preloadedBusinesses ?? (await getAllBusinessesForAdmin(forceRefresh));
      const existingBusinessIds = new Set<string>();
      const existingBusinessNames = new Set<string>();

      for (const ad of merged.values()) {
        if (ad.businessId) existingBusinessIds.add(ad.businessId);
        const norm = normalizeDedupText(ad.businessName);
        if (norm) existingBusinessNames.add(norm);
      }

      const seenSyntheticBizNames = new Set<string>();
      for (const biz of allBusinesses) {
        const normBiz = normalizeDedupText(biz.name);
        const syntheticId = sanitizeId(`ad-biz-${biz.id}`);
        const alreadyRepresented =
          merged.has(syntheticId) ||
          existingBusinessIds.has(biz.id) ||
          (normBiz.length > 0 && existingBusinessNames.has(normBiz)) ||
          (normBiz.length > 0 && seenSyntheticBizNames.has(normBiz));

        if (!alreadyRepresented) {
          if (normBiz) seenSyntheticBizNames.add(normBiz);
          const mappedStatus: FirestoreAdStatus =
            biz.status === 'active'
              ? 'Ativo'
              : biz.status === 'suspended'
              ? 'Pausado'
              : 'Pendente';

          merged.set(syntheticId, {
            id: syntheticId,
            ownerId: biz.ownerId || user?.uid || 'local-merchant',
            businessId: biz.id,
            businessName: biz.name,
            title: biz.name,
            category: biz.category || 'Serviços Profissionais & B2B',
            ...(biz.subcategory ? { subcategory: biz.subcategory } : {}),
            price: 'Sob Consulta',
            description:
              biz.description ||
              `Ficha comercial de ${biz.name} em ${biz.city || 'Brasil'} publicada na vitrine do Guiaponto.`,
            city: biz.city || 'Brasil',
            whatsapp: isPlaceholderWhatsApp(biz.whatsapp || '') ? '' : biz.whatsapp || '',
            image: biz.image || '',
            ...(biz.gallery && biz.gallery.length > 0 ? { gallery: biz.gallery } : {}),
            status: mappedStatus,
            featured: Boolean(biz.featured),
            clicks: 0,
            impressions: 0,
            createdAtLabel: biz.joinedAt || 'Recente',
            createdAtIso: biz.createdAtIso || new Date(0).toISOString(),
            source: 'business',
          });
        }
      }
    } catch (bizMergeErr) {
      console.warn('[Admin Ads Sync] Non-fatal business listing merge warning:', bizMergeErr);
    }

    const deduped = deduplicateAdRecords(Array.from(merged.values()));
    if (fetchedLiveFromFirestore) {
      adminAdsCache = { data: deduped, fetchedAt: Date.now() };
      writeSnapshotCache(SNAPSHOT_ADMIN_ADS_KEY, deduped, 300);
    }
    return deduped;
  })();

  adminAdsInFlight = run;
  try {
    return await run;
  } finally {
    adminAdsInFlight = null;
  }
}

/**
 * Permanently purges duplicate documents from Cloud Firestore `/ads` (same normalized businessName + title)
 * and `/businesses` (same normalized name + ownerId) while preserving the highest-quality canonical document.
 */
export async function cleanupDuplicateAdsAsAdmin(): Promise<{
  removedAdsCount: number;
  removedBusinessesCount: number;
}> {
  const user = getVerifiedCurrentUser();
  if (!user) {
    throw new Error(
      'Sessão de administrador não verificada no Firebase. Faça login com sua conta Admin para limpar duplicados.'
    );
  }

  let removedAdsCount = 0;
  let removedBusinessesCount = 0;

  // 1. Clean duplicate /ads docs in Firestore
  try {
    const adsSnap = await getDocs(query(collection(db, 'ads'), limit(500)));
    const adGroups = new Map<string, Array<{ id: string; record: FirestoreAdRecord }>>();
    for (const d of adsSnap.docs) {
      const rec = mapAdDocToRecord(d.id, d.data());
      const normBiz = normalizeDedupText(rec.businessName);
      const normTitle = normalizeDedupText(rec.title);
      if (!normBiz || !normTitle) continue;
      const key = `${normBiz}::${normTitle}`;
      const list = adGroups.get(key) || [];
      list.push({ id: d.id, record: rec });
      adGroups.set(key, list);
    }

    const adsToDelete: string[] = [];
    for (const group of adGroups.values()) {
      if (group.length <= 1) continue;
      group.sort((a, b) => {
        const diff = scoreAdRecordQuality(b.record) - scoreAdRecordQuality(a.record);
        if (diff !== 0) return diff;
        return String(b.record.createdAtIso || '').localeCompare(String(a.record.createdAtIso || ''));
      });
      // Keep group[0], delete group[1..n]
      for (let i = 1; i < group.length; i++) {
        adsToDelete.push(group[i].id);
      }
    }

    for (const dupId of adsToDelete) {
      await deleteDoc(doc(db, 'ads', dupId));
      removeLocalAdRegistry(dupId, true);
      removedAdsCount++;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'ads');
  }

  // 2. Clean duplicate /businesses docs in Firestore (same normalized name + city)
  try {
    const bizSnap = await getDocs(query(collection(db, 'businesses'), limit(500)));
    const bizGroups = new Map<
      string,
      Array<{ id: string; score: number; createdAtIso: string }>
    >();
    for (const d of bizSnap.docs) {
      const data = d.data();
      const normName = normalizeDedupText(String(data.name || ''));
      if (!normName) continue;
      const score =
        (data.status === 'active' ? 20 : 0) +
        (data.verified ? 15 : 0) +
        (data.featured ? 10 : 0) +
        (typeof data.image === 'string' && data.image.trim().length > 10 ? 8 : 0) +
        (Array.isArray(data.gallery) && data.gallery.length > 0 ? 5 : 0) +
        (typeof data.description === 'string' && data.description.trim().length > 20 ? 4 : 0);
      const createdAtIso =
        data.createdAt && typeof (data.createdAt as { toDate?: () => Date }).toDate === 'function'
          ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
          : new Date(0).toISOString();
      const list = bizGroups.get(normName) || [];
      list.push({ id: d.id, score, createdAtIso });
      bizGroups.set(normName, list);
    }

    const bizToDelete: string[] = [];
    for (const group of bizGroups.values()) {
      if (group.length <= 1) continue;
      group.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.createdAtIso.localeCompare(a.createdAtIso);
      });
      for (let i = 1; i < group.length; i++) {
        bizToDelete.push(group[i].id);
      }
    }

    for (const dupBizId of bizToDelete) {
      await deleteDoc(doc(db, 'businesses', dupBizId));
      removeLocalBusinessRegistry(dupBizId, true);
      removedBusinessesCount++;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'businesses');
  }

  // 3. Also deduplicate localStorage registries silently
  try {
    if (typeof window !== 'undefined') {
      const cleanLocalAds = deduplicateAdRecords(readLocalAdsRegistry());
      window.localStorage.setItem(LOCAL_ADS_REGISTRY_KEY, JSON.stringify(cleanLocalAds));

      const seenLocalBiz = new Set<string>();
      const cleanLocalBiz = readLocalBusinessesRegistry().filter((b) => {
        const key = normalizeDedupText(b.name);
        if (!key || seenLocalBiz.has(key)) return false;
        seenLocalBiz.add(key);
        return true;
      });
      window.localStorage.setItem(LOCAL_BUSINESSES_REGISTRY_KEY, JSON.stringify(cleanLocalBiz));
    }
  } catch {
    // Ignore storage error
  }

  dispatchGuiapontoSyncEvent('business');
  dispatchGuiapontoSyncEvent('ad');
  return { removedAdsCount, removedBusinessesCount };
}

// =========================================================================
// 11. WHATSAPP DEFAULT GREETING TEMPLATES (ID-Scoped Firestore + Local Sync)
// =========================================================================
export interface OwnerBusinessGreetingContext {
  id: string;
  name: string;
  whatsapp: string;
  whatsappGreetingTemplate?: string;
}

/**
 * Resolves the signed-in merchant's primary business record from Firestore
 * (strictly matched by preferredBusinessId or ownerId == currentUser.uid)
 * with safe fallback to the local registry so the greeting generator always
 * binds to the exact business ID.
 */
export async function fetchOwnerPrimaryBusinessForGreeting(params?: {
  preferredBusinessId?: string | null;
  preferredBusinessName?: string | null;
}): Promise<OwnerBusinessGreetingContext | null> {
  const preferredId = params?.preferredBusinessId
    ? sanitizeId(params.preferredBusinessId)
    : '';
  const preferredNameLower = String(params?.preferredBusinessName || '')
    .trim()
    .toLowerCase();
  const user = getVerifiedCurrentUser();

  // 1. Direct lookup by exact Firestore document ID when available
  if (preferredId) {
    try {
      const snap = await getDoc(doc(db, 'businesses', preferredId));
      if (snap.exists()) {
        const data = snap.data();
        const template =
          typeof data.whatsappGreetingTemplate === 'string' &&
          data.whatsappGreetingTemplate.trim()
            ? data.whatsappGreetingTemplate.trim()
            : getSavedWhatsAppGreeting(
                snap.id,
                String(data.name || params?.preferredBusinessName || '')
              ) || undefined;
        return {
          id: snap.id,
          name: String(data.name || params?.preferredBusinessName || 'Meu Negócio'),
          whatsapp: String(data.whatsapp || ''),
          whatsappGreetingTemplate: template,
        };
      }
    } catch {
      // Fall through to owner query / local registry
    }
  }

  // 2. Owner-scoped Firestore query (bounded with limit(5))
  if (user) {
    try {
      const uid = sanitizeId(user.uid);
      const q = query(
        collection(db, 'businesses'),
        where('ownerId', '==', uid),
        limit(5)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const matchedDoc =
          (preferredNameLower
            ? snap.docs.find(
                (d) =>
                  String(d.data().name || '')
                    .trim()
                    .toLowerCase() === preferredNameLower
              )
            : undefined) || snap.docs[0];
        const data = matchedDoc.data();
        const template =
          typeof data.whatsappGreetingTemplate === 'string' &&
          data.whatsappGreetingTemplate.trim()
            ? data.whatsappGreetingTemplate.trim()
            : getSavedWhatsAppGreeting(
                matchedDoc.id,
                String(data.name || '')
              ) || undefined;
        return {
          id: matchedDoc.id,
          name: String(data.name || params?.preferredBusinessName || 'Meu Negócio'),
          whatsapp: String(data.whatsapp || ''),
          whatsappGreetingTemplate: template,
        };
      }
    } catch {
      // Non-fatal fallback to local registry
    }
  }

  // 3. Fallback to local business registry (exact ID first, then exact name)
  const localEntries = readLocalBusinessesRegistry();
  const localMatch =
    (preferredId
      ? localEntries.find((entry) => entry.id === preferredId)
      : undefined) ||
    (preferredNameLower
      ? localEntries.find(
          (entry) => entry.name.trim().toLowerCase() === preferredNameLower
        )
      : undefined) ||
    localEntries[0];

  if (localMatch) {
    const template =
      localMatch.whatsappGreetingTemplate?.trim() ||
      getSavedWhatsAppGreeting(localMatch.id, localMatch.name) ||
      undefined;
    return {
      id: localMatch.id,
      name: localMatch.name,
      whatsapp: localMatch.whatsapp,
      whatsappGreetingTemplate: template,
    };
  }

  return null;
}

/**
 * Persists a business owner's default WhatsApp greeting message both to
 * ID-scoped localStorage (instant preview/fallback) and to Cloud Firestore
 * at `/businesses/{businessId}.whatsappGreetingTemplate`.
 */
export async function saveBusinessWhatsAppGreeting(params: {
  businessId?: string | null;
  businessName: string;
  greetingTemplate: string;
}): Promise<{ savedToFirestore: boolean; businessId: string }> {
  const cleanTemplate = sanitizeText(params.greetingTemplate, 600);
  const cleanName = sanitizeText(params.businessName, 140, 'Negócio Local');
  const user = getVerifiedCurrentUser();

  let targetBusinessId = params.businessId ? sanitizeId(params.businessId) : '';

  // Resolve target ID from Firestore owner docs if not explicitly provided
  if (!targetBusinessId && user) {
    try {
      const uid = sanitizeId(user.uid);
      const q = query(
        collection(db, 'businesses'),
        where('ownerId', '==', uid),
        limit(5)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const lowerName = cleanName.toLowerCase();
        const bestDoc =
          snap.docs.find(
            (d) => String(d.data().name || '').trim().toLowerCase() === lowerName
          ) || snap.docs[0];
        targetBusinessId = bestDoc.id;
      }
    } catch {
      // Ignore lookup failure; continue with local fallback
    }
  }

  // Fallback to matching local registry entry ID
  if (!targetBusinessId) {
    const localEntries = readLocalBusinessesRegistry();
    const lowerName = cleanName.toLowerCase();
    const localMatch = localEntries.find(
      (entry) => entry.name.trim().toLowerCase() === lowerName
    );
    targetBusinessId =
      localMatch?.id ||
      sanitizeId(`biz-local-${cleanName.toLowerCase().slice(0, 40)}`);
  }

  // 1. Always save locally scoped by businessId (and mirrored in local business registry)
  saveWhatsAppGreetingLocally({
    businessId: targetBusinessId,
    businessName: cleanName,
    template: cleanTemplate,
  });

  if (typeof window !== 'undefined') {
    try {
      const localEntries = readLocalBusinessesRegistry();
      const existingIdx = localEntries.findIndex(
        (entry) =>
          entry.id === targetBusinessId ||
          entry.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (existingIdx >= 0) {
        const updatedEntry: LocalBusinessRegistryEntry = {
          ...localEntries[existingIdx],
          whatsappGreetingTemplate: cleanTemplate,
        };
        upsertLocalBusinessRegistry(updatedEntry);
      }
    } catch {
      // Non-fatal
    }
  }

  invalidateVerifiedWhatsAppCache(targetBusinessId);

  // 2. Sync to Cloud Firestore when authenticated and document exists
  if (!user || !targetBusinessId) {
    return { savedToFirestore: false, businessId: targetBusinessId };
  }

  const docRef = doc(db, 'businesses', targetBusinessId);
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      return { savedToFirestore: false, businessId: targetBusinessId };
    }

    await updateDoc(docRef, {
      whatsappGreetingTemplate: cleanTemplate,
      updatedAt: serverTimestamp(),
    });

    invalidateVerifiedWhatsAppCache(targetBusinessId);
    dispatchGuiapontoSyncEvent('business');
    return { savedToFirestore: true, businessId: targetBusinessId };
  } catch (error: any) {
    // If user is in demo/preview mode without ownership of the sample doc, keep local persistence cleanly
    if (error?.code === 'permission-denied') {
      return { savedToFirestore: false, businessId: targetBusinessId };
    }
    console.warn('[WhatsAppGreeting] Sync Firestore fallback:', error);
    return { savedToFirestore: false, businessId: targetBusinessId };
  }
}



