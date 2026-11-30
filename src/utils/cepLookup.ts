/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const BRAZIL_UF_OPTIONS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

export type BrazilianUf = (typeof BRAZIL_UF_OPTIONS)[number];

export interface PhysicalAddressFieldsValue {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
}

export const EMPTY_PHYSICAL_ADDRESS: PhysicalAddressFieldsValue = {
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  uf: '',
};

export interface CepLookupResult {
  cep: string;
  logradouro: string;
  bairro: string;
  cidade: string;
  uf: string;
  incomplete: boolean;
  provider?: string;
}

export function sanitizeCepDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 8);
}

export function formatCep(raw: string): string {
  const digits = sanitizeCepDigits(raw);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function formatCityUf(cidade: string, uf: string): string {
  const cleanCity = String(cidade || '').trim();
  const cleanUf = String(uf || '').trim().toUpperCase().slice(0, 2);
  if (cleanCity && cleanUf) return `${cleanCity} - ${cleanUf}`;
  return cleanCity || cleanUf || '';
}

export function parseCityAndUf(rawCity?: string): { cidade: string; uf: string } {
  const raw = String(rawCity || '').trim();
  if (!raw) return { cidade: '', uf: '' };
  const match = raw.match(/^(.+?)\s*[-/,]\s*([A-Za-z]{2})$/);
  if (match) {
    return {
      cidade: match[1].trim(),
      uf: match[2].trim().toUpperCase(),
    };
  }
  return { cidade: raw, uf: '' };
}

export function formatFullPhysicalAddress(val: PhysicalAddressFieldsValue): string {
  const streetPart = [
    val.logradouro.trim(),
    val.numero.trim() ? `nº ${val.numero.trim()}` : '',
    val.complemento.trim(),
  ]
    .filter(Boolean)
    .join(', ');

  const cityUf = formatCityUf(val.cidade, val.uf);
  const cepPart = sanitizeCepDigits(val.cep).length === 8 ? `CEP ${formatCep(val.cep)}` : '';

  return [streetPart, val.bairro.trim(), cityUf, cepPart]
    .filter(Boolean)
    .join(' · ');
}

export function validatePhysicalAddress(val: PhysicalAddressFieldsValue): string | null {
  if (!val.logradouro.trim()) {
    return 'Informe o logradouro (rua, avenida ou praça) do endereço físico.';
  }
  if (!val.numero.trim()) {
    return 'Informe o número do imóvel (ou "S/N" se não houver número).';
  }
  if (!val.bairro.trim()) {
    return 'Informe o bairro do estabelecimento físico.';
  }
  if (!val.cidade.trim() || val.cidade.trim().length < 2) {
    return 'Informe a cidade do negócio.';
  }
  if (!val.uf.trim() || val.uf.trim().length !== 2) {
    return 'Selecione o estado (UF) do negócio.';
  }
  return null;
}

/**
 * Looks up a Brazilian 8-digit CEP via the server proxy (/api/cep/:cep)
 * with direct ViaCEP browser fallback for resilience.
 */
export async function lookupBrazilianCep(rawCep: string): Promise<CepLookupResult> {
  const digits = sanitizeCepDigits(rawCep);
  if (digits.length !== 8) {
    throw new Error('Digite os 8 dígitos do CEP para buscar o endereço.');
  }

  try {
    const res = await fetch(`/api/cep/${digits}`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as CepLookupResult;
      if (data && data.cidade && data.uf) {
        return data;
      }
    } else if (res.status === 404) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(
        errBody?.error ||
          'CEP não encontrado automaticamente. Preencha os campos de endereço manualmente.'
      );
    }
  } catch (err: any) {
    // If server explicitly returned 404 (not found), propagate directly
    if (err?.message && err.message.includes('CEP não encontrado')) {
      throw err;
    }
  }

  // Direct ViaCEP fallback if proxy unavailable
  const fallbackRes = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
  if (!fallbackRes.ok) {
    throw new Error(
      'Não foi possível consultar o CEP agora. Você pode preencher o endereço manualmente.'
    );
  }
  const viaData = (await fallbackRes.json()) as {
    erro?: boolean | string;
    logradouro?: string;
    bairro?: string;
    localidade?: string;
    uf?: string;
  };
  if (!viaData || viaData.erro || !viaData.localidade || !viaData.uf) {
    throw new Error(
      'CEP não encontrado automaticamente. Preencha logradouro, bairro, cidade e UF manualmente.'
    );
  }

  const logradouro = String(viaData.logradouro || '').trim();
  const bairro = String(viaData.bairro || '').trim();
  return {
    cep: formatCep(digits),
    logradouro,
    bairro,
    cidade: String(viaData.localidade).trim(),
    uf: String(viaData.uf).trim().toUpperCase(),
    incomplete: !logradouro || !bairro,
    provider: 'viacep-direct',
  };
}
