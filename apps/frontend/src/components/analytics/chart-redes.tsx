'use client';

import { FC, useEffect, useRef } from 'react';
import DrawChart from 'chart.js/auto';
import useCookie from 'react-use-cookie';

/** CNS: una línea por red, con fechas, ejes, leyenda y tooltip. */
export interface SerieRed {
  nombre: string;
  color: string;
  valores: (number | null)[];
}

export const compacto = (n: number) =>
  new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export const ChartRedes: FC<{ fechas: string[]; series: SerieRed[]; area?: boolean }> = ({ fechas, series, area }) => {
  const [mode] = useCookie('mode', 'dark');
  const ref = useRef<HTMLCanvasElement>(null);
  const chart = useRef<DrawChart | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const oscuro = mode === 'dark';
    const texto = oscuro ? '#9c9c9c' : '#6b7280';
    const grilla = oscuro ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    chart.current = new DrawChart(ref.current, {
      type: 'line',
      data: {
        labels: fechas,
        datasets: series.map((s) => ({
          label: s.nombre,
          data: s.valores,
          borderColor: s.color,
          backgroundColor: s.color + (area && series.length === 1 ? '33' : '22'),
          fill: !!area && series.length === 1,
          borderWidth: 2,
          tension: 0.35,
          spanGaps: true,
          pointRadius: fechas.length > 20 ? 0 : 2.5,
          pointHoverRadius: 5,
          pointBackgroundColor: s.color,
        })),
      },
      options: {
        maintainAspectRatio: false,
        responsive: true,
        animation: { duration: 500 },
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: texto, maxTicksLimit: 8, maxRotation: 0, font: { size: 11 } },
          },
          y: {
            beginAtZero: true,
            grid: { color: grilla },
            border: { display: false },
            ticks: { color: texto, maxTicksLimit: 5, font: { size: 11 }, callback: (v) => compacto(Number(v)) },
          },
        },
        plugins: {
          legend: {
            display: series.length > 1,
            position: 'bottom',
            labels: { color: texto, usePointStyle: true, pointStyle: 'circle', boxWidth: 8, padding: 14, font: { size: 12 } },
          },
          tooltip: {
            backgroundColor: oscuro ? '#1e1d1d' : '#fff',
            titleColor: oscuro ? '#fff' : '#000',
            bodyColor: oscuro ? '#d4d4d4' : '#333',
            borderColor: oscuro ? '#2b2b2b' : '#e7e9eb',
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            usePointStyle: true,
            callbacks: {
              label: (c) => ` ${c.dataset.label}: ${new Intl.NumberFormat('es-AR').format(Number(c.parsed.y || 0))}`,
            },
          },
        },
      },
    });
    return () => chart.current?.destroy();
  }, [fechas, series, mode, area]);

  return <canvas className="w-full h-full" ref={ref} />;
};
