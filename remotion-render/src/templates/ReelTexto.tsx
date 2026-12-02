import React from 'react';
import { AbsoluteFill, Audio, CalculateMetadataFunction, Loop, OffthreadVideo, Sequence } from 'remotion';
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
  durFrase,
  Fuentes,
  lineas,
  tamanoTitulo,
  useEntrada,
  useVertical,
} from './brand';
import { MusicaDeFondo } from './musica';

export type ReelTextoProps = {
  formato: Formato;
  gancho: string;
  frases: string | string[];
  cierre: string;
  web: string;
  tema: string;
  acento: string;
  marca?: Marca;
  musica?: string;
  volumenMusica?: string;
  /** Segundos que debe durar el video (opcional: si no, dura lo que pide el texto). */
  duracion?: number | string;
  /** Video de fondo (https). Con fondo, el texto va en claro sobre una capa oscura. */
  fondo?: string;
  /** Segundos que dura el video de fondo (para repetirlo si el reel es más largo). */
  fondoSeg?: number | string;
  /** Locución generada por el servicio de render (una por escena; null = esa escena va sin voz). */
  vozLineas?: ({ url: string; seg: number } | null)[];
  voz?: string;
};

const DUR_GANCHO = 75;
const DUR_CIERRE = 105;
const SOLAPE = 6;

const escenas = (p: ReelTextoProps) => {
  const frases = lineas(p.frases, 6);
  const lista: { tipo: 'gancho' | 'frase' | 'cierre'; texto: string; dur: number; n?: number }[] = [
    { tipo: 'gancho', texto: p.gancho || '', dur: DUR_GANCHO },
    ...frases.map((texto, i) => ({ tipo: 'frase' as const, texto, dur: durFrase(texto), n: i + 1 })),
    { tipo: 'cierre', texto: p.cierre || '', dur: DUR_CIERRE },
  ];
  // Si se pidió una duración, se estiran o acortan todas las escenas por igual
  const objetivo = Math.round(parseInt(String(p.duracion), 10) * FPS);
  if (objetivo >= FPS * 5) {
    const base = lista.reduce((s, e) => s + e.dur, 0) - SOLAPE * (lista.length - 1);
    const k = Math.min(4, Math.max(0.4, objetivo / base));
    lista.forEach((e) => (e.dur = Math.max(24, Math.round(e.dur * k))));
  }
  // Con locución, cada escena dura al menos lo que dura su audio (más una pausa)
  lista.forEach((e, i) => {
    const v = p.vozLineas?.[i];
    if (v) e.dur = Math.max(e.dur, Math.ceil(v.seg * FPS) + 12);
  });
  let desde = 0;
  return lista.map((e) => {
    const conDesde = { ...e, desde };
    desde += e.dur - SOLAPE;
    return conDesde;
  });
};

export const calcularReelTexto: CalculateMetadataFunction<ReelTextoProps> = ({ props }) => {
  const lista = escenas(props);
  const ultima = lista[lista.length - 1];
  return {
    durationInFrames: ultima.desde + ultima.dur,
    fps: FPS,
    ...TAMANOS[props.formato === 'horizontal' ? 'horizontal' : 'vertical'],
  };
};

const Frase: React.FC<{ texto: string; n?: number; gancho?: boolean; color: ReturnType<typeof colores>; nombre?: string }> = ({
  texto,
  n,
  gancho,
  color,
  nombre,
}) => {
  const vertical = useVertical();
  const a = useEntrada(0);
  const linea = useEntrada(6);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 36 }}>
      {n !== undefined && (
        <div style={{ fontFamily: TITULO, fontSize: vertical ? 70 : 60, color: color.acento, opacity: a }}>
          {String(n).padStart(2, '0')}
        </div>
      )}
      <div
        style={{
          fontFamily: TITULO,
          fontSize: tamanoTitulo(texto, vertical) * (gancho ? 1.05 : 1),
          lineHeight: 0.95,
          color: color.texto,
          opacity: a,
          transform: `translateY(${(1 - a) * 60}px)`,
        }}
      >
        {texto}
      </div>
      <div style={{ height: 14, width: `${linea * (vertical ? 45 : 25)}%`, background: color.acento, borderRadius: 8 }} />
      {gancho && (
        <div style={{ fontFamily: CUERPO, fontWeight: 600, fontSize: vertical ? 40 : 34, color: color.suave, opacity: linea }}>
          {nombre || 'Código Norte Soluciones'}
        </div>
      )}
    </div>
  );
};

export const ReelTexto: React.FC<ReelTextoProps> = (props) => {
  const conFondo = /^https?:\/\//.test(props.fondo || '');
  const color = colores(
    conFondo ? 'oscuro' : props.tema,
    props.acento,
    conFondo && props.marca ? { ...props.marca, colorFondo: undefined, colorTexto: undefined } : props.marca,
  );
  const lista = escenas(props);
  return (
    <AbsoluteFill style={{ background: color.fondo }}>
      <Fuentes marca={props.marca} />
      {conFondo && (
        <AbsoluteFill>
          <Loop durationInFrames={Math.max(FPS * 3, Math.round((Number(props.fondoSeg) || 10) * FPS))}>
            <OffthreadVideo src={props.fondo!} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </Loop>
          <AbsoluteFill style={{ background: 'rgba(8,12,24,0.62)' }} />
        </AbsoluteFill>
      )}
      <MusicaDeFondo eleccion={props.musica} volumen={props.vozLineas?.some(Boolean) ? 'Bajo' : props.volumenMusica} semilla={props.gancho || ''} />
      {lista.map((e, i) => (
        <Sequence key={i} from={e.desde} durationInFrames={e.dur}>
          {props.vozLineas?.[i] && <Audio src={props.vozLineas[i]!.url} />}
          <Escena dur={e.dur} ultima={e.tipo === 'cierre'}>
            {e.tipo === 'cierre' ? (
              <Cierre cierre={e.texto} web={props.web} color={color} logo={props.marca?.logo} />
            ) : (
              <Frase texto={e.texto} n={e.n} gancho={e.tipo === 'gancho'} color={color} nombre={props.marca?.nombre} />
            )}
          </Escena>
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
