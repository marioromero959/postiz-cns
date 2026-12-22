import React, { useEffect, useState } from 'react';
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

export const FPS = 30;
export const TITULO = "'Bebas Neue', sans-serif";
export const CUERPO = "'Manrope', sans-serif";

export type Formato = 'vertical' | 'horizontal';

export const TAMANOS: Record<Formato, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  horizontal: { width: 1920, height: 1080 },
};

/** Archivos de public/: en el render salen de staticFile; en el reproductor del editor, de la URL que define la página. */
export const recurso = (nombre: string) => {
  const base = typeof window !== 'undefined' ? (window as any).CNS_RECURSOS : undefined;
  return base ? `${base}${nombre}` : staticFile(nombre);
};

export const fuentesCss = () => `
@font-face{font-family:'Bebas Neue';src:url(${recurso('bebas.woff2')}) format('woff2');}
@font-face{font-family:'Manrope';src:url(${recurso('manrope.woff2')}) format('woff2');font-weight:200 800;}
`;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Marca del cliente (la manda Postiz desde el kit de marca). */
export type Marca = {
  colorFondo?: string;
  colorTexto?: string;
  colorAcento?: string;
  logo?: string;
  nombre?: string;
  // tipografía del kit de marca (TTF/OTF): reemplaza a las de CNS en títulos y textos
  fuente?: string;
};

/**
 * Fuentes del video. Con tipografía de marca se carga esa (y el render espera a que esté lista);
 * si no, las de CNS.
 */
export const Fuentes: React.FC<{ marca?: Marca }> = ({ marca }) => {
  const url = marca?.fuente && /^(https?:\/\/|data:font\/)/.test(marca.fuente) ? marca.fuente : null;
  const [espera] = useState(() => (url ? delayRender('tipografía de la marca') : null));
  useEffect(() => {
    if (!url || espera === null) return;
    Promise.all(
      ['Bebas Neue', 'Manrope'].map((familia) =>
        new FontFace(familia, `url(${url})`, { weight: '100 900' }).load().then((f) => {
          (document.fonts as any).add(f);
        }),
      ),
    )
      .catch(() => null)
      .finally(() => continueRender(espera));
  }, []);
  // con tipografía de marca: solo esa, sin negrita falsa sobre la que ya trae el archivo
  return url ? <style>{'*{font-synthesis:none}'}</style> : <style>{fuentesCss()}</style>;
};

export const colores = (tema: string | undefined, acento: string | undefined, marca?: Marca) => {
  const oscuro = tema === 'oscuro';
  const fondo = HEX.test(marca?.colorFondo || '') ? marca!.colorFondo! : oscuro ? '#0f172a' : '#f7f9fc';
  const texto = HEX.test(marca?.colorTexto || '') ? marca!.colorTexto! : oscuro ? '#f7f9fc' : '#0f172a';
  return {
    fondo,
    texto,
    suave: texto + 'b3',
    acento: HEX.test(marca?.colorAcento || '')
      ? marca!.colorAcento!
      : HEX.test(acento || '')
        ? (acento as string)
        : '#0e82ec',
  };
};

export const useVertical = () => {
  const { width, height } = useVideoConfig();
  return height > width;
};

export const useEntrada = (delay = 0, damping = 200) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping } });
};

/** Escena con fade de entrada y salida. Deja libre la franja de abajo, que en Reels/TikTok tapa la interfaz. */
export const Escena: React.FC<{ children: React.ReactNode; dur: number; ultima?: boolean }> = ({
  children,
  dur,
  ultima,
}) => {
  const frame = useCurrentFrame();
  const vertical = useVertical();
  const opacity = interpolate(
    frame,
    ultima ? [0, 8] : [0, 8, dur - 8, dur],
    ultima ? [0, 1] : [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  return (
    <AbsoluteFill
      style={{
        opacity,
        justifyContent: 'center',
        padding: vertical ? '180px 80px 360px' : '90px 160px',
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/** Tamaño de letra según el largo del texto, para que las frases largas no se corten. */
export const tamanoTitulo = (texto: string, vertical: boolean) => {
  const base = vertical ? 150 : 140;
  const largo = texto.length;
  if (largo <= 20) return base;
  if (largo <= 40) return base * 0.78;
  if (largo <= 70) return base * 0.6;
  return base * 0.48;
};

/** Duración de una frase: más larga, más tiempo en pantalla (entre 2 y 4 segundos). */
export const durFrase = (texto: string) => Math.round(Math.min(120, Math.max(60, 45 + texto.length * 1.6)));

export const lineas = (valor: unknown, maximo: number): string[] => {
  const lista = Array.isArray(valor) ? valor.map(String) : String(valor ?? '').split('\n');
  return lista.map((l) => l.trim()).filter(Boolean).slice(0, maximo);
};

export const Cierre: React.FC<{ cierre: string; web: string; color: ReturnType<typeof colores>; logo?: string }> = ({
  cierre,
  web,
  color,
  logo,
}) => {
  const vertical = useVertical();
  const a = useEntrada(0, 14);
  const b = useEntrada(12);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 50 }}>
      <Img
        src={logo || recurso('cnslogo.png')}
        style={{
          width: vertical ? 300 : 240,
          maxHeight: vertical ? 300 : 240,
          objectFit: 'contain',
          transform: `scale(${a}) rotate(${(1 - a) * -90}deg)`,
        }}
      />
      {cierre && (
        <div
          style={{
            fontFamily: TITULO,
            fontSize: tamanoTitulo(cierre, vertical) * 0.85,
            color: color.texto,
            lineHeight: 0.95,
            opacity: b,
            transform: `translateY(${(1 - b) * 40}px)`,
          }}
        >
          {cierre}
        </div>
      )}
      {web && (
        <div
          style={{
            fontFamily: CUERPO,
            fontWeight: 700,
            fontSize: vertical ? 46 : 40,
            color: '#fff',
            background: color.acento,
            padding: '16px 36px',
            borderRadius: 999,
            opacity: b,
          }}
        >
          {web}
        </div>
      )}
    </div>
  );
};
