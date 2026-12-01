'use client';

import { FC, useMemo } from 'react';
import useSWR from 'swr';
import dayjs from 'dayjs';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { ChartRedes, compacto, SerieRed } from '@gitroom/frontend/components/analytics/chart-redes';

/** CNS: analíticas de todas las redes conectadas juntas, para compararlas. */

interface Metrica {
  label: string;
  data: { total: number; date: string }[];
  average?: boolean;
}
interface Red {
  id: string;
  name: string;
  identifier: string;
  picture?: string;
  disabled?: boolean;
  refreshNeeded?: boolean;
}

const COLOR_RED: Record<string, string> = {
  facebook: '#1877F2',
  instagram: '#E4405F',
  'instagram-standalone': '#C13584',
  tiktok: '#25C2D6',
  'tiktok-business': '#111827',
  youtube: '#FF0000',
  'linkedin-page': '#0A66C2',
  threads: '#6B7280',
  x: '#000000',
  pinterest: '#E60023',
  gmb: '#34A853',
};
const PALETA = ['#0E82EC', '#32D583', '#F79009', '#7A5AF8', '#EE46BC', '#16B364', '#F04438', '#2E90FA'];

type Categoria = 'seguidores' | 'alcance' | 'interacciones';
const CATEGORIAS: { id: Categoria; titulo: string; ayuda: string }[] = [
  { id: 'alcance', titulo: 'Alcance y vistas', ayuda: 'Impresiones, alcance y reproducciones' },
  { id: 'interacciones', titulo: 'Interacciones', ayuda: 'Me gusta, comentarios, compartidos y guardados' },
  { id: 'seguidores', titulo: 'Seguidores', ayuda: 'Seguidores que informa cada red' },
];

const categoriaDe = (label: string): Categoria | null => {
  const l = label.toLowerCase().replace(/_/g, ' ');
  if (/average|minutes|rate|percentage|lost|following/.test(l)) return null;
  if (/follower|subscriber/.test(l)) return 'seguidores';
  if (/impression|reach|view/.test(l)) return 'alcance';
  if (/engagement|like|comment|share|save|repl|retweet|quote|bookmark|favorite|click/.test(l)) return 'interacciones';
  return null;
};

const dia = (d: string) => {
  const x = dayjs(d);
  return x.isValid() ? x.format('YYYY-MM-DD') : d;
};

export const TodasLasRedes: FC<{ redes: Red[]; dias: number }> = ({ redes, dias }) => {
  const fetch = useFetch();
  const activas = useMemo(() => redes.filter((r) => !r.disabled && !r.refreshNeeded), [redes]);

  const { data, isLoading } = useSWR(
    `analytics-todas-${activas.map((r) => r.id).join(',')}-${dias}`,
    async () => {
      const res = await Promise.allSettled(
        activas.map(async (r) => {
          const m = await (await fetch(`/analytics/${r.id}?date=${dias}`)).json();
          return { red: r, metricas: (Array.isArray(m) ? m : []) as Metrica[] };
        })
      );
      return res.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : []));
    },
    { revalidateOnFocus: false, revalidateIfStale: false }
  );

  const vista = useMemo(() => {
    const lista = data || [];
    const fechas = new Set<string>();
    const usados = new Set<string>();
    // por red: categoría -> fecha -> valor
    const porRed = lista.map(({ red, metricas }, i) => {
      let color = COLOR_RED[red.identifier] || PALETA[i % PALETA.length];
      if (usados.has(color)) color = PALETA[i % PALETA.length];
      usados.add(color);
      const valores: Record<Categoria, Record<string, number>> = { seguidores: {}, alcance: {}, interacciones: {} };
      const totales: Record<Categoria, number | null> = { seguidores: null, alcance: null, interacciones: null };
      // en alcance se toma la métrica más grande de la red (no se suman impresiones + alcance + vistas, que se pisan)
      const mejorAlcance = metricas
        .filter((m) => categoriaDe(m.label) === 'alcance' && !m.average)
        .sort((a, b) => b.data.reduce((s, d) => s + d.total, 0) - a.data.reduce((s, d) => s + d.total, 0))[0];
      for (const m of metricas) {
        if (m.average) continue;
        const cat = categoriaDe(m.label);
        if (!cat || (cat === 'alcance' && m !== mejorAlcance)) continue;
        if (cat === 'seguidores' && Object.keys(valores.seguidores).length) continue; // una sola métrica de seguidores
        for (const d of m.data || []) {
          const f = dia(d.date);
          fechas.add(f);
          valores[cat][f] = (valores[cat][f] || 0) + (Number(d.total) || 0);
        }
        const nums = (m.data || []).map((d) => Number(d.total) || 0);
        // seguidores: algunas redes dan el total acumulado por día (se toma el último) y otras los nuevos de cada día (se suman)
        const acumulado =
          cat === 'seguidores' && nums.length >= 3 && Math.min(...nums) > 0 && Math.min(...nums) / Math.max(...nums) > 0.8;
        const total = acumulado ? nums[nums.length - 1] : nums.reduce((s, n) => s + n, 0);
        totales[cat] = (totales[cat] || 0) + total;
      }
      return { red, color, valores, totales, sinDatos: !metricas.length };
    });
    const ordenadas = [...fechas].sort();
    const series = (cat: Categoria): SerieRed[] =>
      porRed
        .filter((r) => Object.keys(r.valores[cat]).length)
        .map((r) => ({
          nombre: r.red.name,
          color: r.color,
          valores: ordenadas.map((f) => (f in r.valores[cat] ? r.valores[cat][f] : null)),
        }));
    const sumar = (cat: Categoria) =>
      porRed.reduce<number | null>((s, r) => (r.totales[cat] === null ? s : (s || 0) + (r.totales[cat] as number)), null);
    return {
      porRed,
      etiquetas: ordenadas.map((f) => dayjs(f).format('DD/MM')),
      porCat: { seguidores: series('seguidores'), alcance: series('alcance'), interacciones: series('interacciones') },
      totales: { seguidores: sumar('seguidores'), alcance: sumar('alcance'), interacciones: sumar('interacciones') },
    };
  }, [data]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-[48px]">
        <LoadingComponent />
      </div>
    );
  }

  const fmt = (n: number | null) => (n === null ? '—' : new Intl.NumberFormat('es-AR').format(Math.round(n)));
  const sinConectar = redes.filter((r) => r.disabled || r.refreshNeeded);

  return (
    <div className="flex flex-col gap-[16px]">
      {/* totales de todas las redes */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-[16px]">
        {CATEGORIAS.map((c) => (
          <div key={c.id} className="bg-newTableHeader border border-newTableBorder rounded-[12px] px-[16px] py-[14px]">
            <div className="text-[14px] opacity-70">{c.titulo} · todas las redes</div>
            <div className="text-[34px] leading-[42px] font-semibold tracking-tight">{fmt(vista.totales[c.id])}</div>
            <div className="text-[12px] opacity-50">{c.ayuda}</div>
          </div>
        ))}
      </div>

      {/* comparativa por categoría */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-[16px]">
        {CATEGORIAS.map((c) => {
          const s = vista.porCat[c.id];
          return (
            <div
              key={c.id}
              className="bg-newTableHeader border border-newTableBorder rounded-[12px] p-[16px] flex flex-col gap-[8px]"
            >
              <div className="flex items-baseline justify-between gap-[8px]">
                <span className="text-[15px] font-medium">{c.titulo}</span>
                <span className="text-[12px] opacity-50">por día</span>
              </div>
              {s.length && vista.etiquetas.length ? (
                <div className="h-[260px] relative">
                  <ChartRedes fechas={vista.etiquetas} series={s} />
                </div>
              ) : (
                <div className="h-[120px] flex items-center justify-center text-[13px] opacity-50">
                  Ninguna red informa este dato en el período.
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* tabla por red */}
      <div className="bg-newTableHeader border border-newTableBorder rounded-[12px] overflow-x-auto">
        <table className="w-full text-[14px]">
          <thead>
            <tr className="text-start opacity-60 text-[12px]">
              <th className="text-start px-[16px] py-[10px] font-medium">Red</th>
              {CATEGORIAS.map((c) => (
                <th key={c.id} className="text-end px-[16px] py-[10px] font-medium">
                  {c.titulo}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {vista.porRed.map((r) => (
              <tr key={r.red.id} className="border-t border-newTableBorder">
                <td className="px-[16px] py-[10px]">
                  <div className="flex items-center gap-[10px]">
                    <span className="w-[10px] h-[10px] rounded-full" style={{ background: r.color }} />
                    <img
                      src={`/icons/platforms/${r.red.identifier}.png`}
                      alt=""
                      className="w-[20px] h-[20px] rounded-[4px]"
                    />
                    <span className="truncate max-w-[220px]">{r.red.name}</span>
                    {r.sinDatos && <span className="text-[12px] opacity-50">sin datos en el período</span>}
                  </div>
                </td>
                {CATEGORIAS.map((c) => (
                  <td key={c.id} className="text-end px-[16px] py-[10px] tabular-nums" title={fmt(r.totales[c.id])}>
                    {r.totales[c.id] === null ? '—' : compacto(r.totales[c.id] as number)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!sinConectar.length && (
        <div className="text-[12px] opacity-60">
          No se incluyen (hay que reconectarlas o están desactivadas): {sinConectar.map((r) => r.name).join(', ')}.
        </div>
      )}
    </div>
  );
};
