import { useState } from 'react';
import type { AnalyticsOverview } from '../types/index.ts';

interface TrafficChartProps {
  analytics: AnalyticsOverview;
}

export function AnalyticsCharts({ analytics }: TrafficChartProps) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartPoints =
    period === 'daily'
      ? analytics.dailySeries.map((d) => ({
          label: d.label,
          visitors: d.visitors,
          views: d.pageViews,
        }))
      : period === 'weekly'
        ? analytics.weeklySeries.map((w) => ({
            label: w.week,
            visitors: w.visitors,
            views: w.pageViews,
          }))
        : analytics.monthlySeries.map((m) => ({
            label: m.month,
            visitors: m.visitors,
            views: m.pageViews,
          }));

  const maxViews = Math.max(1, ...chartPoints.map((p) => p.views), ...chartPoints.map((p) => p.visitors));
  const width = 680;
  const height = 220;
  const padX = 36;
  const padY = 24;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const getX = (i: number) =>
    chartPoints.length <= 1 ? padX + plotW / 2 : padX + (i / (chartPoints.length - 1)) * plotW;
  const getY = (val: number) => padY + plotH - (val / maxViews) * plotH;

  const viewsPath = chartPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(p.views).toFixed(1)}`)
    .join(' ');
  const visitorsPath = chartPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(p.visitors).toFixed(1)}`)
    .join(' ');

  const adSeries = analytics.dailySeries.slice(-7);
  const maxAd = Math.max(1, ...adSeries.map((d) => d.impressions), ...adSeries.map((d) => d.clicks));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      {/* Traffic Chart */}
      <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h3 className="font-display text-base font-bold text-[#F5F2EB]">
              Ziyaretçi ve Sayfa Görüntüleme Trendi
            </h3>
            <p className="text-xs text-[#9A958C]">
              Gerçek izlenen trafik olaylarından üretilir
            </p>
          </div>
          <div className="inline-flex rounded-lg bg-[#08090D] p-1 border border-white/[0.08]">
            {[
              { id: 'daily', label: 'Günlük' },
              { id: 'weekly', label: 'Haftalık' },
              { id: 'monthly', label: 'Aylık' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPeriod(item.id as 'daily' | 'weekly' | 'monthly');
                  setHoverIdx(null);
                }}
                className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                  period === item.id
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'text-[#9A958C] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {chartPoints.length === 0 ? (
          <div className="h-52 flex items-center justify-center text-xs text-[#7D786F] border border-dashed border-white/[0.08] rounded-lg">
            Seçilen aralık için henüz trafik verisi oluşmadı.
          </div>
        ) : (
          <div className="relative">
            <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
              {/* Grid lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = padY + plotH * (1 - t);
                const val = Math.round(maxViews * t);
                return (
                  <g key={t}>
                    <line
                      x1={padX}
                      y1={y}
                      x2={width - padX}
                      y2={y}
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padX - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-[#7D786F] text-[10px] font-mono-tabular"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* Lines */}
              <path d={viewsPath} fill="none" stroke="#D4AF37" strokeWidth="2.2" />
              <path d={visitorsPath} fill="none" stroke="#34D399" strokeWidth="2" />

              {/* Interactive Points */}
              {chartPoints.map((p, i) => {
                const cx = getX(i);
                const cyViews = getY(p.views);
                const cyVisitors = getY(p.visitors);
                return (
                  <g key={`${p.label}-${i}`}>
                    <circle cx={cx} cy={cyViews} r={hoverIdx === i ? 5 : 3} fill="#D4AF37" />
                    <circle cx={cx} cy={cyVisitors} r={hoverIdx === i ? 5 : 3} fill="#34D399" />
                    {(i % Math.max(1, Math.floor(chartPoints.length / 6)) === 0 ||
                      i === chartPoints.length - 1) && (
                      <text
                        x={cx}
                        y={height - 4}
                        textAnchor="middle"
                        className="fill-[#7D786F] text-[10px]"
                      >
                        {p.label}
                      </text>
                    )}
                    <rect
                      x={cx - 14}
                      y={padY}
                      width={28}
                      height={plotH}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                    />
                  </g>
                );
              })}
            </svg>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-4 text-[#A8A298]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#D4AF37]" />
                  <span>Sayfa Görüntüleme</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                  <span>Tekil Ziyaretçi</span>
                </span>
              </div>
              {hoverIdx !== null && chartPoints[hoverIdx] && (
                <div className="font-mono-tabular text-[#E8E6E1]">
                  {chartPoints[hoverIdx].label}: {chartPoints[hoverIdx].views} görüntüleme ·{' '}
                  {chartPoints[hoverIdx].visitors} ziyaretçi
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Ad Impressions & Clicks Chart */}
      <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 sm:p-6">
        <div className="mb-5">
          <h3 className="font-display text-base font-bold text-[#F5F2EB]">
            Reklam Gösterimleri ve Tıklamalar (Son 7 Gün)
          </h3>
          <p className="text-xs text-[#9A958C]">
            Afiş görünürlük ve tıklama etkileşim dağılımı
          </p>
        </div>

        <div className="h-56 flex items-end justify-between gap-3 pt-6 pb-2 px-2 border-b border-white/[0.06]">
          {adSeries.map((day) => {
            const impH = Math.max(4, Math.round((day.impressions / maxAd) * 145));
            const clkH = Math.max(day.clicks > 0 ? 6 : 2, Math.round((day.clicks / maxAd) * 145));
            return (
              <div key={day.date} className="flex-1 flex flex-col items-center gap-2">
                <div className="w-full flex items-end justify-center gap-1.5 h-40">
                  <div
                    title={`Gösterim: ${day.impressions}`}
                    style={{ height: `${impH}px` }}
                    className="w-3.5 sm:w-5 rounded-t bg-[#D4AF37]/80 transition-all"
                  />
                  <div
                    title={`Tıklama: ${day.clicks}`}
                    style={{ height: `${clkH}px` }}
                    className="w-3.5 sm:w-5 rounded-t bg-rose-500/85 transition-all"
                  />
                </div>
                <span className="text-[10px] text-[#9A958C] font-mono-tabular">{day.label}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A8A298]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#D4AF37]" />
              <span>Gösterim ({analytics.adImpressions})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
              <span>Tıklama ({analytics.adClicks})</span>
            </span>
            <span className="font-mono-tabular text-[11px] text-[#9A958C]">
              Masaüstü: {analytics.desktopAdImpressions ?? 0} · Mobil: {analytics.mobileAdImpressions ?? 0}
            </span>
          </div>
          <span className="font-mono-tabular text-[#E8C966]">CTR: %{analytics.ctrPercent}</span>
        </div>
      </div>
    </div>
  );
}
