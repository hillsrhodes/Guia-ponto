/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { MAIN_CATEGORY_NAMES } from '../data/categoriesCatalog.ts';

export const CANONICAL_SITE_ORIGIN = 'https://www.guiaponto.com.br';

/**
 * Converts text into a clean lowercase ASCII URL segment (slug).
 */
export function slugifySegment(raw?: string | null, fallback = ''): string {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || fallback;
}

/**
 * Extracts a clean city name (without UF suffix such as "- SP" or "/SP").
 */
export function extractCleanCityName(rawCity?: string | null): string {
  const value = String(rawCity || '').trim();
  if (!value) return '';
  const stripped = value
    .replace(/\s*[-/,]\s*[A-Za-z]{2}\s*$/i, '')
    .replace(/\s*\([A-Za-z]{2}\)\s*$/i, '')
    .trim();
  return stripped;
}

/**
 * Strips AI annotations like "(atualizar de Restaurantes & Gastronomia)"
 * and maps the category cleanly to a valid catalog category name whenever possible.
 */
export function normalizeCategoryName(rawCategory?: string | null, fallback = 'Serviços Profissionais & B2B'): string {
  const original = String(rawCategory || '').trim();
  if (!original) return fallback;

  // Remove parenthetical AI notes like "(atualizar de ...)" or "(sugerido: ...)"
  const cleaned = original
    .replace(/\s*\((?:atualizar|trocar|alterar|antes|sugerido|de)\b[^)]*\)/gi, '')
    .replace(/\s*\[(?:atualizar|trocar|alterar)[^\]]*\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!cleaned) return fallback;

  // Exact match against MAIN_CATEGORY_NAMES
  const exact = MAIN_CATEGORY_NAMES.find(
    (name) => name.toLowerCase() === cleaned.toLowerCase()
  );
  if (exact) return exact;

  // Accent-insensitive exact or prefix match
  const normCleaned = slugifySegment(cleaned);
  const bySlug = MAIN_CATEGORY_NAMES.find(
    (name) => slugifySegment(name) === normCleaned
  );
  if (bySlug) return bySlug;

  // Match first part before "&" (e.g. "Casa de Repouso" or "Restaurantes")
  const primaryPart = cleaned.split('&')[0]?.trim() || cleaned;
  const primarySlug = slugifySegment(primaryPart);
  if (primarySlug) {
    const partial = MAIN_CATEGORY_NAMES.find((name) => {
      const nameSlug = slugifySegment(name);
      return nameSlug.startsWith(primarySlug) || primarySlug.startsWith(slugifySegment(name.split('&')[0]));
    });
    if (partial) return partial;
  }

  return cleaned;
}

/**
 * Produces a concise, SEO-friendly category URL segment.
 * E.g. "Casa de Repouso & Cuidado" -> "casa-de-repouso"
 *      subcategory "Casa de Repouso" -> "casa-de-repouso"
 */
export function buildCategoryUrlSlug(category?: string | null, subcategory?: string | null): string {
  const cleanSub = String(subcategory || '').trim();
  if (
    cleanSub &&
    cleanSub.toLowerCase() !== 'geral' &&
    cleanSub.toLowerCase() !== 'comércio local' &&
    cleanSub.toLowerCase() !== 'comercio local'
  ) {
    const subSlug = slugifySegment(cleanSub);
    if (subSlug) return subSlug;
  }

  const normalizedCat = normalizeCategoryName(category, 'negocios');
  const primaryPart = normalizedCat.split('&')[0]?.trim() || normalizedCat;
  return slugifySegment(primaryPart, 'negocios');
}

/**
 * Strips city/category suffixes appended to ad titles so business slugs stay clean.
 * E.g. "Lar Santa Rosália · Casa de Repouso em Sorocaba" -> "lar-santa-rosalia"
 */
export function extractCleanBusinessSlug(name?: string | null, fallback = 'negocio'): string {
  const raw = String(name || '').trim();
  if (!raw) return fallback;
  const base = raw
    .split(/\s*[·|—–]\s*/)[0]
    .replace(/\s+em\s+sua\s+cidade\b.*$/i, '')
    .trim();
  return slugifySegment(base || raw, fallback);
}

/**
 * Builds the public friendly path: /{cidade}/{categoria}/{nome-do-negocio}
 * Example: /sorocaba/casa-de-repouso/lar-santa-rosalia
 */
export function buildFriendlyBusinessPath(params: {
  city?: string | null;
  category?: string | null;
  subcategory?: string | null;
  name?: string | null;
}): string {
  const cleanCity = extractCleanCityName(params.city);
  const citySlug = slugifySegment(cleanCity, 'brasil');
  const categorySlug = buildCategoryUrlSlug(params.category, params.subcategory);
  const businessSlug = extractCleanBusinessSlug(params.name, 'negocio');
  return `/${citySlug}/${categorySlug}/${businessSlug}`;
}

/**
 * Builds the absolute public friendly URL:
 * https://www.guiaponto.com.br/{cidade}/{categoria}/{nome-do-negocio}
 */
export function buildFriendlyBusinessUrl(
  params: {
    city?: string | null;
    category?: string | null;
    subcategory?: string | null;
    name?: string | null;
  },
  origin = CANONICAL_SITE_ORIGIN
): string {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  return `${normalizedOrigin}${buildFriendlyBusinessPath(params)}`;
}

export interface ParsedBusinessRoute {
  kind: 'friendly' | 'legacy';
  citySlug?: string;
  categorySlug?: string;
  businessSlug: string;
}

const RESERVED_TOP_LEVEL_SEGMENTS = new Set([
  'api',
  'assets',
  'images',
  'blog',
  'busca',
  'painel',
  'dashboard',
  'admin',
  'login',
  'cadastro',
  'planos',
  'sobre',
  'contato',
  'privacidade',
  'termos',
  'favicon.svg',
  'sitemap.xml',
  'robots.txt',
]);

/**
 * Parses either:
 *  - Legacy route: /anuncio/{slug}
 *  - Friendly route: /{cidade}/{categoria}/{nome-do-negocio}
 */
export function parsePublicBusinessRoute(pathname: string): ParsedBusinessRoute | null {
  const cleanPath = String(pathname || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  const segments = cleanPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s));

  if (segments.length === 2 && segments[0].toLowerCase() === 'anuncio') {
    const slug = slugifySegment(segments[1]);
    if (slug) {
      return { kind: 'legacy', businessSlug: slug };
    }
    return null;
  }

  if (segments.length === 3) {
    const [cityRaw, catRaw, bizRaw] = segments;
    if (RESERVED_TOP_LEVEL_SEGMENTS.has(cityRaw.toLowerCase())) {
      return null;
    }
    if (bizRaw.includes('.')) {
      return null;
    }
    const citySlug = slugifySegment(cityRaw);
    const categorySlug = slugifySegment(catRaw);
    const businessSlug = slugifySegment(bizRaw);
    if (citySlug && categorySlug && businessSlug) {
      return {
        kind: 'friendly',
        citySlug,
        categorySlug,
        businessSlug,
      };
    }
  }

  return null;
}

/**
 * Compresses an uploaded image file into a compact data URL (<= 160 KB)
 * suitable for durable storage in Cloud Firestore and instant rendering.
 */
export function compressImageFileToDataUrl(
  file: File,
  options?: { maxDimension?: number; maxDataUrlChars?: number }
): Promise<string> {
  const maxDimension = options?.maxDimension ?? 720;
  const maxDataUrlChars = options?.maxDataUrlChars ?? 165_000;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Arquivo de imagem vazio.'));
        return;
      }

      const img = new Image();
      img.onerror = () => {
        // If browser cannot decode into canvas (e.g. unusual format), return original if within cap
        if (rawDataUrl.length <= maxDataUrlChars) {
          resolve(rawDataUrl);
        } else {
          reject(new Error('Formato de imagem inválido ou arquivo muito grande.'));
        }
      };
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl.length <= maxDataUrlChars ? rawDataUrl : rawDataUrl);
            return;
          }

          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;
          if (width > maxDimension || height > maxDimension) {
            const ratio = Math.min(maxDimension / width, maxDimension / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }

          const qualities = [0.78, 0.65, 0.52, 0.4];
          let currentW = width;
          let currentH = height;

          for (let scaleStep = 0; scaleStep < 3; scaleStep++) {
            canvas.width = currentW;
            canvas.height = currentH;
            ctx.clearRect(0, 0, currentW, currentH);
            ctx.drawImage(img, 0, 0, currentW, currentH);

            for (const q of qualities) {
              const webpUrl = canvas.toDataURL('image/webp', q);
              if (webpUrl.startsWith('data:image/webp;base64,') && webpUrl.length <= maxDataUrlChars) {
                resolve(webpUrl);
                return;
              }
              const jpegUrl = canvas.toDataURL('image/jpeg', q);
              if (jpegUrl.length <= maxDataUrlChars) {
                resolve(jpegUrl);
                return;
              }
            }

            currentW = Math.max(240, Math.round(currentW * 0.72));
            currentH = Math.max(240, Math.round(currentH * 0.72));
          }

          resolve(canvas.toDataURL('image/jpeg', 0.35));
        } catch {
          reject(new Error('Falha ao comprimir a imagem selecionada.'));
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}
