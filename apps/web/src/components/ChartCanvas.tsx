import { useEffect, useRef } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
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
}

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
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(chartArea.left, yTop);
    ctx.lineTo(chartArea.right, yTop);
    ctx.moveTo(chartArea.left, yBottom);
    ctx.lineTo(chartArea.right, yBottom);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = opts.textColor;
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(opts.label, chartArea.left + 8, yTop + 4);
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
  Tooltip,
  Legend,
  targetRangeBandPlugin
);

interface ChartCanvasProps {
  config: ChartConfiguration;
  ariaLabel: string;
}

export function ChartCanvas({ config, ariaLabel }: ChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    chartRef.current?.destroy();
    chartRef.current = new Chart(canvas, config);
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [config]);

  return <canvas ref={canvasRef} aria-label={ariaLabel} role="img" />;
}
