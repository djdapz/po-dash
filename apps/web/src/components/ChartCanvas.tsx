import { useCallback, useEffect, useMemo, useRef } from 'react';
import '../styles/hero-charts.css';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
  type Plugin,
} from 'chart.js';

export interface TargetBandOptions {
  enabled: boolean;
  min: number;
  max: number;
  label: string;
  fillColor: string;
  strokeColor: string;
  textColor: string;
  pillBgColor?: string;
}

export interface GoalLinesOptions {
  enabled: boolean;
  value?: number;
  label?: string;
  strokeColor?: string;
  pillBgColor?: string;
}

export interface EmesisEpisodeLabelsOptions {
  enabled: boolean;
  labels: string[];
  textColor?: string;
}

export interface FortBarLabelItem {
  digLabel: string;
  subLabel?: string;
  topLabel?: string;
}

export interface FortBarLabelsOptions {
  enabled: boolean;
  items: FortBarLabelItem[];
  onPrimaryColor?: string;
  mutedColor?: string;
}

export interface WhoCurveLabelsOptions {
  enabled: boolean;
  textColor?: string;
  highlightColor?: string;
}

export interface ActiveHourMarkerOptions {
  enabled: boolean;
  xValue: number;
  yValue: number;
  lineColor: string;
  dotColor: string;
  dotBorderColor: string;
  pillBgColor: string;
  pillTextColor: string;
  label: string;
}

const CHART_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

const targetRangeBandPlugin: Plugin = {
  id: 'targetRangeBand',
  beforeDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.targetRangeBand as TargetBandOptions | undefined;
    if (!opts?.enabled) return;
    const yScale = chart.scales.y;
    const { chartArea, ctx } = chart;
    if (!yScale || !chartArea) return;

    const yTop = Math.max(chartArea.top, yScale.getPixelForValue(opts.max));
    const yBottom = Math.min(chartArea.bottom, yScale.getPixelForValue(opts.min));
    const height = Math.max(0, yBottom - yTop);
    if (height <= 0) return;

    ctx.save();
    ctx.fillStyle = opts.fillColor;
    ctx.fillRect(chartArea.left, yTop, chartArea.right - chartArea.left, height);
    ctx.strokeStyle = opts.strokeColor;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);
    for (const yLine of [yTop, yBottom]) {
      if (yLine > chartArea.top + 1 && yLine < chartArea.bottom - 1) {
        ctx.beginPath();
        ctx.moveTo(chartArea.left, yLine);
        ctx.lineTo(chartArea.right, yLine);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  },
  afterDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.targetRangeBand as TargetBandOptions | undefined;
    if (!opts?.enabled || !opts.label) return;
    const yScale = chart.scales.y;
    const { chartArea, ctx } = chart;
    if (!yScale || !chartArea) return;

    const yTop = Math.max(chartArea.top, yScale.getPixelForValue(opts.max));

    ctx.save();
    ctx.font = `600 10px ${CHART_FONT}`;
    const textW = ctx.measureText(opts.label).width;
    const padX = 6;
    const boxW = textW + padX * 2;
    const boxH = 16;
    const boxX = chartArea.right - boxW - 4;
    const boxY = Math.max(chartArea.top + 2, yTop - boxH - 3);

    ctx.fillStyle = opts.pillBgColor ?? 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(boxX, boxY, boxW, boxH, 4);
    } else {
      ctx.rect(boxX, boxY, boxW, boxH);
    }
    ctx.fill();

    ctx.fillStyle = opts.textColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.label, chartArea.right - 4 - padX, boxY + boxH / 2 + 0.5);
    ctx.restore();
  },
};

const goalLinesPlugin: Plugin = {
  id: 'goalLines',
  afterDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.goalLines as GoalLinesOptions | undefined;
    if (!opts?.enabled) return;
    const yScale = chart.scales.y;
    const { chartArea, ctx } = chart;
    if (!yScale || !chartArea) return;

    const y = yScale.getPixelForValue(opts.value ?? 80);
    if (y < chartArea.top || y > chartArea.bottom) return;

    const color = opts.strokeColor ?? '#227a52';
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.65;
    ctx.moveTo(chartArea.left, y);
    ctx.lineTo(chartArea.right, y);
    ctx.stroke();

    if (opts.label) {
      ctx.globalAlpha = 0.95;
      ctx.font = `600 10px ${CHART_FONT}`;
      const textW = ctx.measureText(opts.label).width;
      const padX = 6;
      const boxW = textW + padX * 2;
      const boxH = 16;
      const boxX = chartArea.right - boxW - 4;
      const boxY = y - boxH - 3;

      ctx.fillStyle = opts.pillBgColor ?? 'rgba(255, 255, 255, 0.88)';
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(boxX, boxY, boxW, boxH, 4);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();
      ctx.fillStyle = color;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.label, chartArea.right - 4 - padX, boxY + boxH / 2 + 0.5);
    }
    ctx.restore();
  },
};

const emesisEpisodeLabelsPlugin: Plugin = {
  id: 'emesisEpisodeLabels',
  afterDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.emesisEpisodeLabels as EmesisEpisodeLabelsOptions | undefined;
    if (!opts?.enabled || !Array.isArray(opts.labels)) return;
    const meta = chart.getDatasetMeta(0);
    if (!meta?.data) return;

    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.font = `600 10px ${CHART_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = opts.textColor ?? '#56606b';

    meta.data.forEach((bar, i) => {
      const text = opts.labels[i];
      if (!text || !bar) return;
      const y = Math.max(chartArea.top + 12, bar.y - 4);
      ctx.fillText(text, bar.x, y);
    });
    ctx.restore();
  },
};

const fortBarLabelsPlugin: Plugin = {
  id: 'fortBarLabels',
  afterDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.fortBarLabels as FortBarLabelsOptions | undefined;
    if (!opts?.enabled || !Array.isArray(opts.items)) return;

    const digMeta = chart.getDatasetMeta(0);
    if (!digMeta?.data) return;

    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.textAlign = 'center';

    digMeta.data.forEach((digBar, i) => {
      const item = opts.items[i];
      if (!item || !digBar) return;

      const barEl = digBar as unknown as { x: number; y: number; base: number };
      const barH = Math.abs(barEl.base - barEl.y);
      if (barH >= 28) {
        const midY = (barEl.y + barEl.base) / 2;
        ctx.fillStyle = opts.onPrimaryColor ?? '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.font = `700 12px ${CHART_FONT}`;
        if (barH >= 48 && item.subLabel) {
          ctx.globalAlpha = 1;
          ctx.fillText(item.digLabel, barEl.x, midY - 7);
          ctx.font = `600 10px ${CHART_FONT}`;
          ctx.globalAlpha = 0.85;
          ctx.fillText(item.subLabel, barEl.x, midY + 8);
          ctx.globalAlpha = 1;
        } else {
          ctx.fillText(item.digLabel, barEl.x, midY);
        }
      }

      let topY = barEl.y;
      for (let dsIdx = 1; dsIdx < chart.data.datasets.length; dsIdx++) {
        const m = chart.getDatasetMeta(dsIdx);
        const val = Number(chart.data.datasets[dsIdx].data[i] ?? 0);
        if (m && !m.hidden && m.data[i] && val > 0 && m.data[i].y < topY) {
          topY = m.data[i].y;
        }
      }
      if (item.topLabel) {
        const y = Math.max(chartArea.top + 12, topY - 6);
        ctx.font = `600 10.5px ${CHART_FONT}`;
        ctx.fillStyle = opts.mutedColor ?? '#56606b';
        ctx.textBaseline = 'bottom';
        ctx.fillText(item.topLabel, barEl.x, y);
      }
    });

    ctx.restore();
  },
};

const whoCurveLabelsPlugin: Plugin = {
  id: 'whoCurveLabels',
  afterDatasetsDraw(chart) {
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.whoCurveLabels as WhoCurveLabelsOptions | undefined;
    if (!opts?.enabled) return;
    const { chartArea, ctx } = chart;
    if (!chartArea) return;

    const candidates: Array<{ label: string; y: number; isHighlight: boolean }> = [];
    chart.data.datasets.forEach((ds, idx) => {
      const dsAny = ds as { whoLabel?: string; label?: string };
      const label =
        dsAny.whoLabel ||
        (typeof dsAny.label === 'string' && dsAny.label.startsWith('WHO ')
          ? dsAny.label.slice(4)
          : '');
      if (!label) return;
      const meta = chart.getDatasetMeta(idx);
      if (!meta || meta.hidden || !meta.data.length) return;
      for (let i = meta.data.length - 1; i >= 0; i--) {
        const pt = meta.data[i];
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        if (pt.x <= chartArea.right + 2 && pt.x >= chartArea.left - 2) {
          candidates.push({
            label,
            y: Math.max(chartArea.top + 8, Math.min(chartArea.bottom - 8, pt.y)),
            isHighlight: label === '50th',
          });
          break;
        }
      }
    });

    if (!candidates.length) return;
    // Sort top-to-bottom and nudge apart to avoid label overlap
    candidates.sort((a, b) => a.y - b.y);
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].y - candidates[i - 1].y < 12) {
        candidates[i].y = Math.min(chartArea.bottom - 6, candidates[i - 1].y + 12);
      }
    }

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const c of candidates) {
      ctx.font = c.isHighlight ? `700 11px ${CHART_FONT}` : `600 10.5px ${CHART_FONT}`;
      ctx.fillStyle = c.isHighlight
        ? opts.highlightColor ?? opts.textColor ?? '#334155'
        : opts.textColor ?? '#475569';
      ctx.fillText(c.label, chartArea.right + 6, c.y);
    }
    ctx.restore();
  },
};

const activeHourMarkerPlugin: Plugin = {
  id: 'activeHourMarker',
  afterDatasetsDraw(chart) {
    const markerChart = chart as Chart & { _activeHourMarker?: ActiveHourMarkerOptions };
    const opts =
      markerChart._activeHourMarker ??
      ((chart.options.plugins as Record<string, unknown> | undefined)
        ?.activeHourMarker as ActiveHourMarkerOptions | undefined);
    if (!opts?.enabled) return;
    const xScale = chart.scales.x;
    const yScale = chart.scales.y;
    const { chartArea, ctx } = chart;
    if (!xScale || !yScale || !chartArea) return;

    const xPx = xScale.getPixelForValue(opts.xValue);
    const yPx = yScale.getPixelForValue(opts.yValue);
    if (!Number.isFinite(xPx) || !Number.isFinite(yPx)) return;

    ctx.save();
    // Vertical scrub line
    ctx.strokeStyle = opts.lineColor;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(xPx, chartArea.top);
    ctx.lineTo(xPx, chartArea.bottom);
    ctx.stroke();

    // Soft outer halo + crisp active point dot
    ctx.fillStyle = opts.lineColor;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.arc(xPx, yPx, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = opts.dotColor;
    ctx.strokeStyle = opts.dotBorderColor;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    ctx.arc(xPx, yPx, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Top pill label clamped neatly inside chartArea
    if (opts.label) {
      ctx.font = `700 10.5px ${CHART_FONT}`;
      const textW = ctx.measureText(opts.label).width;
      const padX = 7;
      const boxW = textW + padX * 2;
      const boxH = 18;
      const boxX = Math.max(
        chartArea.left + 4,
        Math.min(chartArea.right - boxW - 4, xPx - boxW / 2)
      );
      const boxY = chartArea.top + 4;

      ctx.fillStyle = opts.pillBgColor;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(boxX, boxY, boxW, boxH, 9);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();

      ctx.fillStyle = opts.pillTextColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.label, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
    }

    ctx.restore();
  },
};

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler,
  Tooltip,
  Legend,
  targetRangeBandPlugin,
  goalLinesPlugin,
  emesisEpisodeLabelsPlugin,
  fortBarLabelsPlugin,
  whoCurveLabelsPlugin,
  activeHourMarkerPlugin
);

interface ChartCanvasProps {
  config: ChartConfiguration;
  ariaLabel: string;
  minWidth?: number;
  scrollToEnd?: boolean;
  activeMarker?: ActiveHourMarkerOptions;
  onScrubX?: (xValue: number) => void;
}

export function ChartCanvas({
  config,
  ariaLabel,
  minWidth,
  scrollToEnd = false,
  activeMarker,
  onScrubX,
}: ChartCanvasProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const leftAxisRef = useRef<HTMLCanvasElement | null>(null);
  const rightAxisRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const activeMarkerRef = useRef<ActiveHourMarkerOptions | undefined>(activeMarker);
  activeMarkerRef.current = activeMarker;
  const onScrubXRef = useRef<((xValue: number) => void) | undefined>(onScrubX);
  onScrubXRef.current = onScrubX;
  const scrubPointerIdRef = useRef<number | null>(null);
  const isScrollable = Boolean(minWidth && minWidth > 0);

  const fixedLegendItems = useMemo(() => {
    if (!isScrollable) return [];
    const legendOpts = (
      config.options?.plugins as { legend?: { display?: boolean } } | undefined
    )?.legend;
    if (legendOpts?.display === false) return [];
    return (config.data?.datasets ?? [])
      .filter((ds) => typeof ds.label === 'string' && ds.label.length > 0)
      .map((ds) => {
        const bg = (ds as { backgroundColor?: unknown }).backgroundColor;
        const border = (ds as { borderColor?: unknown }).borderColor;
        const color =
          typeof bg === 'string' && bg !== 'transparent'
            ? bg
            : typeof border === 'string'
              ? border
              : '#1e5c78';
        return {
          label: ds.label as string,
          color,
          isLine: (ds as { type?: string }).type === 'line',
        };
      });
  }, [config, isScrollable]);

  const syncFrozenAxes = useCallback((chart: Chart | null) => {
    const leftCanvas = leftAxisRef.current;
    const rightCanvas = rightAxisRef.current;
    const scrollEl = scrollRef.current;
    const frameEl = frameRef.current;
    const srcCanvas = chart?.canvas;
    if (!leftCanvas || !rightCanvas) return;

    if (!chart || !scrollEl || !frameEl || !srcCanvas || !chart.chartArea) {
      leftCanvas.style.display = 'none';
      rightCanvas.style.display = 'none';
      return;
    }

    const overflows = scrollEl.scrollWidth > scrollEl.clientWidth + 2;
    if (!overflows) {
      leftCanvas.style.display = 'none';
      rightCanvas.style.display = 'none';
      return;
    }

    const dpr = chart.currentDevicePixelRatio || window.devicePixelRatio || 1;
    const cssW = chart.width;
    const cssH = chart.height;
    if (!(cssW > 0 && cssH > 0 && srcCanvas.width > 0 && srcCanvas.height > 0)) {
      leftCanvas.style.display = 'none';
      rightCanvas.style.display = 'none';
      return;
    }

    const bgColor =
      getComputedStyle(frameEl).getPropertyValue('--bg-surface').trim() || '#ffffff';

    const leftW = Math.max(0, Math.min(cssW, Math.ceil(chart.chartArea.left)));
    if (leftW > 8) {
      const targetW = Math.round(leftW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (leftCanvas.width !== targetW || leftCanvas.height !== targetH) {
        leftCanvas.width = targetW;
        leftCanvas.height = targetH;
      }
      leftCanvas.style.width = `${leftW}px`;
      leftCanvas.style.height = `${cssH}px`;
      leftCanvas.style.display = 'block';
      const lCtx = leftCanvas.getContext('2d');
      if (lCtx) {
        lCtx.setTransform(1, 0, 0, 1, 0, 0);
        lCtx.fillStyle = bgColor;
        lCtx.fillRect(0, 0, targetW, targetH);
        const srcW = Math.min(srcCanvas.width, targetW);
        const srcH = Math.min(srcCanvas.height, targetH);
        lCtx.drawImage(srcCanvas, 0, 0, srcW, srcH, 0, 0, srcW, srcH);
      }
    } else {
      leftCanvas.style.display = 'none';
    }

    const rightStart = Math.max(0, Math.floor(chart.chartArea.right));
    const rightW = Math.max(0, Math.ceil(cssW - rightStart));
    if (rightW > 14) {
      const targetW = Math.round(rightW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (rightCanvas.width !== targetW || rightCanvas.height !== targetH) {
        rightCanvas.width = targetW;
        rightCanvas.height = targetH;
      }
      rightCanvas.style.width = `${rightW}px`;
      rightCanvas.style.height = `${cssH}px`;
      rightCanvas.style.display = 'block';
      const rCtx = rightCanvas.getContext('2d');
      if (rCtx) {
        rCtx.setTransform(1, 0, 0, 1, 0, 0);
        rCtx.fillStyle = bgColor;
        rCtx.fillRect(0, 0, targetW, targetH);
        const srcX = Math.max(0, Math.round(rightStart * dpr));
        const srcW = Math.min(srcCanvas.width - srcX, targetW);
        const srcH = Math.min(srcCanvas.height, targetH);
        if (srcW > 0 && srcH > 0) {
          rCtx.drawImage(srcCanvas, srcX, 0, srcW, srcH, 0, 0, srcW, srcH);
        }
      }
    } else {
      rightCanvas.style.display = 'none';
    }
  }, []);

  const emitScrubAtClientX = (clientX: number) => {
    const chart = chartRef.current;
    const canvas = canvasRef.current;
    const cb = onScrubXRef.current;
    if (!chart || !canvas || !cb || !chart.scales?.x || !chart.chartArea) return;
    const rect = canvas.getBoundingClientRect();
    const relX = clientX - rect.left;
    const clampedPx = Math.max(chart.chartArea.left, Math.min(chart.chartArea.right, relX));
    const xVal = chart.scales.x.getValueForPixel(clampedPx);
    if (typeof xVal === 'number' && Number.isFinite(xVal)) {
      cb(xVal);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onScrubXRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    scrubPointerIdRef.current = e.pointerId;
    if (e.pointerType !== 'touch') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures in synthetic environments
      }
    }
    emitScrubAtClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (scrubPointerIdRef.current !== e.pointerId) return;
    emitScrubAtClientX(e.clientX);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (scrubPointerIdRef.current !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    scrubPointerIdRef.current = null;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    chartRef.current?.destroy();

    let effectiveConfig: ChartConfiguration = config;
    if (isScrollable) {
      const origPlugins = (config.options?.plugins ?? {}) as Record<string, unknown>;
      const origLegend = origPlugins.legend as Record<string, unknown> | undefined;
      const shouldHideLegend = fixedLegendItems.length > 0;
      const axisSyncPlugin: Plugin = {
        id: 'frozenAxisSync',
        afterRender(instance) {
          syncFrozenAxes(instance);
        },
      };
      effectiveConfig = {
        ...config,
        options: {
          ...config.options,
          plugins: {
            ...origPlugins,
            ...(shouldHideLegend ? { legend: { ...(origLegend ?? {}), display: false } } : {}),
          },
        } as ChartConfiguration['options'],
        plugins: [...(config.plugins ?? []), axisSyncPlugin],
      };
    }

    const chart = new Chart(canvas, effectiveConfig) as Chart & {
      _activeHourMarker?: ActiveHourMarkerOptions;
    };
    canvas.dataset.chartMounts = String((Number(canvas.dataset.chartMounts) || 0) + 1);
    if (activeMarkerRef.current) {
      chart._activeHourMarker = activeMarkerRef.current;
      chart.render();
    }
    chartRef.current = chart;
    if (isScrollable) {
      window.requestAnimationFrame(() => syncFrozenAxes(chart));
    }
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [config, isScrollable, fixedLegendItems.length, syncFrozenAxes]);

  useEffect(() => {
    if (!isScrollable) return;
    const frameEl = frameRef.current;
    if (!frameEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncFrozenAxes(chartRef.current);
    });
    ro.observe(frameEl);
    return () => ro.disconnect();
  }, [isScrollable, syncFrozenAxes]);

  useEffect(() => {
    const chart = chartRef.current as (Chart & {
      _activeHourMarker?: ActiveHourMarkerOptions;
    }) | null;
    if (!chart || !activeMarker) return;
    chart._activeHourMarker = activeMarker;
    chart.render();
  }, [activeMarker]);

  useEffect(() => {
    if (!scrollToEnd || !minWidth) return;
    const el = scrollRef.current;
    if (!el) return;
    const frame = window.requestAnimationFrame(() => {
      if (el.scrollWidth > el.clientWidth) {
        el.scrollLeft = el.scrollWidth - el.clientWidth;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollToEnd, minWidth, config]);

  if (isScrollable) {
    return (
      <div className="chart-scroll-shell">
        <div ref={frameRef} className="chart-scroll-frame">
          <div ref={scrollRef} className="chart-scroll">
            <div
              className="chart-scroll-inner"
              style={{ width: '100%', minWidth: `${minWidth}px`, height: '100%', position: 'relative' }}
            >
              <canvas ref={canvasRef} aria-label={ariaLabel} role="img" />
            </div>
          </div>
          <canvas ref={leftAxisRef} className="chart-axis-overlay is-left" aria-hidden="true" />
          <canvas ref={rightAxisRef} className="chart-axis-overlay is-right" aria-hidden="true" />
        </div>
        {fixedLegendItems.length > 0 && (
          <div className="chart-fixed-legend" aria-hidden="true">
            {fixedLegendItems.map((item) => (
              <span key={item.label} className="chart-fixed-legend-item">
                <span
                  className={item.isLine ? 'chart-fixed-legend-line' : 'chart-fixed-legend-swatch'}
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-label={ariaLabel}
      role="img"
      data-scrubbable={onScrubX ? 'true' : undefined}
      style={onScrubX ? { touchAction: 'pan-y', cursor: 'ew-resize' } : undefined}
      onPointerDown={onScrubX ? handlePointerDown : undefined}
      onPointerMove={onScrubX ? handlePointerMove : undefined}
      onPointerUp={onScrubX ? handlePointerEnd : undefined}
      onPointerCancel={onScrubX ? handlePointerEnd : undefined}
    />
  );
}
