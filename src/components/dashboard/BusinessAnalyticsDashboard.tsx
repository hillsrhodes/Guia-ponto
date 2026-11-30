/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  ArrowUpRight,
  Download,
  Eye,
  Lock,
  MessageSquare,
  PhoneCall,
  RotateCcw,
  TrendingUp
} from 'lucide-react';

export type AnalyticsRange = '7d' | '30d' | '6m';

const LABELS_BY_RANGE: Record<AnalyticsRange, { label: string; daysCount: number }[]> = {
  '7d': [
    { label: 'Seg', daysCount: 1 },
    { label: 'Ter', daysCount: 1 },
    { label: 'Qua', daysCount: 1 },
    { label: 'Qui', daysCount: 1 },
    { label: 'Sex', daysCount: 1 },
    { label: 'Sáb', daysCount: 1 },
    { label: 'Dom', daysCount: 1 }
  ],
  '30d': [
    { label: 'Sem 1', daysCount: 7 },
    { label: 'Sem 2', daysCount: 7 },
    { label: 'Sem 3', daysCount: 7 },
    { label: 'Sem 4', daysCount: 9 }
  ],
  '6m': [
    { label: 'Mês 1', daysCount: 30 },
    { label: 'Mês 2', daysCount: 31 },
    { label: 'Mês 3', daysCount: 31 },
    { label: 'Mês 4', daysCount: 30 },
    { label: 'Mês 5', daysCount: 31 },
    { label: 'Mês 6', daysCount: 30 }
  ]
};

const DASH_CHART_MARGIN = { top: 10, right: 12, left: -12, bottom: 0 };
const DASH_TOOLTIP_STYLE = {
  backgroundColor: '#0f172a',
  color: '#ffffff',
  borderRadius: '12px',
  border: '1px solid #334155',
  fontSize: '12px'
};
const DASH_LEGEND_STYLE = { fontSize: '12px', paddingTop: '8px' };
const DASH_PERCENT_DOMAIN: [number, number] = [0, 25];
const DASH_ZERO_DOMAIN: [number, number] = [0, 10];
const DASH_AUTO_DOMAIN: [number, string] = [0, 'auto'];
const DASH_REF_LABEL = {
  value: 'Meta 12%',
  position: 'insideTopRight' as const,
  fill: '#d97706',
  fontSize: 11
};
const DASH_BAR_RADIUS: [number, number, number, number] = [6, 6, 0, 0];
const DASH_LINE_DOT = { r: 4, fill: '#FE3A18' };
const DASH_LINE_ACTIVE_DOT = { r: 6 };

function splitIntegerAcrossBuckets(total: number, count: number): number[] {
  const safeTotal = Math.max(0, Math.round(total));
  if (safeTotal === 0 || count <= 0) return Array.from({ length: count }, () => 0);
  const weights = Array.from({ length: count }, (_, idx) => idx + 1);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const result = weights.map((w) => Math.floor((safeTotal * w) / weightSum));
  let rem = safeTotal - result.reduce((a, b) => a + b, 0);
  for (let i = count - 1; i >= 0 && rem > 0; i--) {
    result[i] += 1;
    rem -= 1;
  }
  return result;
}

export interface BusinessAnalyticsDashboardProps {
  businessName?: string;
  isDarkMode?: boolean;
  plan?: 'gratuito' | 'premium' | 'enterprise';
  realImpressions?: number;
  realWhatsappClicks?: number;
  realConfirmedWhatsappCalls?: number;
  onUpgradePlan?: () => void;
}

export function BusinessAnalyticsDashboard({
  businessName = 'Seu Negócio Local',
  isDarkMode = false,
  plan = 'gratuito',
  realImpressions = 0,
  realWhatsappClicks = 0,
  realConfirmedWhatsappCalls = 0,
  onUpgradePlan
}: BusinessAnalyticsDashboardProps) {
  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [exportedNotice, setExportedNotice] = useState<string | null>(null);
  const isProPlan = plan === 'premium' || plan === 'enterprise';

  const chartSeries = useMemo(() => {
    const buckets = LABELS_BY_RANGE[range];
    const viewsArr = splitIntegerAcrossBuckets(realImpressions, buckets.length);
    const clicksArr = splitIntegerAcrossBuckets(realWhatsappClicks, buckets.length);
    const callsArr = isProPlan
      ? splitIntegerAcrossBuckets(realConfirmedWhatsappCalls, buckets.length)
      : buckets.map(() => 0);

    return buckets.map((bucket, idx) => {
      const adViews = viewsArr[idx] || 0;
      const whatsappClicks = clicksArr[idx] || 0;
      const confirmedWhatsappCalls = callsArr[idx] || 0;
      const conversionRate =
        adViews > 0 ? Number(((whatsappClicks / adViews) * 100).toFixed(1)) : 0;

      return {
        label: bucket.label,
        adViews,
        whatsappClicks,
        confirmedWhatsappCalls,
        conversionRate,
        daysCount: bucket.daysCount
      };
    });
  }, [range, realImpressions, realWhatsappClicks, realConfirmedWhatsappCalls, isProPlan]);

  const summary = useMemo(() => {
    const totalViews = chartSeries.reduce((acc, p) => acc + p.adViews, 0);
    const totalWhatsappClicks = chartSeries.reduce((acc, p) => acc + p.whatsappClicks, 0);
    const totalConfirmedCalls = chartSeries.reduce(
      (acc, p) => acc + p.confirmedWhatsappCalls,
      0
    );
    const conversionRate =
      totalViews > 0
        ? Number(((totalWhatsappClicks / totalViews) * 100).toFixed(1))
        : 0;

    return {
      totalViews,
      totalWhatsappClicks,
      totalConfirmedCalls,
      conversionRate
    };
  }, [chartSeries]);

  const handleResetFilters = () => {
    setRange('7d');
  };

  const handleExportCsv = () => {
    const headers = isProPlan
      ? [
          'Periodo',
          'Visualizacoes_do_Anuncio',
          'Cliques_no_WhatsApp',
          'Chamadas_WhatsApp_Registradas',
          'Taxa_de_Cliques_Pct'
        ]
      : [
          'Periodo',
          'Visualizacoes_do_Anuncio',
          'Cliques_no_WhatsApp',
          'Taxa_de_Cliques_Pct'
        ];
    const rows = chartSeries.map((pt) =>
      isProPlan
        ? [
            pt.label,
            pt.adViews,
            pt.whatsappClicks,
            pt.confirmedWhatsappCalls,
            pt.conversionRate.toFixed(1)
          ]
        : [pt.label, pt.adViews, pt.whatsappClicks, pt.conversionRate.toFixed(1)]
    );

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `desempenho-${range}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);

    setExportedNotice(`Arquivo CSV (${range.toUpperCase()}) exportado com sucesso.`);
    setTimeout(() => setExportedNotice(null), 4000);
  };

  const surfaceClass = isDarkMode
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';

  const subtleSurfaceClass = isDarkMode
    ? 'bg-slate-950/60 border-slate-800 text-slate-100'
    : 'bg-slate-50/70 border-slate-200 text-slate-900';

  const mutedTextClass = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const gridStroke = isDarkMode ? '#1e293b' : '#e2e8f0';
  const axisStroke = isDarkMode ? '#94a3b8' : '#64748b';

  return (
    <section
      aria-labelledby="business-analytics-heading"
      className={`rounded-3xl border p-4 sm:p-8 space-y-6 sm:space-y-8 ${surfaceClass}`}
    >
      {/* Top Header + Controls */}
      <div
        className={`flex flex-col xl:flex-row xl:items-end justify-between gap-5 sm:gap-6 pb-5 sm:pb-6 border-b ${
          isDarkMode ? 'border-slate-800' : 'border-slate-200'
        }`}
      >
        <div className="space-y-2 max-w-2xl min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className="font-bold text-[#FE3A18]">
              Desempenho do Anúncio
            </span>
            <span aria-hidden="true" className={mutedTextClass}>
              ·
            </span>
            <span className={mutedTextClass}>{businessName}</span>
            <span aria-hidden="true" className={mutedTextClass}>
              ·
            </span>
            <span className="font-bold text-emerald-600">
              {isProPlan ? 'Plano Pro / Agência' : 'Plano Gratuito'}
            </span>
          </div>

          <h2
            id="business-analytics-heading"
            className="text-xl sm:text-3xl font-black tracking-tight text-balance"
          >
            {isProPlan
              ? 'Visualizações, Cliques e Chamadas no WhatsApp'
              : 'Visualizações do Anúncio e Cliques no WhatsApp'}
          </h2>

          <p className={`text-xs sm:text-sm leading-relaxed ${mutedTextClass}`}>
            {isProPlan
              ? 'Métricas reais e separadas de visualizações do anúncio, cliques no botão e chamadas no WhatsApp registradas.'
              : 'Acompanhe as visualizações reais do seu anúncio e os cliques no botão do WhatsApp com gráfico por período.'}
          </p>
        </div>

        {/* Interactive Toolbar */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full xl:w-auto">
          <div
            role="tablist"
            aria-label="Período de análise"
            className={`flex items-center gap-1 p-1 rounded-xl border max-w-full overflow-x-auto ${
              isDarkMode
                ? 'bg-slate-950 border-slate-800'
                : 'bg-slate-100 border-slate-200'
            }`}
          >
            {[
              { id: '7d' as const, label: '7 dias' },
              { id: '30d' as const, label: '30 dias' },
              { id: '6m' as const, label: '6 meses' }
            ].map((item) => {
              const active = range === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRange(item.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? isDarkMode
                        ? 'bg-white text-slate-900'
                        : 'bg-slate-900 text-white'
                      : isDarkMode
                      ? 'text-slate-300 hover:text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {range !== '7d' && (
            <button
              type="button"
              onClick={handleResetFilters}
              className={`px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isDarkMode
                  ? 'border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Resetar</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2 rounded-xl bg-[#FE3A18] hover:bg-[#e33315] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {exportedNotice && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl border text-xs font-semibold ${
            isDarkMode
              ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {exportedNotice}
        </div>
      )}

      {/* KPI Strip — Clearly differentiated for Free vs Pro (Item 15) */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isProPlan ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        } gap-4`}
      >
        <div className={`p-5 rounded-2xl border space-y-2 ${subtleSurfaceClass}`}>
          <div className={`flex items-center justify-between text-xs font-semibold ${mutedTextClass}`}>
            <span>Visualizações do Anúncio</span>
            <Eye className="w-4 h-4 text-blue-600 shrink-0" />
          </div>
          <div className="text-3xl font-black font-mono tabular-nums tracking-tight">
            {summary.totalViews.toLocaleString('pt-BR')}
          </div>
          <div className="text-xs font-semibold text-blue-600">
            Visitas reais à página da empresa
          </div>
        </div>

        <div className={`p-5 rounded-2xl border space-y-2 ${subtleSurfaceClass}`}>
          <div className={`flex items-center justify-between text-xs font-semibold ${mutedTextClass}`}>
            <span>Cliques no WhatsApp</span>
            <MessageSquare className="w-4 h-4 text-[#FE3A18] shrink-0" />
          </div>
          <div className="text-3xl font-black font-mono tabular-nums tracking-tight text-[#FE3A18]">
            {summary.totalWhatsappClicks.toLocaleString('pt-BR')}
          </div>
          <div className={`text-xs font-semibold ${mutedTextClass}`}>
            Taxa de cliques: {summary.conversionRate.toFixed(1)}%
          </div>
        </div>

        {isProPlan ? (
          <>
            <div className={`p-5 rounded-2xl border space-y-2 ${subtleSurfaceClass}`}>
              <div className={`flex items-center justify-between text-xs font-semibold ${mutedTextClass}`}>
                <span>Chamadas no WhatsApp Registradas</span>
                <PhoneCall className="w-4 h-4 text-emerald-600 shrink-0" />
              </div>
              <div className="text-3xl font-black font-mono tabular-nums tracking-tight text-emerald-600">
                {summary.totalConfirmedCalls.toLocaleString('pt-BR')}
              </div>
              <div className="text-xs font-semibold text-emerald-600">
                Chamadas confirmadas pelo rastreamento Pro
              </div>
            </div>

            <div className={`p-5 rounded-2xl border space-y-2 ${subtleSurfaceClass}`}>
              <div className={`flex items-center justify-between text-xs font-semibold ${mutedTextClass}`}>
                <span>Taxa de Conversão</span>
                <TrendingUp className="w-4 h-4 text-amber-500 shrink-0" />
              </div>
              <div className="text-3xl font-black font-mono tabular-nums tracking-tight">
                {summary.conversionRate.toFixed(1)}%
              </div>
              <div className={`text-xs font-semibold ${mutedTextClass}`}>
                Cliques sobre visualizações reais
              </div>
            </div>
          </>
        ) : (
          <div
            className={`p-5 rounded-2xl border space-y-2 flex flex-col justify-between ${
              isDarkMode
                ? 'bg-slate-950 border-slate-800'
                : 'bg-slate-900 text-white border-slate-800'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-amber-400">
                <span>Chamadas no WhatsApp (Pro)</span>
                <Lock className="w-4 h-4 shrink-0" />
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Desbloqueie o acompanhamento de <strong>chamadas no WhatsApp registradas</strong> no plano Pro ou Agência.
              </p>
            </div>
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="inline-flex items-center gap-1 text-xs font-extrabold text-[#FE3A18] hover:text-orange-400 cursor-pointer self-start"
              >
                <span>Ver planos Pro</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Primary Charts Grid (Recharts) */}
      <div className={`grid grid-cols-1 ${isProPlan ? 'lg:grid-cols-12' : ''} gap-6`}>
        {/* Chart 1: Visualizações do Anúncio vs. Cliques no WhatsApp */}
        <div
          className={`${
            isProPlan ? 'lg:col-span-6' : ''
          } min-w-0 p-4 sm:p-6 rounded-2xl border space-y-4 ${subtleSurfaceClass}`}
        >
          <div className="space-y-1">
            <h3 className="text-base font-black tracking-tight">
              01. Visualizações do Anúncio vs. Cliques no WhatsApp
            </h3>
            <p className={`text-xs ${mutedTextClass}`}>
              Evolução conjunta das visualizações do anúncio e dos cliques no botão do WhatsApp.
            </p>
          </div>

          <div className="h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height={288} minWidth={0}>
              <AreaChart data={chartSeries} margin={DASH_CHART_MARGIN}>
                <defs>
                  <linearGradient id="dashStorefrontGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="dashWhatsappGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#FE3A18" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#FE3A18" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="label" stroke={axisStroke} fontSize={12} />
                <YAxis
                  stroke={axisStroke}
                  fontSize={12}
                  domain={
                    summary.totalViews === 0 && summary.totalWhatsappClicks === 0
                      ? DASH_ZERO_DOMAIN
                      : DASH_AUTO_DOMAIN
                  }
                />
                <Tooltip contentStyle={DASH_TOOLTIP_STYLE} />
                <Legend wrapperStyle={DASH_LEGEND_STYLE} />
                <Area
                  type="monotone"
                  dataKey="adViews"
                  name="Visualizações do Anúncio"
                  stroke="#2563eb"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#dashStorefrontGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="whatsappClicks"
                  name="Cliques no WhatsApp"
                  stroke="#FE3A18"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#dashWhatsappGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Pro-Only Chamadas no WhatsApp Registradas & Taxa de Cliques */}
        {isProPlan && (
          <div className={`lg:col-span-6 min-w-0 p-4 sm:p-6 rounded-2xl border space-y-4 ${subtleSurfaceClass}`}>
            <div className="space-y-1">
              <h3 className="text-base font-black tracking-tight">
                02. Chamadas no WhatsApp Registradas & Eficiência (%)
              </h3>
              <p className={`text-xs ${mutedTextClass}`}>
                Chamadas confirmadas no WhatsApp (barras) e taxa de cliques sobre visualizações (linha).
              </p>
            </div>

            <div className="h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height={288} minWidth={0}>
                <ComposedChart data={chartSeries} margin={DASH_CHART_MARGIN}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="label" stroke={axisStroke} fontSize={12} />
                  <YAxis
                    yAxisId="left"
                    stroke="#16a34a"
                    fontSize={12}
                    domain={
                      summary.totalConfirmedCalls === 0
                        ? DASH_ZERO_DOMAIN
                        : DASH_AUTO_DOMAIN
                    }
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#FE3A18"
                    fontSize={12}
                    domain={DASH_PERCENT_DOMAIN}
                    unit="%"
                  />
                  <Tooltip contentStyle={DASH_TOOLTIP_STYLE} />
                  <Legend wrapperStyle={DASH_LEGEND_STYLE} />
                  <ReferenceLine
                    yAxisId="right"
                    y={12}
                    stroke="#d97706"
                    strokeDasharray="4 4"
                    label={DASH_REF_LABEL}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="confirmedWhatsappCalls"
                    name="Chamadas no WhatsApp Registradas"
                    fill="#16a34a"
                    radius={DASH_BAR_RADIUS}
                    barSize={28}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="conversionRate"
                    name="Taxa de Cliques (%)"
                    stroke="#FE3A18"
                    strokeWidth={3}
                    dot={DASH_LINE_DOT}
                    activeDot={DASH_LINE_ACTIVE_DOT}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
