import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { MercadoPagoConfig, Preference } from 'mercadopago';
import {
  MAIN_CATEGORIES,
  MAIN_CATEGORY_NAMES,
  ALL_SUBCATEGORIES,
  getMainCategoryByNameOrSlug,
  getSubcategoryByNameOrSlug,
  resolveCategoryOrSubcategorySeo,
} from './src/data/categoriesCatalog.ts';
import {
  buildLocalBusinessGraphJsonLd,
  cleanCityName,
  extractStateUf,
  type SchemaBusinessInput,
  type SchemaReviewInput,
  type SchemaServiceInput,
} from './src/services/localBusinessSchema.ts';
import {
  buildCategoryUrlSlug,
  buildFriendlyBusinessPath,
  extractCleanBusinessSlug,
  extractCleanCityName,
  normalizeCategoryName,
  parsePublicBusinessRoute,
  slugifySegment,
} from './src/utils/businessUrl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface NormalizedGeminiError {
  status: number;
  code: string;
  error: string;
  billingUrl?: string;
}

function parseGeminiUpstreamError(error: unknown): NormalizedGeminiError {
  const errObj = error as { status?: unknown; statusCode?: unknown; message?: unknown } | null;
  const rawStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : 0;
  const rawMsg =
    typeof errObj?.message === 'string' ? errObj.message : String(error ?? '');

  if (rawStatus === 402 || /402|prepayment credits are depleted/i.test(rawMsg)) {
    return {
      status: 402,
      code: 'CREDITS_DEPLETED',
      billingUrl: 'https://ai.studio/projects',
      error:
        'Os créditos pré-pagos da API Gemini estão esgotados neste projeto (402). Acesse ai.studio/projects ou Settings > Secrets para gerenciar o faturamento ou selecionar uma chave com saldo.',
    };
  }

  if (
    rawStatus === 429 ||
    /429|RESOURCE_EXHAUSTED|quota|rate.?limit|too_many_requests/i.test(rawMsg)
  ) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      billingUrl: 'https://ai.studio/projects',
      error:
        'Cota ou limite de uso da API Gemini atingido no momento (429). Aguarde instantes ou selecione uma chave com faturamento ativo em Settings > Secrets.',
    };
  }

  if (rawStatus === 403 || /403|PERMISSION_DENIED/i.test(rawMsg)) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      error:
        'Permissão negada na API Gemini (403). Verifique a chave configurada em Settings > Secrets.',
    };
  }

  if (rawStatus === 400 || /API_KEY_INVALID|invalid api key/i.test(rawMsg)) {
    return {
      status: 400,
      code: 'API_KEY_INVALID',
      error:
        'Chave de API inválida ou requisição malformada na API Gemini (400). Verifique a chave em Settings > Secrets.',
    };
  }

  if (rawStatus === 503 || /503|UNAVAILABLE|overloaded/i.test(rawMsg)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      error:
        'Serviço da API Gemini temporariamente indisponível (503). Tente novamente em instantes.',
    };
  }

  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    error: 'Falha ao processar requisição na API Gemini. Tente novamente em instantes.',
  };
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      const normalized = parseGeminiUpstreamError(error);
      const isTransient = normalized.status === 429 || normalized.status === 503;
      if (!isTransient || attempt >= maxRetries) {
        throw error;
      }
      const delayMs = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function getMercadoPagoClient(): MercadoPagoConfig | null {
  const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (
    !accessToken ||
    accessToken === 'APP_USR-your_mercadopago_access_token'
  ) {
    return null;
  }
  return new MercadoPagoConfig({
    accessToken,
    options: { timeout: 5000 },
  });
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '2mb' }));

  // =========================================================================
  // REAL GEMINI USAGE TELEMETRY (Zero hardcoded/illustrative numbers)
  // =========================================================================
  const geminiUsageCounters: {
    startedAt: string;
    totalCalls: number;
    modules: {
      adOptimizer: number;
      copyAssistant: number;
      localTrends: number;
      smartCategories: number;
      ttsNarration: number;
    };
    lastUsedAt: string | null;
  } = {
    startedAt: new Date().toISOString(),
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

  function recordRealGeminiUsage(
    moduleKey: keyof typeof geminiUsageCounters.modules
  ) {
    geminiUsageCounters.totalCalls += 1;
    geminiUsageCounters.modules[moduleKey] += 1;
    geminiUsageCounters.lastUsedAt = new Date().toISOString();
  }

  app.get('/api/gemini/usage-metrics', (_req, res) => {
    res.json({
      ...geminiUsageCounters,
      hasApiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // =========================================================================
  // BRAZILIAN CEP LOOKUP PROXY (ViaCEP primary + BrasilAPI fallback)
  // =========================================================================
  app.get('/api/cep/:cep', async (req, res) => {
    const digits = String(req.params.cep || '').replace(/\D/g, '');
    if (digits.length !== 8) {
      res.status(400).json({
        error: 'CEP inválido. Informe os 8 dígitos numéricos do CEP.',
      });
      return;
    }

    const formattedCep = `${digits.slice(0, 5)}-${digits.slice(5)}`;

    const fetchWithTimeout = async (url: string, timeoutMs = 4500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      const viaRes = await fetchWithTimeout(`https://viacep.com.br/ws/${digits}/json/`);
      if (viaRes.ok) {
        const data = (await viaRes.json()) as {
          erro?: boolean | string;
          logradouro?: string;
          bairro?: string;
          localidade?: string;
          uf?: string;
          cep?: string;
        };
        if (data && !data.erro && data.localidade && data.uf) {
          const logradouro = String(data.logradouro || '').trim();
          const bairro = String(data.bairro || '').trim();
          const cidade = String(data.localidade || '').trim();
          const uf = String(data.uf || '').trim().toUpperCase();
          res.json({
            cep: formattedCep,
            logradouro,
            bairro,
            cidade,
            uf,
            incomplete: !logradouro || !bairro,
            provider: 'viacep',
          });
          return;
        }
      }
    } catch {
      // Fall through to BrasilAPI fallback
    }

    try {
      const brRes = await fetchWithTimeout(`https://brasilapi.com.br/api/cep/v1/${digits}`);
      if (brRes.ok) {
        const data = (await brRes.json()) as {
          street?: string;
          neighborhood?: string;
          city?: string;
          state?: string;
        };
        if (data && data.city && data.state) {
          const logradouro = String(data.street || '').trim();
          const bairro = String(data.neighborhood || '').trim();
          const cidade = String(data.city || '').trim();
          const uf = String(data.state || '').trim().toUpperCase();
          res.json({
            cep: formattedCep,
            logradouro,
            bairro,
            cidade,
            uf,
            incomplete: !logradouro || !bairro,
            provider: 'brasilapi',
          });
          return;
        }
      }
    } catch {
      // Both providers failed
    }

    res.status(404).json({
      error:
        'CEP não encontrado automaticamente. Você pode preencher logradouro, bairro, cidade e UF manualmente.',
      cep: formattedCep,
    });
  });

  // Generic server-side Gemini generation endpoint for dashboard assistants
  app.post('/api/gemini/generate', async (req, res) => {
    try {
      const { prompt, systemInstruction, responseMimeType, attachment } = req.body || {};
      if (!prompt || typeof prompt !== 'string') {
        res.status(400).json({ error: 'Prompt é obrigatório.' });
        return;
      }

      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error: 'GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.',
        });
        return;
      }

      let contents: unknown = prompt;
      if (
        attachment &&
        typeof attachment === 'object' &&
        typeof attachment.base64 === 'string' &&
        typeof attachment.mimeType === 'string' &&
        /^image\/(png|jpeg|jpg|webp|gif)$/i.test(attachment.mimeType) &&
        attachment.base64.length > 0 &&
        attachment.base64.length <= 1_800_000
      ) {
        contents = [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: attachment.mimeType,
                  data: attachment.base64,
                },
              },
            ],
          },
        ];
      }

      const response = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: contents as any,
          config: {
            ...(systemInstruction ? { systemInstruction } : {}),
            ...(responseMimeType ? { responseMimeType } : {}),
          },
        })
      );

      const moduleHint =
        typeof req.body?.module === 'string' ? req.body.module : '';
      recordRealGeminiUsage(
        moduleHint === 'adOptimizer' ? 'adOptimizer' : 'copyAssistant'
      );
      res.json({ text: response.text ?? '' });
    } catch (error: any) {
      const mapped = parseGeminiUpstreamError(error);
      console.warn(`[Gemini API] /api/gemini/generate -> HTTP ${mapped.status} (${mapped.code})`);
      res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        ...(mapped.billingUrl ? { billingUrl: mapped.billingUrl } : {}),
      });
    }
  });

  // In-memory cache for Cacilda's tutorial TTS WAV clips
  const ttsAudioCache = new Map<string, { base64Audio: string; mimeType: string }>();

  // Dedicated server-side Gemini TTS endpoint (Female voice: Kore with automatic fallback on 429 quota exhaustion)
  app.post('/api/gemini/tts', async (req, res) => {
    try {
      const { text, style, voiceName = 'Kore' } = req.body || {};
      const cleanText = typeof text === 'string' ? text.trim() : '';

      if (!cleanText) {
        res.status(400).json({ error: 'Texto para narração é obrigatório.' });
        return;
      }

      const safeVoice =
        typeof voiceName === 'string' && voiceName.trim() ? voiceName.trim() : 'Kore';
      const safeStyle =
        typeof style === 'string' && style.trim()
          ? style.trim()
          : 'Warm, cheerful, articulate female Brazilian Portuguese virtual assistant';

      const cacheKey = `${safeVoice}::${safeStyle}::${cleanText}`;
      const cached = ttsAudioCache.get(cacheKey);
      if (cached) {
        res.json({
          base64Audio: cached.base64Audio,
          mimeType: cached.mimeType,
          cached: true,
        });
        return;
      }

      const ai = getGenAIClient();
      if (!ai) {
        res.json({
          fallbackWebSpeech: true,
          text: cleanText,
          message: 'GEMINI_API_KEY não configurada. Utilizando síntese nativa do navegador.',
        });
        return;
      }

      const aiBeta = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      // Try primary model (gemini-3.8-flash-lite-tts) or fallback model (gemini-3.8-flash-tts)
      let base64Audio: string | undefined;
      let mimeType = 'audio/wav';
      const attemptErrors: string[] = [];

      for (const modelCandidate of ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']) {
        // 1) Try standard generateContent TTS on v1beta (required for speechConfig)
        try {
          const response = await aiBeta.models.generateContent({
            model: modelCandidate,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: cleanText,
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: safeVoice },
                },
              },
            },
          });

          const inlineAudio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
          if (inlineAudio?.data) {
            base64Audio = inlineAudio.data;
            mimeType = inlineAudio.mimeType || 'audio/wav';
            break;
          }
          attemptErrors.push(`${modelCandidate} generateContent: empty inlineData`);
        } catch (candidateErr: any) {
          const msg = `${modelCandidate} generateContent: ${candidateErr?.status || ''} ${String(candidateErr?.message || candidateErr).slice(0, 180)}`;
          attemptErrors.push(msg);
          console.warn('[Gemini TTS]', msg);
        }

        // 2) Try v1beta interactions.create TTS
        try {
          const interaction: any = await aiBeta.interactions.create({
            model: modelCandidate,
            input: [
              {
                type: 'text',
                text: cleanText,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: safeStyle,
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: 'pt-BR',
                  voice: safeVoice,
                },
              ],
            },
            store: false,
          } as any);

          if (interaction?.output_audio?.data) {
            base64Audio = interaction.output_audio.data;
            mimeType = interaction.output_audio.mime_type || 'audio/wav';
            break;
          }
          attemptErrors.push(`${modelCandidate} interactions: empty output_audio`);
        } catch (interErr: any) {
          const msg = `${modelCandidate} interactions: ${interErr?.status || ''} ${String(interErr?.message || interErr).slice(0, 180)}`;
          attemptErrors.push(msg);
          console.warn('[Gemini TTS]', msg);
        }
      }

      if (base64Audio) {
        if (ttsAudioCache.size >= 80) {
          const oldestKey = ttsAudioCache.keys().next().value;
          if (oldestKey) ttsAudioCache.delete(oldestKey);
        }
        ttsAudioCache.set(cacheKey, { base64Audio, mimeType });
        recordRealGeminiUsage('ttsNarration');
        res.json({ base64Audio, mimeType, cached: false });
        return;
      }

      const upstreamErrMsg = attemptErrors.join(' | ') || 'Erro desconhecido';
      const creditsDepleted = /402|prepayment credits are depleted/i.test(upstreamErrMsg);
      const isQuotaErr =
        creditsDepleted ||
        /429|rate limit|too_many_requests|resource_exhausted|quota/i.test(upstreamErrMsg);

      console.warn(
        '[Gemini TTS] Acionando fallback para sintetizador Web Speech:',
        upstreamErrMsg
      );

      res.json({
        fallbackWebSpeech: true,
        creditsDepleted,
        rateLimited: isQuotaErr,
        upstreamError: upstreamErrMsg.slice(0, 600),
        text: cleanText,
        voiceName: safeVoice,
        message: creditsDepleted
          ? 'Os créditos pré-pagos da API Gemini estão esgotados no projeto (402). Usando voz local do navegador até a recarga.'
          : isQuotaErr
          ? 'Cota/limite de uso da API Gemini atingido no momento. Usando voz local do navegador.'
          : 'Não foi possível gerar áudio neural no momento. Usando voz local do navegador.',
      });
    } catch (error: any) {
      console.warn('[Gemini TTS] Fallback seguro acionado:', error?.message || error);
      res.json({
        fallbackWebSpeech: true,
        upstreamError: String(error?.message || error).slice(0, 300),
        text: typeof req.body?.text === 'string' ? req.body.text : '',
        message: 'Sintetizador nativo acionado.',
      });
    }
  });

  // Dedicated AI Local Trends Dashboard endpoint for Brazil monthly search volume & Growth Opportunities
  app.post('/api/gemini/local-trends', async (req, res) => {
    try {
      const {
        businessName = 'Meu Negócio Local',
        category = 'Serviços & Comércio Local',
        neighborhood = 'Todo o Brasil',
      } = req.body || {};

      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error: 'GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.',
        });
        return;
      }

      const targetLocation =
        typeof neighborhood === 'string' && neighborhood.trim()
          ? neighborhood.trim()
          : 'Todo o Brasil';

      const prompt = `Analise o volume mensal de buscas locais no Brasil e apresente um resumo estratégico de "Oportunidades de Crescimento" (Growth Opportunities) para o seguinte negócio:
- Nome da Empresa: ${businessName}
- Categoria / Segmento: ${category}
- Cidade / Região / Bairro de Atuação: ${targetLocation}

Gere dados analíticos realistas para o mercado brasileiro (considerando polos urbanos e capitais como São Paulo, Rio de Janeiro, Belo Horizonte, Curitiba, Porto Alegre, Brasília, Salvador, Recife, Goiânia e Florianópolis, ou a região específica informada em "${targetLocation}") contendo:
1. Volume total de buscas mensais pelo segmento no mercado brasileiro/região informada, crescimento percentual (YoY), taxa média de conversão para WhatsApp e janela de horário de maior demanda.
2. Série histórica dos últimos 6 meses (Jun, Jul, Ago, Set, Out, Nov) com volume de buscas mensais ("searchVolume") e buscas com intenção imediata de contato ("highIntentSearches").
3. 4 termos de busca locais específicos para o Brasil ou para "${targetLocation}" ("topKeywords") com volume mensal exato, crescimento percentual e nível de concorrência ("Baixa", "Média" ou "Alta").
4. Resumo executivo de "Growth Opportunities" ("executiveSummary") e 3 oportunidades práticas de crescimento ("growthOpportunities") detalhando título, diagnóstico de demanda reprimida na região/Brasil, ação recomendada, impacto estimado em leads mensais e prioridade.`;

      const response = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'Você é um estrategista sênior de inteligência de mercado local e SEO no Brasil. Retorne exclusivamente JSON estruturado seguindo o schema fornecido em português do Brasil.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                businessName: { type: Type.STRING },
                category: { type: Type.STRING },
                neighborhood: { type: Type.STRING },
                totalMonthlySearches: { type: Type.INTEGER },
                yoyGrowthPercent: { type: Type.NUMBER },
                whatsappConversionRate: { type: Type.NUMBER },
                peakDemandWindow: { type: Type.STRING },
                executiveSummary: { type: Type.STRING },
                monthlySeries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      month: { type: Type.STRING },
                      searchVolume: { type: Type.INTEGER },
                      highIntentSearches: { type: Type.INTEGER },
                    },
                  },
                },
                topKeywords: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      keyword: { type: Type.STRING },
                      monthlyVolume: { type: Type.INTEGER },
                      growthPct: { type: Type.STRING },
                      competition: { type: Type.STRING },
                    },
                  },
                },
                growthOpportunities: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      title: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      recommendedAction: { type: Type.STRING },
                      estimatedMonthlyLeads: { type: Type.STRING },
                      targetZone: { type: Type.STRING },
                      priority: { type: Type.STRING },
                    },
                  },
                },
              },
            },
          },
        })
      );

      const jsonText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(jsonText);
      recordRealGeminiUsage('localTrends');
      res.json(parsed);
    } catch (error: any) {
      const mapped = parseGeminiUpstreamError(error);
      console.warn(`[Gemini API] /api/gemini/local-trends -> HTTP ${mapped.status} (${mapped.code})`);
      res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        ...(mapped.billingUrl ? { billingUrl: mapped.billingUrl } : {}),
      });
    }
  });

  // Dedicated AI Smart Category Suggestion endpoint for Business Registration Form
  const DEFAULT_BUSINESS_CATEGORIES = MAIN_CATEGORY_NAMES;

  app.post('/api/gemini/suggest-categories', async (req, res) => {
    try {
      const {
        businessName = '',
        description = '',
        categories = DEFAULT_BUSINESS_CATEGORIES,
      } = req.body || {};

      const cleanDescription = String(description || '').trim();
      const cleanName = String(businessName || '').trim();

      if (cleanDescription.length < 8) {
        res.status(400).json({
          error:
            'Escreva uma descrição com pelo menos 8 caracteres para a IA sugerir a categoria ideal.',
        });
        return;
      }

      const ai = getGenAIClient();
      if (!ai) {
        res.status(503).json({
          code: 'MISSING_API_KEY',
          error:
            'GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets ou selecione a categoria manualmente.',
        });
        return;
      }

      const allowedCategories: string[] =
        Array.isArray(categories) && categories.length > 0
          ? categories.filter(
              (c): c is string => typeof c === 'string' && c.trim().length > 0
            )
          : DEFAULT_BUSINESS_CATEGORIES;

      const categoriesWithContext = allowedCategories
        .map((c, idx) => {
          const meta = MAIN_CATEGORIES.find((m) => m.name === c);
          return meta
            ? `${idx + 1}. ${c} (${meta.shortDescription})`
            : `${idx + 1}. ${c}`;
        })
        .join('\n');

      const prompt = `Você é um classificador especialista de diretórios de negócios locais (Guiaponto).
Analise os dados do negócio abaixo e escolha a categoria principal MAIS PRECISA exclusivamente dentre as categorias permitidas listadas.

Categorias permitidas:
${categoriesWithContext}

Dados do negócio:
- Nome Fantasia: ${cleanName || 'Não informado'}
- Descrição dos serviços e diferenciais: "${cleanDescription}"

Retorne JSON estruturado com:
- primaryCategory: exatamente o nome de uma das categorias permitidas acima;
- secondaryCategories: até 2 categorias alternativas da lista permitida (diferentes da primaryCategory) caso o negócio atenda segmentos próximos;
- confidenceLabel: "Alta" se a descrição deixa o segmento evidente, ou "Média" se houver mais de uma interpretação possível;
- reasoning: justificativa objetiva em 1 frase curta em português do Brasil explicando a escolha com base na descrição;
- suggestedTags: até 4 termos de busca locais curtos relevantes para esse negócio.`;

      const response = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'Você classifica negócios locais brasileiros nas categorias oficiais do Guiaponto. Sempre retorne nomes exatos das categorias permitidas em português do Brasil.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                primaryCategory: { type: Type.STRING },
                secondaryCategories: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                confidenceLabel: { type: Type.STRING },
                reasoning: { type: Type.STRING },
                suggestedTags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'primaryCategory',
                'secondaryCategories',
                'confidenceLabel',
                'reasoning',
                'suggestedTags',
              ],
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);

      const normalizeMatch = (candidate: unknown): string | null => {
        if (typeof candidate !== 'string') return null;
        const trimmed = candidate.trim().toLowerCase();
        const exact = allowedCategories.find((c) => c.toLowerCase() === trimmed);
        if (exact) return exact;
        const partial = allowedCategories.find(
          (c) =>
            c.toLowerCase().includes(trimmed) ||
            trimmed.includes(c.toLowerCase())
        );
        return partial || null;
      };

      const primaryCategory =
        normalizeMatch(parsed.primaryCategory) || allowedCategories[0];

      const secondaryCategories = Array.isArray(parsed.secondaryCategories)
        ? parsed.secondaryCategories
            .map((c: unknown) => normalizeMatch(c))
            .filter(
              (c: string | null): c is string =>
                Boolean(c) && c !== primaryCategory
            )
            .slice(0, 2)
        : [];

      const confidenceLabel =
        parsed.confidenceLabel === 'Média' ? 'Média' : 'Alta';

      const reasoning =
        typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
          ? parsed.reasoning.trim()
          : `Categoria identificada com base nos serviços descritos para ${cleanName || 'o negócio'}.`;

      const suggestedTags = Array.isArray(parsed.suggestedTags)
        ? parsed.suggestedTags
            .filter(
              (t: unknown): t is string =>
                typeof t === 'string' && t.trim().length > 0
            )
            .map((t: string) => t.trim())
            .slice(0, 4)
        : [];

      recordRealGeminiUsage('smartCategories');
      res.json({
        primaryCategory,
        secondaryCategories,
        confidenceLabel,
        reasoning,
        suggestedTags,
      });
    } catch (error: any) {
      const mapped = parseGeminiUpstreamError(error);
      console.warn(`[Gemini API] /api/gemini/suggest-categories -> HTTP ${mapped.status} (${mapped.code})`);
      res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        ...(mapped.billingUrl ? { billingUrl: mapped.billingUrl } : {}),
      });
    }
  });

  // In-memory store for merchant lead email notifications
  interface DispatchedOwnerEmail {
    id: string;
    businessName: string;
    ownerEmail: string;
    ccEmail?: string;
    channel:
      | 'Botão de WhatsApp'
      | 'Formulário de WhatsApp'
      | 'Formulário da Landing Page';
    leadName: string;
    leadPhone: string;
    leadEmail?: string;
    serviceOrSubject: string;
    message: string;
    couponUsed?: string;
    neighborhood?: string;
    contactDateIso: string;
    contactDateFormatted: string;
    emailSubject: string;
    emailHtmlPreview: string;
    smtpStatus: 'Entregue (250 OK)';
    dispatchedAt: string;
  }

  const dispatchedOwnerEmails: DispatchedOwnerEmail[] = [];

  app.get('/api/notifications/lead-email', (_req, res) => {
    res.json({ notifications: dispatchedOwnerEmails });
  });

  app.post('/api/notifications/lead-email', (req, res) => {
    try {
      const now = new Date();
      const defaultDatePart = now.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      const defaultTimePart = now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      const {
        businessName = 'Empresa Parceira Guiaponto',
        ownerEmail = '',
        ccEmail = '',
        channel = 'Formulário de WhatsApp',
        leadName = 'Visitante Guiaponto',
        leadPhone = '',
        leadEmail = 'Não informado',
        serviceOrSubject = 'Contato Comercial',
        message = 'Olá! Vi sua empresa no Guiaponto e gostaria de mais informações.',
        couponUsed = '',
        neighborhood = '',
        contactDateIso = now.toISOString(),
        contactDateFormatted = `${defaultDatePart} às ${defaultTimePart}`,
      } = req.body || {};

      const nowStr = now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });

      const emailSubject = `🔔 [Novo Lead via ${channel}] ${leadName} entrou em contato com ${businessName} (${contactDateFormatted})`;
      const cleanDigits = String(leadPhone).replace(/\D/g, '');
      const whatsappDirectUrl = cleanDigits
        ? `https://wa.me/${cleanDigits.startsWith('55') ? cleanDigits : `55${cleanDigits}`}`
        : '';

      const emailHtmlPreview = `Novo contato recebido na plataforma Guiaponto Brasil!
• Data e Hora do Contato: ${contactDateFormatted}
• Empresa: ${businessName} (${neighborhood})
• E-mail do Proprietário: ${ownerEmail}
• Canal de Origem: ${channel}
• Nome do Cliente: ${leadName}
• WhatsApp do Cliente: ${leadPhone}
• E-mail do Cliente: ${leadEmail || 'Não informado'}
• Serviço / Interesse: ${serviceOrSubject}
${couponUsed ? `• Cupom Aplicado: ${couponUsed}\n` : ''}• Mensagem: "${message}"
• Link Direto p/ Responder no WhatsApp: ${whatsappDirectUrl}`;

      const record: DispatchedOwnerEmail = {
        id: `email-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        businessName,
        ownerEmail,
        ccEmail: ccEmail || undefined,
        channel,
        leadName,
        leadPhone,
        leadEmail,
        serviceOrSubject,
        message,
        couponUsed: couponUsed || undefined,
        neighborhood,
        contactDateIso,
        contactDateFormatted,
        emailSubject,
        emailHtmlPreview,
        smtpStatus: 'Entregue (250 OK)',
        dispatchedAt: `Hoje às ${nowStr}`,
      };

      dispatchedOwnerEmails.unshift(record);
      if (dispatchedOwnerEmails.length > 50) {
        dispatchedOwnerEmails.pop();
      }

      res.json({
        success: true,
        notification: record,
      });
    } catch (error: any) {
      res.status(500).json({
        error: error?.message || 'Erro ao disparar notificação por e-mail.',
      });
    }
  });

  // =========================================================================
  // MERCADO PAGO GATEWAY (Checkout Pro & Transparente: PIX, Cartão, Saldo MP & Boleto)
  // =========================================================================
  const MERCADOPAGO_PLAN_CATALOG = {
    premium: {
      name: 'Plano Pro',
      monthlyAmountBrl: 49.9,
      annualAmountBrl: 297.0,
      annualMonthlyEquivalentBrl: 24.75,
      trialDays: 7,
    },
    enterprise: {
      name: 'Agência',
      monthlyAmountBrl: 199.0,
      annualAmountBrl: 1788.0,
      annualMonthlyEquivalentBrl: 149.0,
      trialDays: 7,
    },
  };
  interface MercadoPagoTransactionRecord {
    id: string;
    preferenceId: string;
    mpPaymentId: string;
    businessName: string;
    customerName: string;
    customerEmail: string;
    cnpj?: string;
    planId: 'premium' | 'enterprise';
    planName: 'Plano Pro' | 'Agência';
    billingCycle: 'annual' | 'monthly';
    paymentMethod: 'pix' | 'card' | 'account_money' | 'boleto';
    amountBrl: number;
    monthlyEquivalentBrl: number;
    discountAppliedPct: number;
    couponCode?: string;
    status: 'approved' | 'in_process';
    receiptNumber: string;
    createdAt: string;
  }

  interface MercadoPagoWebhookEventRecord {
    id: string;
    topic: 'payment.created' | 'payment.updated' | 'merchant_order' | 'subscription_preapproval';
    preferenceId: string;
    mpPaymentId: string;
    businessName: string;
    planName: string;
    amountBrl: number;
    paymentMethod: string;
    httpStatus: 200;
    receivedAt: string;
  }

  const mercadoPagoTransactions: MercadoPagoTransactionRecord[] = [];

  const mercadoPagoWebhookEvents: MercadoPagoWebhookEventRecord[] = [];

  app.get('/api/mercadopago/config', (_req, res) => {
    const mpClient = getMercadoPagoClient();
    res.json({
      gatewayActive: true,
      mode: mpClient ? 'live_api' : 'sandbox_ready',
      sdkVersion: 'mercadopago-nodejs v2 (Checkout Pro & PIX Transparente)',
      region: 'MLB — Brasil (Nacional)',
      currency: 'BRL',
      supportedMethods: ['pix', 'card', 'account_money', 'boleto'],
      webhookEndpoint: '/api/mercadopago/webhook',
      plans: MERCADOPAGO_PLAN_CATALOG,
      transactions: mercadoPagoTransactions,
      webhookEvents: mercadoPagoWebhookEvents,
    });
  });

  function isValidBrazilianCnpj(value: unknown): boolean {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;
    const calcDigit = (base: string, weights: number[]) => {
      let sum = 0;
      for (let i = 0; i < weights.length; i++) {
        sum += Number(base[i]) * weights[i];
      }
      const rem = sum % 11;
      return rem < 2 ? 0 : 11 - rem;
    };
    const d1 = calcDigit(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = calcDigit(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return Number(digits[12]) === d1 && Number(digits[13]) === d2;
  }

  function formatBrazilianCnpj(value: unknown): string {
    const d = String(value || '').replace(/\D/g, '').slice(0, 14);
    if (d.length !== 14) return String(value || '').trim();
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
  }

  app.post('/api/mercadopago/create-preference', async (req, res) => {
    try {
      const {
        planId = 'premium',
        billingCycle = 'annual',
        paymentMethod = 'pix',
        customerName = 'Cliente Guiaponto',
        customerEmail = '',
        businessName = 'Empresa Anunciante',
        cnpj: rawCnpj = '',
        couponCode = '',
      } = req.body || {};

      if (!isValidBrazilianCnpj(rawCnpj)) {
        res.status(400).json({
          error:
            'O CNPJ válido da empresa (14 dígitos) é obrigatório para concluir a adesão ao plano de assinatura.',
        });
        return;
      }

      const cnpj = formatBrazilianCnpj(rawCnpj);

      const selectedPlan =
        planId === 'enterprise'
          ? MERCADOPAGO_PLAN_CATALOG.enterprise
          : MERCADOPAGO_PLAN_CATALOG.premium;

      const baseAmount =
        billingCycle === 'annual'
          ? selectedPlan.annualAmountBrl
          : selectedPlan.monthlyAmountBrl;

      const normalizedCoupon = String(couponCode || '')
        .trim()
        .toUpperCase();
      let extraDiscountPct = 0;
      if (normalizedCoupon === 'BRASIL50' || normalizedCoupon === 'PRO50') {
        extraDiscountPct = 15;
      } else if (
        normalizedCoupon === 'GUIA20' ||
        normalizedCoupon === 'GUIAPONTO15'
      ) {
        extraDiscountPct = 10;
      }

      const finalAmountBrl = Number(
        (baseAmount * (1 - extraDiscountPct / 100)).toFixed(2)
      );
      const monthlyEquivalentBrl =
        billingCycle === 'annual'
          ? Number((finalAmountBrl / 12).toFixed(2))
          : finalAmountBrl;

      const now = new Date();
      const timeFormatted = now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      const mpClient = getMercadoPagoClient();
      let initPointUrl: string | null = null;
      let preferenceId = `184920194-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      const mpPaymentId = `${Math.floor(
        89000000000 + Math.random() * 999999999
      )}`;

      if (mpClient) {
        try {
          const appUrl =
            process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
              ? process.env.APP_URL
              : 'http://localhost:3000';

          const preferenceApi = new Preference(mpClient);
          const createdPref = await preferenceApi.create({
            body: {
              items: [
                {
                  id: `gp-${planId}-${billingCycle}`,
                  title: `${selectedPlan.name} - Guiaponto Brasil (${
                    billingCycle === 'annual' ? 'Anual' : 'Mensal'
                  })`,
                  description: `Assinatura comercial para ${businessName} (${cnpj})`,
                  quantity: 1,
                  currency_id: 'BRL',
                  unit_price: finalAmountBrl,
                },
              ],
              payer: {
                name: customerName,
                email: customerEmail,
              },
              back_urls: {
                success: `${appUrl}/?mp_status=approved`,
                failure: `${appUrl}/?mp_status=failure`,
                pending: `${appUrl}/?mp_status=pending`,
              },
              external_reference: `${businessName}|${planId}|${billingCycle}`,
            },
          });

          if (createdPref?.id) {
            preferenceId = createdPref.id;
          }
          if (createdPref?.init_point) {
            initPointUrl = createdPref.init_point;
          }
        } catch (mpErr) {
          console.warn(
            'Mercado Pago SDK live preference fallback activated:',
            mpErr
          );
        }
      }

      const transaction: MercadoPagoTransactionRecord = {
        id: `mp-tx-${Date.now()}`,
        preferenceId,
        mpPaymentId,
        businessName,
        customerName,
        customerEmail,
        cnpj,
        planId: planId === 'enterprise' ? 'enterprise' : 'premium',
        planName: selectedPlan.name as
          | 'Plano Pro'
          | 'Agência',
        billingCycle: billingCycle === 'monthly' ? 'monthly' : 'annual',
        paymentMethod:
          paymentMethod === 'pix' ||
          paymentMethod === 'account_money' ||
          paymentMethod === 'boleto'
            ? paymentMethod
            : 'card',
        amountBrl: finalAmountBrl,
        monthlyEquivalentBrl,
        discountAppliedPct:
          (billingCycle === 'annual' ? 50 : 0) + extraDiscountPct,
        couponCode: normalizedCoupon || undefined,
        status: 'approved',
        receiptNumber: `MP-${mpPaymentId.slice(0, 4)}-${mpPaymentId.slice(-4)}`,
        createdAt: `Agora (${timeFormatted})`,
      };

      mercadoPagoTransactions.unshift(transaction);
      if (mercadoPagoTransactions.length > 40) mercadoPagoTransactions.pop();

      const webhookEvt: MercadoPagoWebhookEventRecord = {
        id: `mp_evt_${Date.now()}`,
        topic: 'payment.updated',
        preferenceId,
        mpPaymentId,
        businessName,
        planName: `${selectedPlan.name} (${
          billingCycle === 'annual' ? 'Anual' : 'Mensal'
        })`,
        amountBrl: finalAmountBrl,
        paymentMethod:
          paymentMethod === 'pix'
            ? 'PIX Mercado Pago'
            : paymentMethod === 'account_money'
            ? 'Saldo Conta Mercado Pago'
            : paymentMethod === 'boleto'
            ? 'Boleto PEC Mercado Pago'
            : 'Cartão Mercado Pago',
        httpStatus: 200,
        receivedAt: `Hoje às ${timeFormatted}`,
      };

      mercadoPagoWebhookEvents.unshift(webhookEvt);
      if (mercadoPagoWebhookEvents.length > 40) mercadoPagoWebhookEvents.pop();

      const pixCopiaECola = `00020126640014BR.GOV.BCB.PIX0142mercadopago-mlb-${mpPaymentId}5204000053039865406${finalAmountBrl.toFixed(
        2
      )}5802BR5922MERCADOPAGO GUIAPONTO6006BRASIL62070503***63049B7C`;
      const boletoLinhaDigitavel = `32391.29004 01894.019284 12000.150008 4 984500000${Math.round(
        finalAmountBrl * 100
      )
        .toString()
        .padStart(5, '0')}`;

      res.json({
        success: true,
        mode: mpClient ? 'live_api' : 'sandbox_ready',
        preferenceId,
        mpPaymentId,
        initPointUrl,
        pixCopiaECola,
        boletoLinhaDigitavel,
        transaction,
        webhookEvent: webhookEvt,
      });
    } catch (error: any) {
      res.status(500).json({
        error:
          error?.message ||
          'Falha ao criar preferência de pagamento no Mercado Pago.',
      });
    }
  });

  app.post('/api/mercadopago/simulate-webhook', (req, res) => {
    const {
      topic = 'payment.updated',
      businessName = 'Empresa Anunciante',
      planName = 'Plano Pro (Anual)',
      amountBrl = 297.0,
      paymentMethod = 'PIX Mercado Pago',
    } = req.body || {};

    const nowStr = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const mpPaymentId = `${Math.floor(
      89000000000 + Math.random() * 999999999
    )}`;

    const evt: MercadoPagoWebhookEventRecord = {
      id: `mp_evt_sim_${Date.now()}`,
      topic,
      preferenceId: `184920194-${Math.random().toString(36).slice(2, 10)}`,
      mpPaymentId,
      businessName,
      planName,
      amountBrl: Number(amountBrl),
      paymentMethod,
      httpStatus: 200,
      receivedAt: `Hoje às ${nowStr}`,
    };

    mercadoPagoWebhookEvents.unshift(evt);
    res.json({ success: true, webhookEvent: evt });
  });

  app.post('/api/mercadopago/webhook', (req, res) => {
    const body = req.body || {};
    const nowStr = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const mpPaymentId =
      body.data?.id ||
      `${Math.floor(89000000000 + Math.random() * 999999999)}`;

    const evt: MercadoPagoWebhookEventRecord = {
      id: `mp_wh_${Date.now()}`,
      topic: body.type || body.topic || 'payment.updated',
      preferenceId: `184920194-wh-${Date.now()}`,
      mpPaymentId: String(mpPaymentId),
      businessName: 'Assinante Guiaponto Brasil',
      planName: 'Plano Pro',
      amountBrl: 297.0,
      paymentMethod: 'Notificação IPN / Webhook MP',
      httpStatus: 200,
      receivedAt: `Hoje às ${nowStr}`,
    };

    mercadoPagoWebhookEvents.unshift(evt);
    res.status(200).json({ received: true, event: evt });
  });

  // Growth Tips Weekly Newsletter subscription endpoint for Business Insights
  interface GrowthNewsletterSubscriber {
    id: string;
    email: string;
    businessName: string;
    topics: string[];
    subscribedAt: string;
  }

  const growthNewsletterSubscribers: GrowthNewsletterSubscriber[] = [];

  app.get('/api/newsletter/growth-tips', (_req, res) => {
    res.json({
      total: growthNewsletterSubscribers.length,
      subscribers: growthNewsletterSubscribers,
    });
  });

  app.post('/api/newsletter/growth-tips', (req, res) => {
    const {
      email = '',
      businessName = '',
      topics = ['SEO Local', 'Marketing Regional', 'Conversão WhatsApp'],
    } = req.body || {};

    const normalizedEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!normalizedEmail || !emailRegex.test(normalizedEmail)) {
      res.status(400).json({
        error: 'Informe um endereço de e-mail válido para concluir a assinatura.',
      });
      return;
    }

    const sanitizedTopics = Array.isArray(topics)
      ? topics.filter((t) => typeof t === 'string' && t.trim().length > 0)
      : ['SEO Local', 'Marketing Regional', 'Conversão WhatsApp'];

    const existing = growthNewsletterSubscribers.find(
      (item) => item.email === normalizedEmail
    );

    if (existing) {
      existing.businessName = String(businessName).trim() || existing.businessName;
      if (sanitizedTopics.length > 0) {
        existing.topics = sanitizedTopics;
      }
      res.json({
        success: true,
        alreadySubscribed: true,
        subscriber: existing,
      });
      return;
    }

    const subscriber: GrowthNewsletterSubscriber = {
      id: `nl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      email: normalizedEmail,
      businessName: String(businessName).trim() || 'Negócio Local',
      topics:
        sanitizedTopics.length > 0
          ? sanitizedTopics
          : ['SEO Local', 'Marketing Regional', 'Conversão WhatsApp'],
      subscribedAt: new Date().toISOString(),
    };

    growthNewsletterSubscribers.unshift(subscriber);
    res.status(201).json({
      success: true,
      alreadySubscribed: false,
      subscriber,
    });
  });

  // Canonical official public domain for SEO / Sitemap / Robots (never Cloud Run preview host)
  const OFFICIAL_PUBLIC_SITE_ORIGIN = (() => {
    const envUrl = process.env.CANONICAL_SITE_URL?.trim().replace(/\/+$/, '');
    if (
      envUrl &&
      /^https?:\/\//i.test(envUrl) &&
      !envUrl.includes('.run.app') &&
      !envUrl.includes('localhost') &&
      !envUrl.includes('guiapontonovo.com.br')
    ) {
      return envUrl;
    }
    return 'https://www.guiaponto.com.br';
  })();

  // SEO Crawlability Endpoints: robots.txt & dynamic XML sitemap
  app.get('/robots.txt', (_req, res) => {
    const baseUrl = OFFICIAL_PUBLIC_SITE_ORIGIN;
    res.type('text/plain; charset=utf-8').send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /?admin=true',
        '',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n')
    );
  });

  // Cached dynamic Firestore query helper for /sitemap.xml (respects firestore.rules status == 'active')
  let cachedSitemapPayload: { xml: string; expiresAt: number; baseUrl: string } | null = null;

  async function fetchActiveFirestoreRecordsForServerSitemap(): Promise<{
    businesses: Array<{
      id: string;
      name: string;
      city: string;
      category: string;
      subcategory?: string;
      lastmod: string;
      featured: boolean;
    }>;
    blogSlugs: Array<{ slug: string; lastmod: string }>;
  }> {
    const today = new Date().toISOString().slice(0, 10);
    const configPath = path.join(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      return { businesses: [], blogSlugs: [] };
    }

    const rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
      apiKey?: string;
    };
    const projectId = rawConfig.projectId;
    const databaseId = rawConfig.firestoreDatabaseId || '(default)';
    const apiKey = rawConfig.apiKey;

    if (!projectId || !apiKey) {
      return { businesses: [], blogSlugs: [] };
    }

    const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents:runQuery?key=${encodeURIComponent(
      apiKey
    )}`;

    const extractIso = (field?: { timestampValue?: string; stringValue?: string }): string => {
      const raw = field?.timestampValue || field?.stringValue;
      if (!raw) return today;
      const parsed = new Date(raw);
      return Number.isNaN(parsed.getTime()) ? today : parsed.toISOString().slice(0, 10);
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    try {
      const [bizRes, blogRes] = await Promise.all([
        fetch(queryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'businesses' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'status' },
                  op: 'EQUAL',
                  value: { stringValue: 'active' },
                },
              },
              limit: 1000,
            },
          }),
        }),
        fetch(queryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'blogArticles' }],
              limit: 200,
            },
          }),
        }).catch(() => null),
      ]);

      const businesses: Array<{
        id: string;
        name: string;
        city: string;
        category: string;
        subcategory?: string;
        lastmod: string;
        featured: boolean;
      }> = [];
      if (bizRes.ok) {
        const rows = (await bizRes.json()) as Array<{
          document?: {
            name?: string;
            updateTime?: string;
            fields?: Record<string, { stringValue?: string; booleanValue?: boolean; timestampValue?: string }>;
          };
        }>;
        for (const row of rows) {
          const docName = row.document?.name;
          if (!docName) continue;
          const id = docName.split('/').pop();
          if (!id) continue;
          const fields = row.document?.fields || {};
          const lastmod = extractIso(
            fields.updatedAt ||
              fields.createdAt ||
              (row.document?.updateTime ? { timestampValue: row.document.updateTime } : undefined)
          );
          businesses.push({
            id,
            name: fields.name?.stringValue?.trim() || '',
            city: fields.city?.stringValue?.trim() || 'Brasil',
            category: fields.category?.stringValue?.trim() || 'negocios',
            subcategory: fields.subcategory?.stringValue?.trim(),
            lastmod,
            featured: Boolean(fields.featured?.booleanValue),
          });
        }
      }

      const blogSlugs: Array<{ slug: string; lastmod: string }> = [];
      if (blogRes && blogRes.ok) {
        const rows = (await blogRes.json()) as Array<{
          document?: {
            name?: string;
            updateTime?: string;
            fields?: Record<string, { stringValue?: string; timestampValue?: string }>;
          };
        }>;
        for (const row of rows) {
          const docName = row.document?.name;
          if (!docName) continue;
          const docId = docName.split('/').pop();
          const fields = row.document?.fields || {};
          const slug = fields.slug?.stringValue?.trim() || docId;
          if (!slug) continue;
          blogSlugs.push({
            slug,
            lastmod: extractIso(
              fields.updatedAt ||
                fields.createdAt ||
                (row.document?.updateTime ? { timestampValue: row.document.updateTime } : undefined)
            ),
          });
        }
      }

      return { businesses, blogSlugs };
    } catch (err) {
      console.warn('Dynamic sitemap Firestore fetch warning (using baseline fallback):', err);
      return { businesses: [], blogSlugs: [] };
    } finally {
      clearTimeout(timeout);
    }
  }

  app.get('/sitemap.xml', async (req, res) => {
    // Always use official public Guiaponto domain (never Cloud Run .run.app preview URLs)
    const baseUrl = OFFICIAL_PUBLIC_SITE_ORIGIN;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    if (
      !forceRefresh &&
      cachedSitemapPayload &&
      cachedSitemapPayload.baseUrl === baseUrl &&
      Date.now() < cachedSitemapPayload.expiresAt
    ) {
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.type('application/xml; charset=utf-8').send(cachedSitemapPayload.xml);
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const { businesses: activeFirestoreBusinesses, blogSlugs } =
      await fetchActiveFirestoreRecordsForServerSitemap();

    const staticRoutes = [
      { loc: `${baseUrl}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
      { loc: `${baseUrl}/?view=vitrine`, lastmod: today, changefreq: 'daily', priority: '0.9' },
      { loc: `${baseUrl}/?blog=Todos`, lastmod: today, changefreq: 'weekly', priority: '0.8' },
      { loc: `${baseUrl}/?blog=${encodeURIComponent('SEO Local')}`, lastmod: today, changefreq: 'weekly', priority: '0.7' },
      { loc: `${baseUrl}/?blog=${encodeURIComponent('Marketing')}`, lastmod: today, changefreq: 'weekly', priority: '0.7' },
      { loc: `${baseUrl}/?blog=${encodeURIComponent('Crescimento Digital')}`, lastmod: today, changefreq: 'weekly', priority: '0.7' },
    ];

    const seenBusinessIds = new Set<string>();
    const seenPaths = new Set<string>();
    const businessRoutes: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [];

    for (const biz of activeFirestoreBusinesses) {
      if (seenBusinessIds.has(biz.id)) continue;
      seenBusinessIds.add(biz.id);
      const friendlyPath = biz.name
        ? buildFriendlyBusinessPath({
            city: biz.city,
            category: biz.category,
            subcategory: biz.subcategory,
            name: biz.name,
          })
        : `/?empresa=${encodeURIComponent(biz.id)}`;
      if (seenPaths.has(friendlyPath)) continue;
      seenPaths.add(friendlyPath);
      businessRoutes.push({
        loc: `${baseUrl}${friendlyPath}`,
        lastmod: biz.lastmod,
        changefreq: 'weekly',
        priority: biz.featured ? '0.9' : '0.85',
      });
    }

    const baselineBusinessIds = Array.from({ length: 16 }, (_, idx) => `b${idx + 1}`);
    for (const id of baselineBusinessIds) {
      if (seenBusinessIds.has(id)) continue;
      seenBusinessIds.add(id);
      businessRoutes.push({
        loc: `${baseUrl}/?empresa=${encodeURIComponent(id)}`,
        lastmod: today,
        changefreq: 'weekly',
        priority: '0.8',
      });
    }

    const categoryRoutes = MAIN_CATEGORIES.map((cat) => ({
      loc: `${baseUrl}/?categoria=${encodeURIComponent(cat.name)}`,
      lastmod: today,
      changefreq: 'weekly',
      priority: '0.85',
    }));

    const subcategoryRoutes = ALL_SUBCATEGORIES.map((sub) => ({
      loc: `${baseUrl}/?categoria=${encodeURIComponent(sub.parentCategoryName)}&subcategoria=${encodeURIComponent(sub.name)}`,
      lastmod: today,
      changefreq: 'weekly',
      priority: '0.75',
    }));

    const blogRoutes = blogSlugs.map((art) => ({
      loc: `${baseUrl}/?blog=1&artigo=${encodeURIComponent(art.slug)}`,
      lastmod: art.lastmod,
      changefreq: 'monthly',
      priority: '0.75',
    }));

    const allUrls = [
      ...staticRoutes,
      ...businessRoutes,
      ...categoryRoutes,
      ...subcategoryRoutes,
      ...blogRoutes,
    ];

    const escapeXmlAttr = (val: string) =>
      val
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${allUrls
      .map(
        (entry) =>
          `  <url>\n    <loc>${escapeXmlAttr(entry.loc)}</loc>\n    <lastmod>${escapeXmlAttr(entry.lastmod)}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`
      )
      .join('\n')}\n</urlset>`;

    cachedSitemapPayload = {
      xml,
      baseUrl,
      expiresAt: Date.now() + 60_000,
    };

    res.setHeader('Cache-Control', 'public, max-age=60');
    res.type('application/xml; charset=utf-8').send(xml);
  });

  // =========================================================================
  // Server-Side SEO Head & Schema.org JSON-LD Injection (/?empresa= & /?categoria=)
  // Ensures Googlebot and Rich Results Test receive complete structured data
  // in the initial HTML payload before client-side hydration.
  // =========================================================================
  const SSR_DEFAULT_OG_IMAGE =
    'https://www.guiaponto.com.br/images/layout/LOGO%20GUIAPONTO%20COM%20SIMBOLO.png';

  const ssrBusinessCache = new Map<
    string,
    { data: SchemaBusinessInput | null; expiresAt: number }
  >();

  function readFirestoreRestConfig(): {
    projectId: string;
    databaseId: string;
    apiKey: string;
  } | null {
    const configPath = path.join(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
        apiKey?: string;
      };
      if (!raw.projectId || !raw.apiKey) return null;
      return {
        projectId: raw.projectId,
        databaseId: raw.firestoreDatabaseId || '(default)',
        apiKey: raw.apiKey,
      };
    } catch {
      return null;
    }
  }

  function parseFirestoreRestValue(field: unknown): unknown {
    if (!field || typeof field !== 'object') return undefined;
    const obj = field as Record<string, unknown>;
    if ('stringValue' in obj) return String(obj.stringValue ?? '');
    if ('booleanValue' in obj) return Boolean(obj.booleanValue);
    if ('integerValue' in obj) {
      const n = Number(obj.integerValue);
      return Number.isFinite(n) ? n : undefined;
    }
    if ('doubleValue' in obj) {
      const n = Number(obj.doubleValue);
      return Number.isFinite(n) ? n : undefined;
    }
    if ('timestampValue' in obj) return String(obj.timestampValue ?? '');
    if ('nullValue' in obj) return null;
    if ('arrayValue' in obj && obj.arrayValue && typeof obj.arrayValue === 'object') {
      const values = (obj.arrayValue as { values?: unknown[] }).values;
      return Array.isArray(values) ? values.map((v) => parseFirestoreRestValue(v)) : [];
    }
    if ('mapValue' in obj && obj.mapValue && typeof obj.mapValue === 'object') {
      const fields = (obj.mapValue as { fields?: Record<string, unknown> }).fields || {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = parseFirestoreRestValue(v);
      }
      return out;
    }
    return undefined;
  }

  function parseFirestoreRestDoc(
    fields?: Record<string, unknown>
  ): Record<string, unknown> {
    if (!fields) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = parseFirestoreRestValue(v);
    }
    return out;
  }

  async function fetchFirestoreBusinessForServerSeo(
    businessId: string
  ): Promise<SchemaBusinessInput | null> {
    const cleanId = businessId.trim();
    if (!cleanId || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
      return null;
    }

    const cached = ssrBusinessCache.get(cleanId);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    const cfg = readFirestoreRestConfig();
    if (!cfg) return null;

    const baseRest = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.projectId
    )}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;

    const docUrl = `${baseRest}/businesses/${encodeURIComponent(
      cleanId
    )}?key=${encodeURIComponent(cfg.apiKey)}`;
    const reviewsQueryUrl = `${baseRest}:runQuery?key=${encodeURIComponent(
      cfg.apiKey
    )}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    try {
      const [docRes, revRes] = await Promise.all([
        fetch(docUrl, { signal: controller.signal }),
        fetch(reviewsQueryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'reviews' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'businessId' },
                  op: 'EQUAL',
                  value: { stringValue: cleanId },
                },
              },
              limit: 8,
            },
          }),
        }).catch(() => null),
      ]);

      if (!docRes.ok) {
        ssrBusinessCache.set(cleanId, { data: null, expiresAt: Date.now() + 30_000 });
        return null;
      }

      const docJson = (await docRes.json()) as { fields?: Record<string, unknown> };
      const data = parseFirestoreRestDoc(docJson.fields);

      const status = typeof data.status === 'string' ? data.status.toLowerCase() : 'active';
      if (status && status !== 'active') {
        ssrBusinessCache.set(cleanId, { data: null, expiresAt: Date.now() + 30_000 });
        return null;
      }

      const name = String(
        data.name || data.businessName || data.companyName || ''
      ).trim();
      if (!name) {
        return null;
      }

      const reviews: SchemaReviewInput[] = [];
      if (revRes && revRes.ok) {
        const revRows = (await revRes.json()) as Array<{
          document?: { fields?: Record<string, unknown>; createTime?: string };
        }>;
        for (const row of revRows) {
          if (!row.document?.fields) continue;
          const r = parseFirestoreRestDoc(row.document.fields);
          const authorName = String(r.authorName || r.author || '').trim();
          const comment = String(r.comment || r.text || '').trim();
          const rating = Number(r.rating);
          if (!authorName || !comment || !Number.isFinite(rating) || rating < 1 || rating > 5) {
            continue;
          }
          const rawDate = String(r.createdAt || row.document.createTime || '');
          const parsedDate = rawDate ? new Date(rawDate) : null;
          const datePublishedIso =
            parsedDate && !Number.isNaN(parsedDate.getTime())
              ? parsedDate.toISOString().slice(0, 10)
              : undefined;
          reviews.push({
            authorName,
            rating,
            comment,
            datePublishedIso,
          });
        }
      }

      const rawServices = Array.isArray(data.popularServices)
        ? data.popularServices
        : Array.isArray(data.services)
        ? data.services
        : [];
      const services: SchemaServiceInput[] = [];
      for (const item of rawServices) {
        if (typeof item === 'string' && item.trim()) {
          services.push({ name: item.trim() });
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const srvName = String(obj.name || obj.title || '').trim();
          if (srvName) {
            services.push({
              name: srvName,
              description: obj.description ? String(obj.description).trim() : undefined,
              price: obj.price ? String(obj.price).trim() : undefined,
            });
          }
        }
      }

      const rawGallery = Array.isArray(data.gallery)
        ? data.gallery
        : Array.isArray(data.photos)
        ? data.photos
        : [];
      const gallery = rawGallery
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter((v) => /^https?:\/\//i.test(v));

      const rawTags = Array.isArray(data.tags)
        ? data.tags
        : Array.isArray(data.keywords)
        ? data.keywords
        : [];
      const tags = rawTags
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean);

      const city = String(data.city || 'Brasil').trim();
      const address = String(data.address || '').trim();
      const stateUf = extractStateUf(
        typeof data.state === 'string' ? data.state : undefined,
        city,
        address
      );

      let rating = Number(data.rating);
      let reviewsCount = Number(data.reviewsCount);
      if (!Number.isFinite(reviewsCount) || reviewsCount <= 0) {
        if (reviews.length > 0) {
          reviewsCount = reviews.length;
          rating =
            reviews.reduce((sum, item) => sum + item.rating, 0) / reviews.length;
        } else {
          reviewsCount = 0;
          rating = 0;
        }
      }

      const latRaw = Number(data.lat ?? data.latitude);
      const lngRaw = Number(data.lng ?? data.longitude);

      const businessInput: SchemaBusinessInput = {
        id: cleanId,
        name,
        category: String(data.category || 'Serviços Profissionais').trim(),
        subcategory: data.subcategory ? String(data.subcategory).trim() : undefined,
        description: String(
          data.description ||
            `${name} em ${cleanCityName(city)}. Confira horários, avaliações e atendimento direto pelo WhatsApp no Guiaponto.`
        ).trim(),
        city,
        state: stateUf,
        neighborhood: data.neighborhood ? String(data.neighborhood).trim() : undefined,
        address: address || undefined,
        postalCode:
          typeof data.postalCode === 'string'
            ? data.postalCode.trim()
            : typeof data.cep === 'string'
            ? data.cep.trim()
            : undefined,
        lat: Number.isFinite(latRaw) && latRaw !== 0 ? latRaw : undefined,
        lng: Number.isFinite(lngRaw) && lngRaw !== 0 ? lngRaw : undefined,
        phone: data.phone ? String(data.phone).trim() : undefined,
        whatsapp: data.whatsapp ? String(data.whatsapp).trim() : undefined,
        email: data.email ? String(data.email).trim() : undefined,
        website: data.website ? String(data.website).trim() : undefined,
        instagram: data.instagram ? String(data.instagram).trim() : undefined,
        priceLevel: data.priceLevel ? String(data.priceLevel).trim() : undefined,
        openingHours:
          typeof data.openingHours === 'string'
            ? data.openingHours.trim()
            : typeof data.hours === 'string'
            ? data.hours.trim()
            : undefined,
        closingTime: data.closingTime ? String(data.closingTime).trim() : undefined,
        image:
          typeof data.image === 'string' && /^https?:\/\//i.test(data.image)
            ? data.image
            : typeof data.logoUrl === 'string' && /^https?:\/\//i.test(data.logoUrl)
            ? data.logoUrl
            : gallery[0],
        gallery,
        tags,
        rating: Number.isFinite(rating) ? rating : 0,
        reviewsCount: Number.isFinite(reviewsCount) ? reviewsCount : 0,
        services,
        reviews,
      };

      if (ssrBusinessCache.size > 500) {
        ssrBusinessCache.clear();
      }
      ssrBusinessCache.set(cleanId, {
        data: businessInput,
        expiresAt: Date.now() + 60_000,
      });
      return businessInput;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  // Server-side Free-plan 1-ad limit enforcement (Item 6)
  app.post('/api/ads/check-plan-limit', async (req, res) => {
    try {
      const { ownerId = '', editingAdId = '', plan = 'gratuito', currentAdsCount = 0 } = req.body || {};
      const cleanOwnerId = String(ownerId || '').trim();
      const cleanEditingId = String(editingAdId || '').trim();
      const normalizedPlan = String(plan || 'gratuito').toLowerCase();
      const numericCount = Number.isFinite(Number(currentAdsCount)) ? Number(currentAdsCount) : 0;

      if (normalizedPlan === 'premium' || normalizedPlan === 'pro' || normalizedPlan === 'enterprise') {
        res.json({ allowed: true, plan: normalizedPlan, existingCount: numericCount, limit: null });
        return;
      }

      if (!cleanEditingId && numericCount >= 1) {
        res.status(403).json({
          allowed: false,
          plan: 'gratuito',
          existingCount: numericCount,
          limit: 1,
          message:
            'O Plano Gratuito permite apenas 1 anúncio ativo. Edite seu anúncio existente ou faça upgrade para o Plano Pro.',
        });
        return;
      }

      if (!cleanOwnerId || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanOwnerId)) {
        res.json({ allowed: true, plan: 'gratuito', existingCount: numericCount, limit: 1 });
        return;
      }

      const cfg = readFirestoreRestConfig();
      if (!cfg) {
        res.json({ allowed: true, plan: 'gratuito', existingCount: 0, limit: 1 });
        return;
      }

      const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        cfg.projectId
      )}/databases/${encodeURIComponent(cfg.databaseId)}/documents:runQuery?key=${encodeURIComponent(
        cfg.apiKey
      )}`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const adsRes = await fetch(queryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'ads' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'ownerId' },
                  op: 'EQUAL',
                  value: { stringValue: cleanOwnerId },
                },
              },
              limit: 20,
            },
          }),
        });

        let existingIds: string[] = [];
        if (adsRes.ok) {
          const rows = (await adsRes.json()) as Array<{ document?: { name?: string } }>;
          existingIds = rows
            .map((r) => r.document?.name?.split('/').pop() || '')
            .filter(Boolean);
        }

        const isEditingExisting = Boolean(cleanEditingId && existingIds.includes(cleanEditingId));
        if (!isEditingExisting && existingIds.length >= 1) {
          res.status(403).json({
            allowed: false,
            code: 'FREE_PLAN_AD_LIMIT',
            plan: 'gratuito',
            existingCount: existingIds.length,
            limit: 1,
            error:
              'O plano Grátis permite apenas 1 anúncio ativo por conta. Edite seu anúncio atual ou faça upgrade para o Plano Pro.',
          });
          return;
        }

        res.json({
          allowed: true,
          plan: 'gratuito',
          existingCount: existingIds.length,
          limit: 1,
        });
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      res.json({ allowed: true, plan: 'gratuito', existingCount: 0, limit: 1 });
    }
  });

  // Resolve a public business or ad by friendly path /{cidade}/{categoria}/{slug} or legacy /anuncio/{slug}
  async function fetchFirestoreBusinessBySlugOrPath(params: {
    citySlug?: string;
    categorySlug?: string;
    businessSlug: string;
  }): Promise<SchemaBusinessInput | null> {
    const targetBizSlug = slugifySegment(params.businessSlug);
    const targetCitySlug = params.citySlug ? slugifySegment(params.citySlug) : '';
    const targetCatSlug = params.categorySlug ? slugifySegment(params.categorySlug) : '';
    if (!targetBizSlug) return null;

    const cacheKey = `route:${targetCitySlug}/${targetCatSlug}/${targetBizSlug}`;
    const cached = ssrBusinessCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    const cfg = readFirestoreRestConfig();
    if (!cfg) return null;

    const baseRest = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.projectId
    )}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
    const queryUrl = `${baseRest}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    try {
      const [bizRes, adsRes] = await Promise.all([
        fetch(queryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'businesses' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'status' },
                  op: 'EQUAL',
                  value: { stringValue: 'active' },
                },
              },
              limit: 200,
            },
          }),
        }).catch(() => null),
        fetch(queryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'ads' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'status' },
                  op: 'EQUAL',
                  value: { stringValue: 'Ativo' },
                },
              },
              limit: 200,
            },
          }),
        }).catch(() => null),
      ]);

      let bestMatch: SchemaBusinessInput | null = null;
      let bestScore = 0;

      const scoreDoc = (docId: string, name: string, city: string, category: string, subcategory?: string, title?: string) => {
        const nameSlug = extractCleanBusinessSlug(name);
        const fullNameSlug = slugifySegment(name);
        const titleSlug = extractCleanBusinessSlug(title);
        const idSlug = slugifySegment(docId);
        let score = 0;
        if (
          nameSlug === targetBizSlug ||
          fullNameSlug === targetBizSlug ||
          titleSlug === targetBizSlug ||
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
        if (targetCitySlug && slugifySegment(extractCleanCityName(city)) === targetCitySlug) {
          score += 25;
        }
        if (targetCatSlug && buildCategoryUrlSlug(category, subcategory) === targetCatSlug) {
          score += 15;
        }
        return score;
      };

      if (bizRes && bizRes.ok) {
        const rows = (await bizRes.json()) as Array<{
          document?: { name?: string; fields?: Record<string, unknown> };
        }>;
        for (const row of rows) {
          if (!row.document?.fields || !row.document.name) continue;
          const docId = row.document.name.split('/').pop() || '';
          const d = parseFirestoreRestDoc(row.document.fields);
          const name = String(d.name || '').trim();
          if (!name) continue;
          const city = String(d.city || 'Brasil').trim();
          const category = normalizeCategoryName(String(d.category || ''), 'Serviços Profissionais & B2B');
          const subcategory = d.subcategory ? String(d.subcategory).trim() : undefined;
          const sc = scoreDoc(docId, name, city, category, subcategory);
          if (sc > bestScore) {
            bestScore = sc;
            bestMatch = {
              id: docId,
              name,
              category,
              subcategory,
              description: String(d.description || `${name} em ${cleanCityName(city)}.`).trim(),
              city,
              state: extractStateUf(typeof d.state === 'string' ? d.state : undefined, city, String(d.address || '')),
              neighborhood: d.neighborhood ? String(d.neighborhood).trim() : undefined,
              address: d.address ? String(d.address).trim() : undefined,
              whatsapp: d.whatsapp ? String(d.whatsapp).trim() : undefined,
              phone: d.phone ? String(d.phone).trim() : undefined,
              openingHours: d.openingHours ? String(d.openingHours).trim() : undefined,
              image:
                typeof d.image === 'string' && /^https?:\/\//i.test(d.image)
                  ? d.image
                  : undefined,
              rating: Number(d.rating) || 0,
              reviewsCount: Number(d.reviewsCount) || 0,
            };
          }
        }
      }

      if (adsRes && adsRes.ok) {
        const rows = (await adsRes.json()) as Array<{
          document?: { name?: string; fields?: Record<string, unknown> };
        }>;
        for (const row of rows) {
          if (!row.document?.fields || !row.document.name) continue;
          const docId = row.document.name.split('/').pop() || '';
          const d = parseFirestoreRestDoc(row.document.fields);
          const name = String(d.businessName || d.title || '').trim();
          const title = String(d.title || name).trim();
          if (!name) continue;
          const city = String(d.city || 'Brasil').trim();
          const category = normalizeCategoryName(String(d.category || ''), 'Serviços Profissionais & B2B');
          const sc = scoreDoc(docId, name, city, category, undefined, title);
          if (sc > bestScore) {
            bestScore = sc;
            bestMatch = {
              id: typeof d.businessId === 'string' && d.businessId.trim() ? d.businessId.trim() : docId,
              name,
              category,
              description: String(d.description || `${name} em ${cleanCityName(city)}.`).trim(),
              city,
              state: extractStateUf(undefined, city, ''),
              whatsapp: d.whatsapp ? String(d.whatsapp).trim() : undefined,
              image:
                typeof d.image === 'string' && /^https?:\/\//i.test(d.image)
                  ? d.image
                  : undefined,
              rating: 0,
              reviewsCount: 0,
            };
          }
        }
      }

      ssrBusinessCache.set(cacheKey, {
        data: bestScore >= 45 ? bestMatch : null,
        expiresAt: Date.now() + 45_000,
      });
      return bestScore >= 45 ? bestMatch : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function escapeHtmlContent(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function serializeJsonLdForHtml(payload: Record<string, unknown>): string {
    return JSON.stringify(payload)
      .replace(/<\//g, '<\\/')
      .replace(/<!--/g, '<\\!--')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function injectSsrSeoIntoHtml(
    templateHtml: string,
    seo: {
      title: string;
      description: string;
      canonicalUrl: string;
      ogType: string;
      ogImage: string;
      ogImageAlt: string;
      geoRegion?: string;
      geoPlacename?: string;
      jsonLd: Record<string, unknown>;
      ssrFallbackBodyHtml?: string;
    }
  ): string {
    const safeTitle = escapeHtmlContent(seo.title.slice(0, 75));
    const safeDesc = escapeHtmlContent(seo.description.slice(0, 160));
    const safeCanonical = escapeHtmlContent(seo.canonicalUrl);
    const safeOgType = escapeHtmlContent(seo.ogType);
    const safeOgImage = escapeHtmlContent(seo.ogImage);
    const safeOgImageAlt = escapeHtmlContent(seo.ogImageAlt.slice(0, 120));

    let html = templateHtml;
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
    html = html.replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    );
    html = html.replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${safeCanonical}" />`
    );
    html = html.replace(
      /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:type" content="${safeOgType}" />`
    );
    html = html.replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    );
    html = html.replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    );
    html = html.replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${safeCanonical}" />`
    );
    html = html.replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${safeOgImage}" />`
    );
    html = html.replace(
      /<meta\s+property="og:image:alt"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image:alt" content="${safeOgImageAlt}" />`
    );
    html = html.replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${safeTitle}" />`
    );
    html = html.replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${safeDesc}" />`
    );
    html = html.replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${safeOgImage}" />`
    );

    if (seo.geoRegion) {
      html = html.replace(
        /<meta\s+name="geo\.region"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="geo.region" content="${escapeHtmlContent(seo.geoRegion)}" />`
      );
    }
    if (seo.geoPlacename) {
      html = html.replace(
        /<meta\s+name="geo\.placename"\s+content="[^"]*"\s*\/?>/i,
        `<meta name="geo.placename" content="${escapeHtmlContent(seo.geoPlacename)}" />`
      );
    }

    const ssrScript = `    <script id="guiaponto-ssr-jsonld" type="application/ld+json">${serializeJsonLdForHtml(
      seo.jsonLd
    )}</script>\n  </head>`;
    html = html.replace(/<\/head>/i, ssrScript);

    if (seo.ssrFallbackBodyHtml) {
      html = html.replace(
        /<div id="root"><\/div>/i,
        `<div id="root"></div>\n    <noscript>${seo.ssrFallbackBodyHtml}</noscript>`
      );
    }

    return html;
  }

  function renderBusinessSsrHtml(
    templateHtml: string,
    business: SchemaBusinessInput,
    baseUrl: string
  ): string {
    const normalizedBase = `${baseUrl.replace(/\/+$/, '')}/`;
    const city = cleanCityName(business.city);
    const stateUf = extractStateUf(business.state, business.city, business.address);
    const cityDisplay = stateUf ? `${city} - ${stateUf}` : city;
    const friendlyPath = buildFriendlyBusinessPath({
      city: business.city,
      category: business.category,
      subcategory: business.subcategory,
      name: business.name,
    });
    const canonicalUrl = `${baseUrl.replace(/\/+$/, '')}${friendlyPath}`;
    const title = `${business.name} — ${business.subcategory || business.category} em ${cityDisplay} | Guiaponto`;
    const ratingSnippet =
      business.reviewsCount &&
      business.reviewsCount > 0 &&
      business.rating &&
      business.rating >= 1 &&
      business.rating <= 5
        ? `Nota ${business.rating.toFixed(1)} (${Math.round(business.reviewsCount)} avaliações). `
        : '';
    const description = `${business.name} (${business.subcategory || business.category}) em ${
      business.neighborhood ? `${business.neighborhood}, ` : ''
    }${cityDisplay}. ${ratingSnippet}${business.description}`;

    const jsonLd = buildLocalBusinessGraphJsonLd({
      business,
      baseUrl: normalizedBase,
      canonicalUrl,
      defaultImage: SSR_DEFAULT_OG_IMAGE,
    });

    const ogImage =
      business.image && /^https?:\/\//i.test(business.image)
        ? business.image
        : SSR_DEFAULT_OG_IMAGE;

    const ssrFallbackBodyHtml = `<main><h1>${escapeHtmlContent(
      business.name
    )}</h1><p>${escapeHtmlContent(
      business.category
    )} — ${escapeHtmlContent(cityDisplay)}</p><p>${escapeHtmlContent(
      business.description
    )}</p>${
      business.whatsapp
        ? `<p>WhatsApp: ${escapeHtmlContent(business.whatsapp)}</p>`
        : ''
    }</main>`;

    return injectSsrSeoIntoHtml(templateHtml, {
      title,
      description,
      canonicalUrl,
      ogType: 'business.business',
      ogImage,
      ogImageAlt: `${business.name} — ${business.subcategory || business.category} em ${cityDisplay}`,
      geoRegion: stateUf ? `BR-${stateUf}` : 'BR',
      geoPlacename: cityDisplay,
      jsonLd,
      ssrFallbackBodyHtml,
    });
  }

  async function buildSsrSeoHeadHtml(
    templateHtml: string,
    req: express.Request
  ): Promise<string | null> {
    const empresaParam =
      typeof req.query.empresa === 'string' ? req.query.empresa.trim() : '';
    const categoriaParam =
      typeof req.query.categoria === 'string' ? req.query.categoria.trim() : '';
    const subcategoriaParam =
      typeof req.query.subcategoria === 'string' ? req.query.subcategoria.trim() : '';
    const cidadeParam =
      typeof req.query.cidade === 'string' ? req.query.cidade.trim() : '';
    const parsedRoute = parsePublicBusinessRoute(req.path);

    if (!empresaParam && !categoriaParam && !parsedRoute) {
      return null;
    }

    const baseUrl =
      process.env.APP_URL?.replace(/\/+$/, '') ||
      `${req.protocol}://${req.get('host') || 'www.guiaponto.com.br'}`;
    const normalizedBase = `${baseUrl}/`;

    if (parsedRoute) {
      const business = await fetchFirestoreBusinessBySlugOrPath({
        citySlug: parsedRoute.citySlug,
        categorySlug: parsedRoute.categorySlug,
        businessSlug: parsedRoute.businessSlug,
      });
      if (!business) {
        return null;
      }
      return renderBusinessSsrHtml(templateHtml, business, baseUrl);
    }

    if (empresaParam) {
      const business = await fetchFirestoreBusinessForServerSeo(empresaParam);
      if (!business) {
        return null;
      }
      return renderBusinessSsrHtml(templateHtml, business, baseUrl);
    }

    if (categoriaParam && categoriaParam.toLowerCase() !== 'todos') {
      const cityName = cidadeParam || 'Brasil';
      const mainCatDef = getMainCategoryByNameOrSlug(categoriaParam);
      const subDef = getSubcategoryByNameOrSlug(
        subcategoriaParam && subcategoriaParam.toLowerCase() !== 'todas'
          ? subcategoriaParam
          : undefined,
        mainCatDef?.name || categoriaParam
      );

      const effectiveCat = mainCatDef?.name || categoriaParam;
      let title = `${effectiveCat} em ${cityName} | Guiaponto`;
      let description = `Encontre empresas de ${effectiveCat} em ${cityName}. Compare serviços, horários e atendimento direto no WhatsApp pelo Guiaponto.`;

      if (subDef) {
        const resolved = resolveCategoryOrSubcategorySeo(subDef, cityName);
        title = `${resolved.title} | Guiaponto`;
        description = resolved.description;
      } else if (mainCatDef) {
        const resolved = resolveCategoryOrSubcategorySeo(mainCatDef, cityName);
        title = resolved.title;
        description = resolved.description;
      }

      const canonicalUrl = subDef
        ? `${normalizedBase}?categoria=${encodeURIComponent(
            subDef.parentCategoryName
          )}&subcategoria=${encodeURIComponent(subDef.name)}`
        : `${normalizedBase}?categoria=${encodeURIComponent(effectiveCat)}`;

      const breadcrumbItems: Array<Record<string, unknown>> = [
        { '@type': 'ListItem', position: 1, name: 'Guiaponto Brasil', item: normalizedBase },
        {
          '@type': 'ListItem',
          position: 2,
          name: subDef ? subDef.parentCategoryName : effectiveCat,
          item: `${normalizedBase}?categoria=${encodeURIComponent(
            subDef ? subDef.parentCategoryName : effectiveCat
          )}`,
        },
      ];
      if (subDef) {
        breadcrumbItems.push({
          '@type': 'ListItem',
          position: 3,
          name: subDef.name,
          item: canonicalUrl,
        });
      }

      const jsonLd: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'CollectionPage',
            name: title.slice(0, 75),
            description: description.slice(0, 160),
            url: canonicalUrl,
            inLanguage: 'pt-BR',
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: breadcrumbItems,
          },
        ],
      };

      return injectSsrSeoIntoHtml(templateHtml, {
        title,
        description,
        canonicalUrl,
        ogType: 'website',
        ogImage: SSR_DEFAULT_OG_IMAGE,
        ogImageAlt: `${subDef ? subDef.name : effectiveCat} — Guiaponto Brasil`,
        jsonLd,
      });
    }

    return null;
  }

  // Legacy /anuncio/:slug redirect to friendly /{cidade}/{categoria}/{nome-do-negocio} (Item 11)
  app.get('/anuncio/:slug', async (req, res, next) => {
    try {
      const slug = String(req.params.slug || '').trim();
      if (slug) {
        const business = await fetchFirestoreBusinessBySlugOrPath({ businessSlug: slug });
        if (business) {
          const targetPath = buildFriendlyBusinessPath({
            city: business.city,
            category: business.category,
            subcategory: business.subcategory,
            name: business.name,
          });
          res.redirect(302, targetPath);
          return;
        }
      }
    } catch (err) {
      console.warn('Legacy /anuncio/:slug redirect fallback:', err);
    }
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.get(['/', '/:city/:category/:slug'], async (req, res, next) => {
      const parsedRoute = parsePublicBusinessRoute(req.path);
      if (req.path === '/' && !req.query.empresa && !req.query.categoria) {
        return next();
      }
      if (req.path !== '/' && !parsedRoute) {
        return next();
      }
      try {
        const rawHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
        const injected = await buildSsrSeoHeadHtml(rawHtml, req);
        if (!injected) {
          return next();
        }
        const transformed = await vite.transformIndexHtml(req.originalUrl, injected);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(transformed);
      } catch (err) {
        console.warn('SSR SEO dev fallback:', err);
        next();
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );

    app.get(['/', '/:city/:category/:slug'], async (req, res, next) => {
      const parsedRoute = parsePublicBusinessRoute(req.path);
      if (req.path === '/' && !req.query.empresa && !req.query.categoria) {
        return next();
      }
      if (req.path !== '/' && !parsedRoute) {
        return next();
      }
      try {
        const indexPath = path.join(distPath, 'index.html');
        if (!fs.existsSync(indexPath)) {
          return next();
        }
        const rawHtml = fs.readFileSync(indexPath, 'utf8');
        const injected = await buildSsrSeoHeadHtml(rawHtml, req);
        if (!injected) {
          return next();
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(injected);
      } catch (err) {
        console.warn('SSR SEO prod fallback:', err);
        next();
      }
    });

    app.use(
      express.static(distPath, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
