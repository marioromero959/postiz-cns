import React from 'react';
import {
  AbsoluteFill,
  CalculateMetadataFunction,
  Img,
  interpolate,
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
};

const DUR_TITULO = 60;
const DUR_FOTO = 90;
const DUR_CIERRE = 90;
const SOLAPE = 6;

const urlsFotos = (fotos: FotosConTextoProps['fotos']) =>
  (Array.isArray(fotos) ? fotos : [])
    .map((f) => (typeof f === 'string' ? f : f?.path))
    .filter((u): u is string => !!u && /^https?:\/\//.test(u))
    .slice(0, 6);

export const calcularFotosConTexto: CalculateMetadataFunction<FotosConTextoProps> = ({ props }) => {
  const n = Math.max(1, urlsFotos(props.fotos).length);
  return {
    durationInFrames: DUR_TITULO + n * (DUR_FOTO - SOLAPE) + DUR_CIERRE - SOLAPE,
    fps: FPS,
    ...TAMANOS[props.formato === 'horizontal' ? 'horizontal' : 'vertical'],
  };
};

const Foto: React.FC<{ url: string; texto?: string; indice: number; acento: string }> = ({ url, texto, indice, acento }) => {
  const frame = useCurrentFrame();
  const vertical = useVertical();
  const a = useEntrada(8);
  const opacity = interpolate(frame, [0, 8, DUR_FOTO - 8, DUR_FOTO], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // Ken Burns: zoom lento, alternando hacia dónde se mueve
  const zoom = interpolate(frame, [0, DUR_FOTO], [1.04, 1.16]);
  const mover = interpolate(frame, [0, DUR_FOTO], [0, indice % 2 ? -3 : 3]);
  return (
    <AbsoluteFill style={{ opacity, overflow: 'hidden', background: '#0f172a' }}>
      <Img
        src={url}
        style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${zoom}) translateX(${mover}%)` }}
      />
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
  const inicioCierre = DUR_TITULO - SOLAPE + Math.max(1, fotos.length) * (DUR_FOTO - SOLAPE);
  return (
    <AbsoluteFill style={{ background: color.fondo }}>
      <Fuentes marca={props.marca} />
      <MusicaDeFondo eleccion={props.musica} volumen={props.volumenMusica} semilla={props.titulo || ''} />
      <Sequence durationInFrames={DUR_TITULO}>
        <Escena dur={DUR_TITULO}>
          <Titulo texto={props.titulo || ''} color={color} nombre={props.marca?.nombre} />
        </Escena>
      </Sequence>
      {fotos.map((url, i) => (
        <Sequence key={i} from={DUR_TITULO - SOLAPE + i * (DUR_FOTO - SOLAPE)} durationInFrames={DUR_FOTO}>
          <Foto url={url} texto={textos[i]} indice={i} acento={color.acento} />
        </Sequence>
      ))}
      <Sequence from={inicioCierre} durationInFrames={DUR_CIERRE}>
        <Escena dur={DUR_CIERRE} ultima>
          <Cierre cierre={props.cierre} web={props.web} color={color} logo={props.marca?.logo} />
        </Escena>
      </Sequence>
    </AbsoluteFill>
  );
};
