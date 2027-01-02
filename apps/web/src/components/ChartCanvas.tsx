import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  type Scale,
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

export interface InteractiveZoomOptions {
  enabled: boolean;
  canPan: boolean;
  onZoom: (payload: {
    factor: number;
    anchorX: number;
    anchorY: number;
    xFrac: number;
    yFrac: number;
  }) => void;
  onPan: (payload: { deltaX: number; deltaY: number }) => void;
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
    const suppressPill = Boolean(
      (chart as Chart & { _suppressBandPill?: boolean })._suppressBandPill
    );
    const opts = (chart.options.plugins as Record<string, unknown> | undefined)
      ?.targetRangeBand as TargetBandOptions | undefined;
    if (!opts?.enabled || !opts.label || suppressPill) return;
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
    let boxY = yTop - boxH - 3;
    if (boxY < chartArea.top + 2) {
      boxY = Math.max(chartArea.top + 2, Math.min(chartArea.bottom - boxH - 2, yTop + 4));
    }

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

      const barEl = digBar as unknown as { x: number; y: number; base: number; width?: number };
      const barW = barEl.width ?? 60;
      const barH = Math.abs(barEl.base - barEl.y);

      const pickBarFont = (text: string, weight: number, sizes: number[]): number | null => {
        for (const size of sizes) {
          ctx.font = `${weight} ${size}px ${CHART_FONT}`;
          if (ctx.measureText(text).width <= barW - 8) {
            return size;
          }
        }
        const smallest = sizes[sizes.length - 1];
        ctx.font = `${weight} ${smallest}px ${CHART_FONT}`;
        return ctx.measureText(text).width <= barW - 6 ? smallest : null;
      };

      if (barH >= 28) {
        const midY = (barEl.y + barEl.base) / 2;
        ctx.fillStyle = opts.onPrimaryColor ?? '#ffffff';
        ctx.textBaseline = 'middle';
        const digSize = pickBarFont(item.digLabel, 700, [12, 10.5, 9.5]);
        if (digSize !== null) {
          const subSizes = [10, 9.5].filter((s) => s <= digSize);
          const subSize =
            barH >= 48 && item.subLabel && subSizes.length > 0
              ? pickBarFont(item.subLabel, 600, subSizes)
              : null;
          if (subSize !== null && item.subLabel) {
            ctx.font = `700 ${digSize}px ${CHART_FONT}`;
            ctx.globalAlpha = 1;
            ctx.fillText(item.digLabel, barEl.x, midY - 7);
            ctx.font = `600 ${subSize}px ${CHART_FONT}`;
            ctx.globalAlpha = 0.85;
            ctx.fillText(item.subLabel, barEl.x, midY + 8);
            ctx.globalAlpha = 1;
          } else {
            ctx.font = `700 ${digSize}px ${CHART_FONT}`;
            ctx.fillText(item.digLabel, barEl.x, midY);
          }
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
        const maxTopW = Math.max(barW + 24, 96);
        let topSize = 9.5;
        for (const size of [10.5, 9.5]) {
          ctx.font = `600 ${size}px ${CHART_FONT}`;
          if (ctx.measureText(item.topLabel).width <= maxTopW) {
            topSize = size;
            break;
          }
        }
        ctx.font = `600 ${topSize}px ${CHART_FONT}`;
        const y = Math.max(chartArea.top + 13, topY - 6);
        const halfW = ctx.measureText(item.topLabel).width / 2;
        const minX = chartArea.left + halfW + 2;
        const maxX = chartArea.right - halfW - 2;
        const drawX = minX <= maxX ? Math.max(minX, Math.min(maxX, barEl.x)) : barEl.x;
        ctx.fillStyle = opts.mutedColor ?? '#56606b';
        ctx.textBaseline = 'bottom';
        ctx.fillText(item.topLabel, drawX, y);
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
  visibleWindowCount?: number;
  totalPoints?: number;
  scrollToEnd?: boolean;
  activeMarker?: ActiveHourMarkerOptions;
  onScrubX?: (xValue: number) => void;
  interactiveZoom?: InteractiveZoomOptions;
}

interface ScaleFontLike {
  size?: number;
  weight?: string | number;
  family?: string;
}

interface ScaleConfigLike {
  position?: string;
  axis?: string;
  ticks?: {
    display?: boolean;
    color?: unknown;
    font?: ScaleFontLike;
    callback?: (
      this: Scale,
      val: number | string,
      idx: number,
      ticks: Array<{ value: number; label?: string | string[] }>
    ) => string | string[] | number | null | undefined;
    [key: string]: unknown;
  };
  title?: {
    display?: boolean;
    text?: unknown;
    color?: unknown;
    font?: ScaleFontLike;
    [key: string]: unknown;
  };
  border?: {
    display?: boolean;
    color?: unknown;
    [key: string]: unknown;
  };
  grid?: {
    drawTicks?: boolean;
    [key: string]: unknown;
  };
  afterFit?: (scale: { width: number }) => void;
  [key: string]: unknown;
}

function resolveTickLabel(
  scale: Scale,
  origScaleCfg: ScaleConfigLike,
  tick: { value: number; label?: string | string[] },
  index: number,
  ticks: Array<{ value: number; label?: string | string[] }>
): string {
  const cb = origScaleCfg.ticks?.callback;
  if (typeof cb === 'function') {
    const res = cb.call(scale, tick.value, index, ticks);
    if (res === null || res === undefined) return '';
    return Array.isArray(res) ? res.join(' ') : String(res);
  }
  if (tick.label !== undefined && tick.label !== null) {
    return Array.isArray(tick.label) ? tick.label.join(' ') : String(tick.label);
  }
  return String(tick.value);
}

function hideScaleForSplit(scaleCfg: ScaleConfigLike): ScaleConfigLike {
  const origAfterFit = typeof scaleCfg.afterFit === 'function' ? scaleCfg.afterFit : undefined;
  return {
    ...scaleCfg,
    border: { ...(scaleCfg.border ?? {}), display: false },
    ticks: {
      ...(scaleCfg.ticks ?? {}),
      display: false,
      padding: 0,
    },
    title: {
      ...(scaleCfg.title ?? {}),
      display: false,
      padding: 0,
    },
    grid: {
      ...(scaleCfg.grid ?? {}),
      drawTicks: false,
    },
    afterFit(scale: { width: number }) {
      if (origAfterFit) origAfterFit(scale);
      scale.width = 0;
    },
  };
}

function drawSplitAxis(
  axisCanvas: HTMLCanvasElement,
  chart: Chart,
  scale: Scale | undefined,
  origScaleCfg: ScaleConfigLike | undefined,
  side: 'left' | 'right',
  bgColor: string,
  defaultTextColor: string,
  defaultBorderColor: string
): number {
  const chartArea = chart.chartArea;
  const cssH = chart.height;
  if (!scale || !origScaleCfg || !chartArea || !(cssH > 0)) {
    axisCanvas.style.display = 'none';
    axisCanvas.dataset.axisWidth = '0';
    return 0;
  }

  const ticks = (scale.ticks ?? []) as Array<{ value: number; label?: string | string[] }>;
  const tickFontSize = Math.max(12, Number(origScaleCfg.ticks?.font?.size) || 12);
  const tickFontWeight = String(origScaleCfg.ticks?.font?.weight ?? '400');
  const tickFontFamily = origScaleCfg.ticks?.font?.family ?? CHART_FONT;
  const tickFont = `${tickFontWeight} ${tickFontSize}px ${tickFontFamily}`;
  const tickColor =
    typeof origScaleCfg.ticks?.color === 'string' ? origScaleCfg.ticks.color : defaultTextColor;

  const titleText =
    origScaleCfg.title?.display && typeof origScaleCfg.title.text === 'string'
      ? origScaleCfg.title.text
      : '';
  const titleFontSize = Math.max(12, Number(origScaleCfg.title?.font?.size) || 12);
  const titleFontWeight = String(origScaleCfg.title?.font?.weight ?? '500');
  const titleFontFamily = origScaleCfg.title?.font?.family ?? CHART_FONT;
  const titleFont = `${titleFontWeight} ${titleFontSize}px ${titleFontFamily}`;
  const titleColor =
    typeof origScaleCfg.title?.color === 'string' ? origScaleCfg.title.color : tickColor;

  const borderColor =
    typeof origScaleCfg.border?.color === 'string' ? origScaleCfg.border.color : defaultBorderColor;

  const ctx = axisCanvas.getContext('2d');
  if (!ctx) {
    axisCanvas.style.display = 'none';
    axisCanvas.dataset.axisWidth = '0';
    return 0;
  }

  ctx.font = tickFont;
  const labels: string[] = [];
  let maxLabelW = 0;
  for (let i = 0; i < ticks.length; i++) {
    const lbl = resolveTickLabel(scale, origScaleCfg, ticks[i], i, ticks);
    labels.push(lbl);
    if (lbl) {
      maxLabelW = Math.max(maxLabelW, ctx.measureText(lbl).width);
    }
  }

  const outerPad = 4;
  const tickMarkLen = 4;
  const tickPad = 6;
  const titleSpace = titleText ? titleFontSize + 6 : 0;
  const neededW = Math.ceil(outerPad + titleSpace + maxLabelW + tickPad + tickMarkLen + 1);

  const dpr = chart.currentDevicePixelRatio || window.devicePixelRatio || 1;
  const targetW = Math.max(1, Math.round(neededW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));

  const prevCssW = Number(axisCanvas.dataset.axisWidth || 0);
  if (Math.abs(neededW - prevCssW) >= 1) {
    axisCanvas.style.width = `${neededW}px`;
    axisCanvas.dataset.axisWidth = String(neededW);
  }
  const prevCssH = Number(axisCanvas.dataset.axisHeight || 0);
  if (Math.abs(cssH - prevCssH) >= 0.5) {
    axisCanvas.style.height = `${cssH}px`;
    axisCanvas.dataset.axisHeight = String(cssH);
  }
  if (axisCanvas.width !== targetW || axisCanvas.height !== targetH) {
    axisCanvas.width = targetW;
    axisCanvas.height = targetH;
  }
  axisCanvas.style.display = 'block';

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, neededW, cssH);

  // Vertical axis hairline aligned with chartArea top..bottom
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  const axisX = side === 'left' ? neededW - 0.5 : 0.5;
  ctx.beginPath();
  ctx.moveTo(axisX, Math.floor(chartArea.top));
  ctx.lineTo(axisX, Math.ceil(chartArea.bottom));
  ctx.stroke();

  // Ticks + labels at exact scale pixel Y coordinates
  ctx.font = tickFont;
  ctx.textBaseline = 'middle';
  ctx.textAlign = side === 'left' ? 'right' : 'left';
  for (let i = 0; i < ticks.length; i++) {
    const lbl = labels[i];
    if (!lbl) continue;
    const rawY = scale.getPixelForValue(ticks[i].value);
    if (!Number.isFinite(rawY)) continue;
    if (rawY < chartArea.top - 10 || rawY > chartArea.bottom + 10) continue;

    const crispY = Math.round(rawY) + 0.5;
    ctx.strokeStyle = borderColor;
    ctx.beginPath();
    if (side === 'left') {
      ctx.moveTo(neededW - tickMarkLen, crispY);
      ctx.lineTo(neededW, crispY);
    } else {
      ctx.moveTo(0, crispY);
      ctx.lineTo(tickMarkLen, crispY);
    }
    ctx.stroke();

    const textY = Math.max(tickFontSize * 0.55, Math.min(cssH - tickFontSize * 0.55, rawY));
    ctx.fillStyle = tickColor;
    const textX = side === 'left' ? neededW - tickMarkLen - tickPad : tickMarkLen + tickPad;
    ctx.fillText(lbl, textX, textY);
  }

  // Optional rotated axis title
  if (titleText) {
    const centerY = (chartArea.top + chartArea.bottom) / 2;
    ctx.save();
    ctx.font = titleFont;
    ctx.fillStyle = titleColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (side === 'left') {
      ctx.translate(outerPad + titleFontSize / 2, centerY);
      ctx.rotate(-Math.PI / 2);
    } else {
      ctx.translate(neededW - outerPad - titleFontSize / 2, centerY);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fillText(titleText, 0, 0);
    ctx.restore();
  }

  return neededW;
}

function syncCanvasGeometryDataset(canvas: HTMLCanvasElement, chart: Chart): void {
  const { chartArea, scales } = chart;
  if (!chartArea) return;
  const plotW = String(Math.round(Math.max(0, chartArea.right - chartArea.left)));
  if (canvas.dataset.plotWidth !== plotW) canvas.dataset.plotWidth = plotW;
  const xScale = scales?.x;
  const yScale = scales?.y;
  if (xScale && Number.isFinite(xScale.min) && Number.isFinite(xScale.max)) {
    const xMin = String(Number(xScale.min.toFixed(4)));
    const xMax = String(Number(xScale.max.toFixed(4)));
    if (canvas.dataset.xMin !== xMin) canvas.dataset.xMin = xMin;
    if (canvas.dataset.xMax !== xMax) canvas.dataset.xMax = xMax;
  }
  if (yScale && Number.isFinite(yScale.min) && Number.isFinite(yScale.max)) {
    const yMin = String(Number(yScale.min.toFixed(4)));
    const yMax = String(Number(yScale.max.toFixed(4)));
    if (canvas.dataset.yMin !== yMin) canvas.dataset.yMin = yMin;
    if (canvas.dataset.yMax !== yMax) canvas.dataset.yMax = yMax;
  }
}

export function ChartCanvas({
  config,
  ariaLabel,
  minWidth,
  visibleWindowCount,
  totalPoints,
  scrollToEnd = false,
  activeMarker,
  onScrubX,
  interactiveZoom,
}: ChartCanvasProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const leftAxisRef = useRef<HTMLCanvasElement | null>(null);
  const rightAxisRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const splitScalesRef = useRef<{
    leftKey: string | null;
    leftCfg: ScaleConfigLike | undefined;
    rightKey: string | null;
    rightCfg: ScaleConfigLike | undefined;
  }>({
    leftKey: null,
    leftCfg: undefined,
    rightKey: null,
    rightCfg: undefined,
  });
  const activeMarkerRef = useRef<ActiveHourMarkerOptions | undefined>(activeMarker);
  activeMarkerRef.current = activeMarker;
  const onScrubXRef = useRef<((xValue: number) => void) | undefined>(onScrubX);
  onScrubXRef.current = onScrubX;
  const interactiveZoomRef = useRef<InteractiveZoomOptions | undefined>(interactiveZoom);
  interactiveZoomRef.current = interactiveZoom;
  const scrubPointerIdRef = useRef<number | null>(null);
  const mousePanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    active: boolean;
  } | null>(null);
  const [scrollViewportW, setScrollViewportW] = useState(0);

  const isScrollable = totalPoints !== undefined || Boolean(minWidth && minWidth > 0);

  const computedInnerWidth = useMemo<string | undefined>(() => {
    if (!isScrollable) return undefined;
    if (visibleWindowCount && totalPoints !== undefined && totalPoints > visibleWindowCount) {
      const baseViewport = scrollViewportW > 0 ? scrollViewportW : 260;
      const pxPerDay = Math.max(26, baseViewport / visibleWindowCount);
      return `${Math.round(pxPerDay * totalPoints)}px`;
    }
    return '100%';
  }, [isScrollable, visibleWindowCount, totalPoints, scrollViewportW]);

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

  const fixedBandLegendItem = useMemo(() => {
    if (!isScrollable) return null;
    const bandOpts = (
      config.options?.plugins as { targetRangeBand?: TargetBandOptions } | undefined
    )?.targetRangeBand;
    if (!bandOpts?.enabled || !bandOpts.label) return null;
    return {
      label: bandOpts.label,
      fillColor: bandOpts.fillColor,
      strokeColor: bandOpts.strokeColor,
      textColor: bandOpts.textColor,
    };
  }, [config, isScrollable]);

  const syncSplitAxes = useCallback((chart: Chart | null) => {
    const leftCanvas = leftAxisRef.current;
    const rightCanvas = rightAxisRef.current;
    const frameEl = frameRef.current;
    if (!leftCanvas || !rightCanvas) return;

    if (!chart || !frameEl || !chart.chartArea) {
      leftCanvas.style.display = 'none';
      rightCanvas.style.display = 'none';
      return;
    }

    const styles = getComputedStyle(frameEl);
    const bgColor = styles.getPropertyValue('--bg-surface').trim() || '#ffffff';
    const defaultTextColor = styles.getPropertyValue('--text-muted').trim() || '#625C66';
    const defaultBorderColor = styles.getPropertyValue('--border-subtle').trim() || '#DBD9D5';

    const { leftKey, leftCfg, rightKey, rightCfg } = splitScalesRef.current;
    drawSplitAxis(
      leftCanvas,
      chart,
      leftKey ? chart.scales[leftKey] : undefined,
      leftCfg,
      'left',
      bgColor,
      defaultTextColor,
      defaultBorderColor
    );
    drawSplitAxis(
      rightCanvas,
      chart,
      rightKey ? chart.scales[rightKey] : undefined,
      rightCfg,
      'right',
      bgColor,
      defaultTextColor,
      defaultBorderColor
    );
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
    if (onScrubXRef.current) {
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
      return;
    }
    const zoomOpts = interactiveZoomRef.current;
    if (zoomOpts?.enabled && zoomOpts.canPan && e.pointerType === 'mouse' && e.button === 0) {
      mousePanRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        active: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (scrubPointerIdRef.current === e.pointerId) {
      emitScrubAtClientX(e.clientX);
      return;
    }
    const pan = mousePanRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    const zoomOpts = interactiveZoomRef.current;
    const chart = chartRef.current;
    if (!zoomOpts?.enabled || !zoomOpts.canPan || !chart?.chartArea || !chart.scales?.x || !chart.scales?.y) {
      return;
    }
    if (!pan.active) {
      const dist = Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY);
      if (dist <= 5) return;
      pan.active = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures
      }
    }
    const pxDx = e.clientX - pan.lastX;
    const pxDy = e.clientY - pan.lastY;
    pan.lastX = e.clientX;
    pan.lastY = e.clientY;
    const plotW = Math.max(1, chart.chartArea.right - chart.chartArea.left);
    const plotH = Math.max(1, chart.chartArea.bottom - chart.chartArea.top);
    const xSpan = chart.scales.x.max - chart.scales.x.min;
    const ySpan = chart.scales.y.max - chart.scales.y.min;
    zoomOpts.onPan({
      deltaX: -(pxDx / plotW) * xSpan,
      deltaY: (pxDy / plotH) * ySpan,
    });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (scrubPointerIdRef.current === e.pointerId) {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      scrubPointerIdRef.current = null;
      return;
    }
    const pan = mousePanRef.current;
    if (pan && pan.pointerId === e.pointerId) {
      if (pan.active) {
        try {
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore release errors
        }
      }
      mousePanRef.current = null;
    }
  };

  const interactiveZoomEnabled = Boolean(interactiveZoom?.enabled);
  useEffect(() => {
    if (isScrollable || !interactiveZoomEnabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let pinchState: { prevDist: number; prevMidX: number; prevMidY: number } | null = null;
    let oneFinger: {
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      mode: 'pending' | 'pan' | 'scroll';
    } | null = null;
    let pendingRaf = 0;
    let pendingZoom: {
      factor: number;
      anchorX: number;
      anchorY: number;
      xFrac: number;
      yFrac: number;
    } | null = null;
    let pendingPan = { deltaX: 0, deltaY: 0 };

    const flush = () => {
      pendingRaf = 0;
      const opts = interactiveZoomRef.current;
      if (!opts?.enabled) {
        pendingZoom = null;
        pendingPan = { deltaX: 0, deltaY: 0 };
        return;
      }
      if (pendingZoom) {
        const z = pendingZoom;
        pendingZoom = null;
        opts.onZoom(z);
      }
      if (pendingPan.deltaX !== 0 || pendingPan.deltaY !== 0) {
        const p = pendingPan;
        pendingPan = { deltaX: 0, deltaY: 0 };
        opts.onPan(p);
      }
    };

    const scheduleFlush = () => {
      if (!pendingRaf) {
        pendingRaf = window.requestAnimationFrame(flush);
      }
    };

    const pointToChartCoords = (clientX: number, clientY: number) => {
      const chart = chartRef.current;
      if (!chart?.chartArea || !chart.scales?.x || !chart.scales?.y) return null;
      const rect = canvas.getBoundingClientRect();
      const { chartArea } = chart;
      const relX = Math.max(chartArea.left, Math.min(chartArea.right, clientX - rect.left));
      const relY = Math.max(chartArea.top, Math.min(chartArea.bottom, clientY - rect.top));
      const plotW = Math.max(1, chartArea.right - chartArea.left);
      const plotH = Math.max(1, chartArea.bottom - chartArea.top);
      const anchorX = chart.scales.x.getValueForPixel(relX);
      const anchorY = chart.scales.y.getValueForPixel(relY);
      if (
        typeof anchorX !== 'number' ||
        typeof anchorY !== 'number' ||
        !Number.isFinite(anchorX) ||
        !Number.isFinite(anchorY)
      ) {
        return null;
      }
      return {
        anchorX,
        anchorY,
        xFrac: (relX - chartArea.left) / plotW,
        yFrac: (chartArea.bottom - relY) / plotH,
        plotW,
        plotH,
        xSpan: chart.scales.x.max - chart.scales.x.min,
        ySpan: chart.scales.y.max - chart.scales.y.min,
      };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchState = {
          prevDist: Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY)),
          prevMidX: (t0.clientX + t1.clientX) / 2,
          prevMidY: (t0.clientY + t1.clientY) / 2,
        };
        oneFinger = null;
      } else if (e.touches.length === 1 && interactiveZoomRef.current?.canPan) {
        const t0 = e.touches[0];
        oneFinger = {
          startX: t0.clientX,
          startY: t0.clientY,
          lastX: t0.clientX,
          lastY: t0.clientY,
          mode: 'pending',
        };
        pinchState = null;
      } else {
        pinchState = null;
        oneFinger = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.max(1, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        if (pinchState) {
          const coords = pointToChartCoords(midX, midY);
          if (coords) {
            const factor = Math.max(0.5, Math.min(2.0, pinchState.prevDist / dist));
            pendingZoom = {
              factor: pendingZoom ? pendingZoom.factor * factor : factor,
              anchorX: coords.anchorX,
              anchorY: coords.anchorY,
              xFrac: coords.xFrac,
              yFrac: coords.yFrac,
            };
            const midDx = midX - pinchState.prevMidX;
            const midDy = midY - pinchState.prevMidY;
            pendingPan.deltaX += -(midDx / coords.plotW) * coords.xSpan;
            pendingPan.deltaY += (midDy / coords.plotH) * coords.ySpan;
            scheduleFlush();
          }
        }
        pinchState = { prevDist: dist, prevMidX: midX, prevMidY: midY };
        return;
      }

      if (e.touches.length === 1 && oneFinger && interactiveZoomRef.current?.canPan) {
        const t0 = e.touches[0];
        if (oneFinger.mode === 'pending') {
          const dx = t0.clientX - oneFinger.startX;
          const dy = t0.clientY - oneFinger.startY;
          if (Math.hypot(dx, dy) > 8) {
            oneFinger.mode = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'pan' : 'scroll';
          }
        }
        if (oneFinger.mode === 'pan') {
          e.preventDefault();
          const coords = pointToChartCoords(t0.clientX, t0.clientY);
          if (coords) {
            const pxDx = t0.clientX - oneFinger.lastX;
            const pxDy = t0.clientY - oneFinger.lastY;
            pendingPan.deltaX += -(pxDx / coords.plotW) * coords.xSpan;
            pendingPan.deltaY += (pxDy / coords.plotH) * coords.ySpan;
            scheduleFlush();
          }
          oneFinger.lastX = t0.clientX;
          oneFinger.lastY = t0.clientY;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchState = null;
      }
      if (e.touches.length === 0) {
        oneFinger = null;
      } else if (e.touches.length === 1 && interactiveZoomRef.current?.canPan) {
        const t0 = e.touches[0];
        oneFinger = {
          startX: t0.clientX,
          startY: t0.clientY,
          lastX: t0.clientX,
          lastY: t0.clientY,
          mode: 'pending',
        };
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const opts = interactiveZoomRef.current;
      if (!opts?.enabled) return;
      e.preventDefault();
      const coords = pointToChartCoords(e.clientX, e.clientY);
      if (!coords) return;
      const factor = Math.min(2, Math.max(0.5, Math.exp(e.deltaY * 0.008)));
      opts.onZoom({
        factor,
        anchorX: coords.anchorX,
        anchorY: coords.anchorY,
        xFrac: coords.xFrac,
        yFrac: coords.yFrac,
      });
    };

    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      if (pendingRaf) window.cancelAnimationFrame(pendingRaf);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [isScrollable, interactiveZoomEnabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    chartRef.current?.destroy();

    let effectiveConfig: ChartConfiguration = config;
    if (isScrollable) {
      const origPlugins = (config.options?.plugins ?? {}) as Record<string, unknown>;
      const origLegend = origPlugins.legend as Record<string, unknown> | undefined;
      const shouldHideLegend = fixedLegendItems.length > 0;

      const origScales = (config.options?.scales ?? {}) as Record<string, ScaleConfigLike>;
      const clonedScales: Record<string, ScaleConfigLike> = {};
      let leftKey: string | null = null;
      let leftCfg: ScaleConfigLike | undefined;
      let rightKey: string | null = null;
      let rightCfg: ScaleConfigLike | undefined;

      for (const [key, rawScale] of Object.entries(origScales)) {
        if (!rawScale || typeof rawScale !== 'object') continue;
        const isX = key === 'x' || rawScale.axis === 'x' || rawScale.position === 'bottom' || rawScale.position === 'top';
        if (isX) {
          clonedScales[key] = rawScale;
        } else if (rawScale.position === 'right') {
          if (!rightKey) {
            rightKey = key;
            rightCfg = rawScale;
          }
          clonedScales[key] = hideScaleForSplit(rawScale);
        } else {
          if (!leftKey || key === 'y') {
            leftKey = key;
            leftCfg = rawScale;
          }
          clonedScales[key] = hideScaleForSplit(rawScale);
        }
      }

      splitScalesRef.current = {
        leftKey,
        leftCfg,
        rightKey,
        rightCfg,
      };

      const axisSyncPlugin: Plugin = {
        id: 'splitAxisSync',
        afterRender(instance) {
          syncSplitAxes(instance);
        },
      };
      effectiveConfig = {
        ...config,
        options: {
          ...config.options,
          scales: clonedScales as ChartConfiguration['options'] extends { scales?: infer S } ? S : never,
          plugins: {
            ...origPlugins,
            ...(shouldHideLegend ? { legend: { ...(origLegend ?? {}), display: false } } : {}),
          },
        } as ChartConfiguration['options'],
        plugins: [...(config.plugins ?? []), axisSyncPlugin],
      };
    } else {
      const geometryPlugin: Plugin = {
        id: 'canvasGeometrySync',
        afterRender(instance) {
          syncCanvasGeometryDataset(canvas, instance);
        },
      };
      effectiveConfig = {
        ...config,
        plugins: [...(config.plugins ?? []), geometryPlugin],
      };
    }

    const chart = new Chart(canvas, effectiveConfig) as Chart & {
      _activeHourMarker?: ActiveHourMarkerOptions;
      _suppressBandPill?: boolean;
    };
    if (isScrollable) {
      chart._suppressBandPill = true;
    } else {
      syncCanvasGeometryDataset(canvas, chart);
    }
    canvas.dataset.chartMounts = String((Number(canvas.dataset.chartMounts) || 0) + 1);
    if (activeMarkerRef.current) {
      chart._activeHourMarker = activeMarkerRef.current;
      chart.render();
    }
    chartRef.current = chart;
    if (isScrollable) {
      window.requestAnimationFrame(() => syncSplitAxes(chart));
    }
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [config, isScrollable, fixedLegendItems.length, syncSplitAxes]);

  useEffect(() => {
    if (!isScrollable) return;
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    const measure = () => {
      const w = Math.floor(scrollEl.clientWidth);
      if (w > 0) {
        setScrollViewportW((prev) => (Math.abs(prev - w) >= 2 ? w : prev));
      }
      syncSplitAxes(chartRef.current);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [isScrollable, syncSplitAxes]);

  useEffect(() => {
    const chart = chartRef.current as (Chart & {
      _activeHourMarker?: ActiveHourMarkerOptions;
    }) | null;
    if (!chart || !activeMarker) return;
    chart._activeHourMarker = activeMarker;
    chart.render();
  }, [activeMarker]);

  useEffect(() => {
    if (!scrollToEnd || !isScrollable) return;
    const el = scrollRef.current;
    if (!el) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (el.scrollWidth > el.clientWidth) {
          el.scrollLeft = el.scrollWidth - el.clientWidth;
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [scrollToEnd, isScrollable, visibleWindowCount, totalPoints, computedInnerWidth]);

  if (isScrollable) {
    const innerWidth = computedInnerWidth ?? '100%';
    const innerMinWidth =
      minWidth && minWidth > 0 && !(visibleWindowCount && totalPoints !== undefined && totalPoints > visibleWindowCount)
        ? `${minWidth}px`
        : '100%';
    return (
      <div className="chart-scroll-shell">
        <div ref={frameRef} className="chart-scroll-frame">
          <canvas
            ref={leftAxisRef}
            className="chart-axis-fixed is-left"
            data-axis="left"
            aria-hidden="true"
          />
          <div ref={scrollRef} className="chart-scroll">
            <div
              className="chart-scroll-inner"
              style={{ width: innerWidth, minWidth: innerMinWidth, height: '100%', position: 'relative' }}
            >
              <canvas ref={canvasRef} aria-label={ariaLabel} role="img" />
            </div>
          </div>
          <canvas
            ref={rightAxisRef}
            className="chart-axis-fixed is-right"
            data-axis="right"
            aria-hidden="true"
          />
        </div>
        {(fixedLegendItems.length > 0 || fixedBandLegendItem) && (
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
            {fixedBandLegendItem && (
              <span className="chart-fixed-legend-item chart-fixed-legend-band">
                <span
                  className="chart-fixed-legend-band-swatch"
                  style={{
                    backgroundColor: fixedBandLegendItem.fillColor,
                    borderColor: fixedBandLegendItem.strokeColor,
                  }}
                />
                <span style={{ color: fixedBandLegendItem.textColor }}>
                  {fixedBandLegendItem.label}
                </span>
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  const hasPointerHandlers = Boolean(onScrubX || (interactiveZoom?.enabled && interactiveZoom.canPan));
  const canvasStyle = onScrubX
    ? { touchAction: 'pan-y' as const, cursor: 'ew-resize' as const }
    : interactiveZoom?.enabled
      ? {
          touchAction: 'pan-y' as const,
          ...(interactiveZoom.canPan ? { cursor: 'grab' as const } : {}),
        }
      : undefined;

  return (
    <canvas
      ref={canvasRef}
      aria-label={ariaLabel}
      role="img"
      data-scrubbable={onScrubX ? 'true' : undefined}
      style={canvasStyle}
      onPointerDown={hasPointerHandlers ? handlePointerDown : undefined}
      onPointerMove={hasPointerHandlers ? handlePointerMove : undefined}
      onPointerUp={hasPointerHandlers ? handlePointerEnd : undefined}
      onPointerCancel={hasPointerHandlers ? handlePointerEnd : undefined}
    />
  );
}
