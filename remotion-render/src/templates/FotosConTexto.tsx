import React, { useState } from 'react';
import {
  AbsoluteFill,
  Audio,
  CalculateMetadataFunction,
  Img,
  interpolate,
  OffthreadVideo,
  Sequence,
  useCurrentFrame,
} from 'remotion';
import {
  CUERPO,
  Cierre,
  Escena,
  FPS,
  Formato,
  TAMANOS,
  TITULO,
  colores,
  Marca,
  Fuentes,
  lineas,
  tamanoTitulo,
  useEntrada,
  useVertical,
} from './brand';
import { MusicaDeFondo } from './musica';

export type FotosConTextoProps = {
  formato: Formato;
  titulo: string;
  fotos: (string | { path: string })[];
  textos: string | string[];
  cierre: string;
  web: string;
  acento: string;
  marca?: Marca;
  musica?: string;
  volumenMusica?: string;
  /** Segundos que debe durar el video (opcional: si no, dura lo que piden las fotos). */
  duracion?: number | string;
  /** Locución generada por el servicio de render (una por escena; null = esa escena va sin voz). */
  vozLineas?: ({ url: string; seg: number; vel?: number } | null)[];
  voz?: string;
};

const DUR_TITULO = 60;
const DUR_FOTO = 90;
const DUR_CIERRE = 90;
const SOLAPE = 6;

/** Duración de cada parte; con `duracion` se reparte para que el total dé esos segundos. */
const tiempos = (p: FotosConTextoProps) => {
  const n = Math.max(1, urlsFotos(p.fotos).length);
  const base = DUR_TITULO + n * (DUR_FOTO - SOLAPE) + DUR_CIERRE - SOLAPE;
  const objetivo = Math.round(parseInt(String(p.duracion), 10) * FPS);
  const k = objetivo >= FPS * 5 ? Math.min(4, Math.max(0.4, objetivo / base)) : 1;
  // Con locución: cada parte dura al menos lo que dura su audio (más una pausa); las fotos comparten el largo de la más larga
  const frames = (i: number) => Math.ceil((p.vozLineas?.[i]?.seg || 0) * FPS) + 12;
  const fotosVoz = Array.from({ length: n }, (_, i) => (p.vozLineas?.[1 + i] ? frames(1 + i) : 0));
  const conVoz = (i: number) => (p.vozLineas?.[i] ? frames(i) : 0);
  return {
    n,
    titulo: Math.max(Math.round(DUR_TITULO * k), conVoz(0)),
    foto: Math.max(24, Math.round(DUR_FOTO * k), ...fotosVoz),
    cierre: Math.max(Math.round(DUR_CIERRE * k), conVoz(n + 1)),
  };
};

const urlsFotos = (fotos: FotosConTextoProps['fotos']) =>
  (Array.isArray(fotos) ? fotos : [])
    .map((f) => (typeof f === 'string' ? f : f?.path))
    .filter((u): u is string => !!u && /^https?:\/\//.test(u))
    .slice(0, 6);

export const calcularFotosConTexto: CalculateMetadataFunction<FotosConTextoProps> = ({ props }) => {
  const t = tiempos(props);
  return {
    durationInFrames: t.titulo + t.n * (t.foto - SOLAPE) + t.cierre - SOLAPE,
    fps: FPS,
    ...TAMANOS[props.formato === 'horizontal' ? 'horizontal' : 'vertical'],
  };
};

/** Las "fotos" pueden ser también clips de video (se reconocen por la extensión). */
const esVideo = (url: string) => /[.](mp4|webm|mov|m4v)([?#]|$)/i.test(url);

const Foto: React.FC<{ url: string; texto?: string; indice: number; acento: string; dur: number }> = ({ url, texto, indice, acento, dur }) => {
  const frame = useCurrentFrame();
  const vertical = useVertical();
  const a = useEntrada(8);
  const [apaisada, setApaisada] = useState(false);
  const opacity = interpolate(frame, [0, 8, dur - 8, dur], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // Ken Burns: zoom lento, alternando hacia dónde se mueve
  const zoom = interpolate(frame, [0, dur], [1.04, 1.16]);
  const mover = interpolate(frame, [0, dur], [0, indice % 2 ? -3 : 3]);
  return (
    <AbsoluteFill style={{ opacity, overflow: 'hidden', background: '#0f172a' }}>
      {esVideo(url) ? (
        <OffthreadVideo src={url} muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${1 + (zoom - 1) * 0.4})` }} />
      ) : (
        <>
          {apaisada && (
            <Img src={url} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(40px) brightness(.55)', transform: 'scale(1.2)' }} />
          )}
          <Img
            src={url}
            onLoad={(e) => {
              const im = e.currentTarget;
              setApaisada(im.naturalWidth / Math.max(1, im.naturalHeight) > 1.15);
            }}
            style={{
              width: '100%',
              height: '100%',
              // las imágenes apaisadas (fotos horizontales, páginas de carrusel) se muestran enteras, sin cortar los costados
              objectFit: apaisada ? 'contain' : 'cover',
              transform: `scale(${apaisada ? 1 + (zoom - 1) * 0.25 : zoom}) translateX(${apaisada ? 0 : mover}%)`,
            }}
          />
        </>
      )}
      <AbsoluteFill style={{ background: 'linear-gradient(to top, rgba(15,23,42,.85) 0%, rgba(15,23,42,0) 55%)' }} />
      {texto && (
        <AbsoluteFill
          style={{
            justifyContent: 'flex-end',
            padding: vertical ? '0 80px 380px' : '0 140px 110px',
          }}
        >
          <div style={{ height: 12, width: 160 * a, background: acento, borderRadius: 6, marginBottom: 28 }} />
          <div
            style={{
              fontFamily: TITULO,
              fontSize: tamanoTitulo(texto, vertical) * 0.8,
              lineHeight: 0.95,
              color: '#fff',
              opacity: a,
              transform: `translateY(${(1 - a) * 40}px)`,
            }}
          >
            {texto}
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

const Titulo: React.FC<{ texto: string; color: ReturnType<typeof colores>; nombre?: string }> = ({ texto, color, nombre }) => {
  const vertical = useVertical();
  const a = useEntrada(0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 30 }}>
      <div style={{ fontFamily: CUERPO, fontWeight: 700, fontSize: vertical ? 40 : 34, color: color.acento, opacity: a }}>
        {(nombre || 'Código Norte Soluciones').toUpperCase()}
      </div>
      <div
        style={{
          fontFamily: TITULO,
          fontSize: tamanoTitulo(texto, vertical),
          lineHeight: 0.95,
          color: color.texto,
          opacity: a,
          transform: `translateY(${(1 - a) * 60}px)`,
        }}
      >
        {texto}
      </div>
    </div>
  );
};

export const FotosConTexto: React.FC<FotosConTextoProps> = (props) => {
  const color = colores('claro', props.acento, props.marca);
  const fotos = urlsFotos(props.fotos);
  const textos = lineas(props.textos, 6);
  const t = tiempos(props);
  const inicioCierre = t.titulo - SOLAPE + t.n * (t.foto - SOLAPE);
  // cuándo habla cada línea (para bajar la música en esos tramos)
  const inicios = [0, ...Array.from({ length: t.n }, (_, i) => t.titulo - SOLAPE + i * (t.foto - SOLAPE)), inicioCierre];
  const voces = inicios.flatMap((desde, i) => (props.vozLineas?.[i] ? [{ desde, dur: Math.ceil(props.vozLineas[i]!.seg * FPS) }] : []));
  return (
    <AbsoluteFill style={{ background: color.fondo }}>
      <Fuentes marca={props.marca} />
      <MusicaDeFondo eleccion={props.musica} volumen={props.volumenMusica} semilla={props.titulo || ''} voces={voces} />
      <Sequence durationInFrames={t.titulo}>
        {props.vozLineas?.[0] && <Audio src={props.vozLineas[0].url} playbackRate={props.vozLineas[0].vel || 1} />}
        <Escena dur={t.titulo}>
          <Titulo texto={props.titulo || ''} color={color} nombre={props.marca?.nombre} />
        </Escena>
      </Sequence>
      {fotos.map((url, i) => (
        <Sequence key={i} from={t.titulo - SOLAPE + i * (t.foto - SOLAPE)} durationInFrames={t.foto}>
          {props.vozLineas?.[1 + i] && <Audio src={props.vozLineas[1 + i]!.url} playbackRate={props.vozLineas[1 + i]!.vel || 1} />}
          <Foto url={url} texto={textos[i]} indice={i} acento={color.acento} dur={t.foto} />
        </Sequence>
      ))}
      <Sequence from={inicioCierre} durationInFrames={t.cierre}>
        {props.vozLineas?.[t.n + 1] && <Audio src={props.vozLineas[t.n + 1]!.url} playbackRate={props.vozLineas[t.n + 1]!.vel || 1} />}
        <Escena dur={t.cierre} ultima>
          <Cierre cierre={props.cierre} web={props.web} color={color} logo={props.marca?.logo} />
        </Escena>
      </Sequence>
    </AbsoluteFill>
  );
};
