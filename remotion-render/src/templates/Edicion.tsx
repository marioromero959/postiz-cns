import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Audio,
  interpolate,
  CalculateMetadataFunction,
  OffthreadVideo,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Cierre, colores, CUERPO, Fuentes, FPS, Marca, recurso, TITULO, useEntrada } from './brand';
import { pistaElegida } from './musica';

/**
 * Edición de un video grabado (vertical): el video con los tramos cortados, subtítulos (palabra por palabra
 * si se quiere), gancho al principio y cierre con la marca.
 * La misma composición se usa en el reproductor del editor de Postiz y en el render final: lo que se ve
 * en el editor es exactamente lo que sale.
 * Todos los tiempos (cortes, subtítulos, palabras) están en segundos del video base (sin cortar).
 */
export type Palabra = { i: number; f: number; t: string };
export type Cue = { inicio: number; fin: number; texto: string; palabras?: Palabra[] };
export type EstiloSub = { texto: string; borde: string | null; caja: string | null; negrita: boolean };

export type EdicionProps = {
  video: string;
  duracionBase: number;
  cortes: [number, number][];
  cues: Cue[];
  subtitulos: boolean;
  estilo: EstiloSub;
  posicion: 'abajo' | 'centro' | 'arriba';
  karaoke: boolean;
  resaltado?: string;
  gancho?: string;
  cierre?: { activo: boolean; texto: string; web: string };
  marca?: Marca;
  /** Música de fondo: pista ('Automática', 'Sin música' o el nombre) y volumen 0-100. Baja sola cuando alguien habla. */
  musica?: { pista: string; volumen: number };
  // solo en el reproductor del editor: tocar un subtítulo para corregirlo
  alTocarSubtitulo?: (i: number) => void;
};

export const CIERRE_SEG = 2.5;
const GANCHO_SEG = 3;

/** Tramos que quedan (en tiempo base) y dónde empieza cada uno en frames del video final. */
export const tramosEdicion = (p: Pick<EdicionProps, 'duracionBase' | 'cortes'>) => {
  const total = Math.max(0, Number(p.duracionBase) || 0);
  const cortes = [...(p.cortes || [])]
    .map(([a, b]) => [Math.max(0, a), Math.min(total, b)] as [number, number])
    .filter(([a, b]) => b - a > 0.01)
    .sort((x, y) => x[0] - y[0]);
  const quedan: [number, number][] = [];
  let previo = 0;
  for (const [a, b] of cortes) {
    if (a > previo) quedan.push([previo, a]);
    previo = Math.max(previo, b);
  }
  if (total > previo) quedan.push([previo, total]);
  let desde = 0;
  return quedan
    .map(([a, b]) => {
      const frames = Math.round(b * FPS) - Math.round(a * FPS);
      const t = { a, b, desde, frames };
      desde += frames;
      return t;
    })
    .filter((t) => t.frames > 0);
};

/** Duración total en frames del video final (cuerpo + cierre). */
export const duracionEdicion = (p: EdicionProps) => {
  const cuerpo = tramosEdicion(p).reduce((s, t) => s + t.frames, 0);
  return Math.max(1, cuerpo + (p.cierre?.activo ? Math.round(CIERRE_SEG * FPS) : 0));
};

/** Frame del video final -> segundo del video base (null si es el cierre). */
export const frameABase = (p: Pick<EdicionProps, 'duracionBase' | 'cortes'>, frame: number) => {
  for (const t of tramosEdicion(p)) {
    if (frame >= t.desde && frame < t.desde + t.frames) return t.a + (frame - t.desde) / FPS;
  }
  return null;
};

/** Segundo del video base -> frame del video final (si cae en un corte, va al final del corte). */
export const baseAFrame = (p: Pick<EdicionProps, 'duracionBase' | 'cortes'>, s: number) => {
  const tramos = tramosEdicion(p);
  for (const t of tramos) {
    if (s < t.a) return t.desde;
    if (s < t.b) return t.desde + Math.floor((s - t.a) * FPS);
  }
  const u = tramos[tramos.length - 1];
  return u ? u.desde + u.frames - 1 : 0;
};

/** Palabras con su tiempo: las de Whisper si coinciden con el texto; si no (texto corregido), repartidas. */
export const palabrasDe = (c: Cue): Palabra[] => {
  const textos = c.texto.trim().split(/\s+/).filter(Boolean);
  if (c.palabras && c.palabras.length === textos.length) {
    return c.palabras.map((p, k) => ({ ...p, t: textos[k] }));
  }
  const largo = textos.reduce((s, w) => s + w.length + 1, 0) || 1;
  let t = c.inicio;
  return textos.map((w) => {
    const d = ((c.fin - c.inicio) * (w.length + 1)) / largo;
    const p = { i: t, f: t + d, t: w };
    t += d;
    return p;
  });
};

const sombra = (color: string, ancho: number) => {
  const pasos = 16;
  const lista: string[] = [];
  for (let k = 0; k < pasos; k++) {
    const ang = (k / pasos) * Math.PI * 2;
    lista.push(`${(Math.cos(ang) * ancho).toFixed(1)}px ${(Math.sin(ang) * ancho).toFixed(1)}px 0 ${color}`);
  }
  return lista.join(', ');
};

const Subtitulo: React.FC<{ p: EdicionProps; base: number }> = ({ p, base }) => {
  const i = p.cues.findIndex((c) => base >= c.inicio && base < c.fin);
  if (i < 0 || !p.cues[i].texto.trim()) return null;
  const c = p.cues[i];
  const e = p.estilo;
  const tam = 78;
  const lugar: React.CSSProperties =
    p.posicion === 'arriba'
      ? { top: '16%' }
      : p.posicion === 'centro'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: '22%' };
  const acento = p.resaltado || p.marca?.colorAcento || '#ffd400';
  const palabras = p.karaoke ? palabrasDe(c) : null;
  const activa = palabras ? palabras.findIndex((w) => base >= w.i && base < w.f) : -1;
  return (
    <div style={{ position: 'absolute', left: '7%', right: '7%', display: 'flex', justifyContent: 'center', ...lugar }}>
      <div
        onClick={
          p.alTocarSubtitulo
            ? (ev) => {
                ev.stopPropagation();
                p.alTocarSubtitulo!(i);
              }
            : undefined
        }
        style={{
          fontFamily: CUERPO,
          fontWeight: e.negrita ? 800 : 600,
          fontSize: tam,
          lineHeight: 1.18,
          textAlign: 'center',
          color: e.texto,
          textShadow: e.borde && !e.caja ? `${sombra(e.borde, 6)}, 0 6px 14px rgba(0,0,0,.35)` : undefined,
          cursor: p.alTocarSubtitulo ? 'text' : undefined,
        }}
      >
        <span
          style={
            e.caja
              ? {
                  background: e.caja,
                  padding: '6px 22px',
                  borderRadius: 14,
                  boxDecorationBreak: 'clone',
                  WebkitBoxDecorationBreak: 'clone',
                }
              : undefined
          }
        >
          {palabras
            ? palabras.map((w, k) => (
                <React.Fragment key={k}>
                  <span
                    style={{ color: k === activa ? acento : undefined }}
                  >
                    {w.t}
                  </span>
                  {k < palabras.length - 1 ? ' ' : ''}
                </React.Fragment>
              ))
            : c.texto}
        </span>
      </div>
    </div>
  );
};

const Gancho: React.FC<{ texto: string; p: EdicionProps }> = ({ texto, p }) => {
  const frame = useCurrentFrame();
  const entra = useEntrada(0, 14);
  const sale = Math.min(1, Math.max(0, (GANCHO_SEG * FPS - frame) / 8));
  const color = colores('oscuro', undefined, p.marca);
  return (
    <div
      style={{
        position: 'absolute',
        top: '11%',
        left: '6%',
        right: '6%',
        display: 'flex',
        justifyContent: 'center',
        opacity: Math.min(entra, sale),
        transform: `scale(${0.85 + 0.15 * entra})`,
      }}
    >
      <div
        style={{
          fontFamily: TITULO,
          fontSize: texto.length > 34 ? 84 : 104,
          lineHeight: 1,
          textAlign: 'center',
          color: '#fff',
          background: color.acento,
          padding: '18px 34px 14px',
          borderRadius: 22,
          boxShadow: '0 12px 30px rgba(0,0,0,.35)',
        }}
      >
        {texto}
      </div>
    </div>
  );
};

/** Música de fondo del video editado: suena más fuerte sin voz y baja sola mientras alguien habla. */
const MusicaEdicion: React.FC<{ p: EdicionProps }> = ({ p }) => {
  const { durationInFrames: n, fps } = useVideoConfig();
  const pista = pistaElegida(p.musica?.pista, p.video);
  const vol = Math.max(0, Math.min(100, Number(p.musica?.volumen ?? 40))) / 100;
  // Para cada frame del video final: cuánta voz hay (0 a 1), suavizado para que baje y suba sin saltos
  const voz = useMemo(() => {
    const crudo = new Float32Array(n + 1);
    const tramos = tramosEdicion(p);
    for (const c of p.cues || []) {
      if (!c.texto.trim()) continue;
      const a = c.inicio - 0.15;
      const b = c.fin + 0.3;
      for (const t of tramos) {
        const desde = Math.max(a, t.a);
        const hasta = Math.min(b, t.b);
        if (hasta <= desde) continue;
        const f0 = t.desde + Math.floor((desde - t.a) * fps);
        const f1 = Math.min(n, t.desde + Math.ceil((hasta - t.a) * fps));
        for (let f = Math.max(0, f0); f < f1; f++) crudo[f] = 1;
      }
    }
    const w = Math.round(fps * 0.25);
    const acum = new Float64Array(n + 2);
    for (let f = 0; f <= n; f++) acum[f + 1] = acum[f] + crudo[f];
    const suave = new Float32Array(n + 1);
    for (let f = 0; f <= n; f++) {
      const i0 = Math.max(0, f - w);
      const i1 = Math.min(n, f + w);
      suave[f] = (acum[i1 + 1] - acum[i0]) / (i1 - i0 + 1);
    }
    return suave;
  }, [p.cues, p.cortes, p.duracionBase, n, fps]);
  if (!pista || vol <= 0) return null;
  const libre = vol * 0.6;
  const conVoz = libre * 0.22;
  return (
    <Audio
      src={recurso('musica/' + pista.archivo)}
      loop
      volume={(f) => {
        const borde = interpolate(f, [0, fps * 0.8, n - fps * 1.2, n], [0, 1, 1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const v = voz[Math.max(0, Math.min(n, f))] || 0;
        return borde * (libre + (conVoz - libre) * v);
      }}
    />
  );
};

export const Edicion: React.FC<EdicionProps> = (p) => {
  const frame = useCurrentFrame();
  const tramos = tramosEdicion(p);
  const cuerpo = tramos.reduce((s, t) => s + t.frames, 0);
  const base = frameABase(p, frame);
  const color = colores('oscuro', undefined, p.marca);
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <Fuentes marca={p.marca} />
      {tramos.map((t, k) => (
        <Sequence key={`${k}-${t.a}`} from={t.desde} durationInFrames={t.frames} premountFor={FPS}>
          <OffthreadVideo
            src={p.video}
            trimBefore={Math.round(t.a * FPS)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </Sequence>
      ))}
      <MusicaEdicion p={p} />
      {p.subtitulos && base !== null && <Subtitulo p={p} base={base} />}
      {p.gancho?.trim() && (
        <Sequence from={0} durationInFrames={Math.min(cuerpo, Math.round(GANCHO_SEG * FPS))}>
          <Gancho texto={p.gancho.trim()} p={p} />
        </Sequence>
      )}
      {p.cierre?.activo && (
        <Sequence from={cuerpo} durationInFrames={Math.round(CIERRE_SEG * FPS)}>
          <AbsoluteFill style={{ background: color.fondo, justifyContent: 'center', padding: '180px 80px 360px' }}>
            <Cierre cierre={p.cierre.texto} web={p.cierre.web} color={color} logo={p.marca?.logo} />
          </AbsoluteFill>
        </Sequence>
      )}
    </AbsoluteFill>
  );
};

export const calcularEdicion: CalculateMetadataFunction<EdicionProps> = ({ props }) => ({
  durationInFrames: duracionEdicion(props),
  fps: FPS,
  width: 1080,
  height: 1920,
});

/** Lo que manda Postiz, limpio: números válidos, textos acotados y solo campos conocidos. */
export const limpiarEdicion = (x: any): EdicionProps => {
  const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const txt = (v: any, n: number) => String(v ?? '').slice(0, n);
  const color = (v: any) => (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(String(v || '')) ? String(v) : null);
  return {
    video: txt(x?.video, 1000),
    duracionBase: num(x?.duracionBase),
    cortes: (Array.isArray(x?.cortes) ? x.cortes : []).slice(0, 500).map((c: any) => [num(c?.[0]), num(c?.[1])]),
    cues: (Array.isArray(x?.cues) ? x.cues : []).slice(0, 3000).map((c: any) => ({
      inicio: num(c?.inicio),
      fin: num(c?.fin),
      texto: txt(c?.texto, 300),
      palabras: Array.isArray(c?.palabras)
        ? c.palabras.slice(0, 60).map((w: any) => ({ i: num(w?.i), f: num(w?.f), t: txt(w?.t, 60) }))
        : undefined,
    })),
    subtitulos: x?.subtitulos !== false,
    estilo: {
      texto: color(x?.estilo?.texto) || '#ffffff',
      borde: color(x?.estilo?.borde),
      caja: color(x?.estilo?.caja),
      negrita: x?.estilo?.negrita !== false,
    },
    posicion: ['abajo', 'centro', 'arriba'].includes(x?.posicion) ? x.posicion : 'abajo',
    karaoke: !!x?.karaoke,
    resaltado: color(x?.resaltado) || undefined,
    gancho: txt(x?.gancho, 90),
    musica: {
      pista: txt(x?.musica?.pista, 60) || 'Automática',
      volumen: Math.max(0, Math.min(100, x?.musica?.volumen === undefined ? 40 : num(x.musica.volumen))),
    },
    cierre: x?.cierre ? { activo: !!x.cierre.activo, texto: txt(x.cierre.texto, 80), web: txt(x.cierre.web, 80) } : undefined,
    marca: x?.marca
      ? {
          colorFondo: color(x.marca.colorFondo) || undefined,
          colorTexto: color(x.marca.colorTexto) || undefined,
          colorAcento: color(x.marca.colorAcento) || undefined,
          logo: txt(x.marca.logo, 600) || undefined,
          fuente: txt(x.marca.fuente, 3000000) || undefined,
          nombre: txt(x.marca.nombre, 80) || undefined,
        }
      : undefined,
  };
};
