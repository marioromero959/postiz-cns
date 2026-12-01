import React from 'react';
import { AbsoluteFill, CalculateMetadataFunction, Sequence } from 'remotion';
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
  const color = colores(props.tema, props.acento, props.marca);
  const lista = escenas(props);
  return (
    <AbsoluteFill style={{ background: color.fondo }}>
      <Fuentes marca={props.marca} />
      <MusicaDeFondo eleccion={props.musica} volumen={props.volumenMusica} semilla={props.gancho || ''} />
      {lista.map((e, i) => (
        <Sequence key={i} from={e.desde} durationInFrames={e.dur}>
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
